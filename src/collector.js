import { applyMultiplierToQuote } from './multiplier.js';

export function createCollector({
  source,
  store = null,
  multiplier = 1,
  symbolMultipliers = {},
  pollIntervalMs = 3000,
  staleAfterMs = 60000,
  maxBackoffMs = 30000,
  now = Date.now,
  onError = () => {},
} = {}) {
  if (!source || typeof source.fetchSnapshot !== 'function') {
    throw new Error('Collector requires a source with fetchSnapshot(signal)');
  }

  const multiplierConfig = { multiplier, symbolMultipliers };
  const listeners = new Set();

  let latest = null;
  let lastError = null;
  let consecutiveErrors = 0;
  let running = false;
  let timer = null;
  let inFlight = null;
  let abortController = null;

  function buildSnapshotView(nowMs = now()) {
    if (!latest) return null;
    const fetchAgeMs = Math.max(0, nowMs - latest.fetchedAtMs);
    const prices = {};
    let staleCount = 0;

    for (const item of latest.items) {
      const ageMs = item.providerTimestampMs !== null ? Math.max(0, nowMs - item.providerTimestampMs) : null;
      const itemStale = item.providerTimestampMs === null || (nowMs - item.providerTimestampMs) > staleAfterMs;
      if (itemStale) staleCount++;
      prices[item.symbol] = {
        symbol: item.symbol,
        buy: item.buy,
        sell: item.sell,
        rawBuy: item.rawBuy,
        rawSell: item.rawSell,
        multiplier: item.multiplier,
        percent: item.percent,
        raw: item.raw,
        providerTimestamp: item.providerTimestamp,
        providerTimestampRaw: item.providerTimestampRaw,
        ageMs,
        stale: itemStale,
      };
    }

    const upstreamOk = lastError === null;
    const stale = !upstreamOk || fetchAgeMs > staleAfterMs || (latest.items.length > 0 && staleCount === latest.items.length);

    return {
      source: latest.source,
      upstreamSource: latest.upstreamSource,
      fetchedAt: latest.fetchedAt,
      fetchAgeMs,
      stale,
      staleAfterMs,
      staleCount,
      upstreamOk,
      lastError,
      count: latest.items.length,
      prices,
    };
  }

  function notify(view) {
    if (!view) return;
    for (const listener of listeners) {
      try { listener(view); }
      catch (error) { onError(error); }
    }
  }

  async function pollOnce() {
    if (inFlight) return inFlight;

    const controller = new AbortController();
    abortController = controller;

    inFlight = (async () => {
      try {
        const rawSnapshot = await source.fetchSnapshot(controller.signal);
        const adjustedItems = rawSnapshot.items.map(item => applyMultiplierToQuote(item, multiplierConfig));
        const adjustedSnapshot = { ...rawSnapshot, items: adjustedItems };

        latest = adjustedSnapshot;
        lastError = null;
        consecutiveErrors = 0;

        if (store) {
          try { store.appendSnapshot(adjustedSnapshot); }
          catch (storeError) { onError(storeError); }
        }

        const view = buildSnapshotView();
        notify(view);
        return view;
      } catch (error) {
        if (controller.signal.aborted && !running) return null;
        consecutiveErrors++;
        lastError = error?.message || 'Upstream fetch failed';
        onError(error);
        if (latest && consecutiveErrors === 1) {
          notify(buildSnapshotView());
        }
        return null;
      } finally {
        if (abortController === controller) abortController = null;
        inFlight = null;
      }
    })();

    return inFlight;
  }

  function scheduleNext() {
    if (!running) return;
    const delay = consecutiveErrors === 0
      ? pollIntervalMs
      : Math.min(pollIntervalMs * (2 ** (consecutiveErrors - 1)), maxBackoffMs);
    timer = setTimeout(async () => {
      timer = null;
      if (!running) return;
      await pollOnce();
      scheduleNext();
    }, delay);
  }

  async function start() {
    if (running) return;
    running = true;
    await pollOnce();
    scheduleNext();
  }

  async function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (abortController) {
      abortController.abort();
    }
    if (inFlight) {
      await inFlight;
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function getSnapshot(nowMs = now()) {
    return buildSnapshotView(nowMs);
  }

  function getQuote(symbol, nowMs = now()) {
    const snapshot = buildSnapshotView(nowMs);
    if (!snapshot) return null;
    if (Object.hasOwn(snapshot.prices, symbol)) {
      return { snapshot, price: snapshot.prices[symbol] };
    }
    const upper = symbol.toUpperCase();
    for (const [key, price] of Object.entries(snapshot.prices)) {
      if (key.toUpperCase() === upper) {
        return { snapshot, price };
      }
    }
    return { snapshot, price: null };
  }

  function getHealth(nowMs = now()) {
    const view = buildSnapshotView(nowMs);
    if (!view) {
      return {
        ok: false,
        hasSnapshot: false,
        upstreamOk: lastError === null,
        stale: true,
        source: source.name,
        fetchedAt: null,
        fetchAgeMs: null,
        count: 0,
        staleCount: 0,
        lastError,
      };
    }
    return {
      ok: true,
      hasSnapshot: true,
      upstreamOk: view.upstreamOk,
      stale: view.stale,
      source: view.source,
      fetchedAt: view.fetchedAt,
      fetchAgeMs: view.fetchAgeMs,
      count: view.count,
      staleCount: view.staleCount,
      lastError: view.lastError,
    };
  }

  return {
    start,
    stop,
    pollOnce,
    subscribe,
    getSnapshot,
    getQuote,
    getHealth,
  };
}
