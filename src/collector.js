import { applyMultiplierToQuote } from './multiplier.js';

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

export function createCollector({
  sources = [],
  multiplier = 1,
  symbolMultipliers = {},
  pollIntervalMs = 3000,
  staleAfterMs = 60000,
  maxBackoffMs = 30000,
  now = Date.now,
  onError = () => {},
  log = () => {},
} = {}) {
  if (sources.length === 0 || sources.some(s => typeof s?.fetchSnapshot !== 'function')) {
    throw new Error('Collector requires sources with fetchSnapshot(signal)');
  }

  const primary = sources[0];
  const multiplierConfig = { multiplier, symbolMultipliers };
  const listeners = new Set();
  const sourceCache = new Map();
  const datedQuotes = new Map(sources.map(src => [src, new Map()]));
  const loggedErrors = new Map();

  const quotes = new Map();
  let meta = null;
  let fallback = false;
  let primaryError = null;
  let lastError = null;
  let consecutiveErrors = 0;
  let running = false;
  let timer = null;
  let inFlight = null;
  let abortController = null;

  function buildSnapshotView(nowMs = now()) {
    if (!meta) return null;
    const fetchAgeMs = Math.max(0, nowMs - meta.fetchedAtMs);
    const prices = {};
    let staleCount = 0;

    for (const item of quotes.values()) {
      const ageMs = item.providerTimestampMs !== null ? Math.max(0, nowMs - item.providerTimestampMs) : null;
      const itemStale = item.providerTimestampMs === null || (nowMs - item.providerTimestampMs) > staleAfterMs;
      if (itemStale) staleCount++;
      prices[item.symbol] = {
        symbol: item.symbol,
        source: item.source,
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
    const stale = !upstreamOk || fetchAgeMs > staleAfterMs || (quotes.size > 0 && staleCount === quotes.size);

    return {
      source: meta.source,
      upstreamSource: meta.upstreamSource,
      fallback,
      primaryError,
      fetchedAt: meta.fetchedAt,
      fetchAgeMs,
      stale,
      staleAfterMs,
      staleCount,
      upstreamOk,
      lastError,
      count: quotes.size,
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

  // A Source that answered but whose Quotes are all older than the freshness limit is quiet.
  function isQuiet(snapshot) {
    const nowMs = now();
    return !snapshot.items.some(item => item.providerTimestampMs !== null && nowMs - item.providerTimestampMs <= staleAfterMs);
  }

  // A Source that keeps failing the same way is reported once, not on every poll.
  function reportSourceError(src, error) {
    const message = error?.message || 'Upstream fetch failed';
    if (loggedErrors.get(src) === message) return;
    loggedErrors.set(src, message);
    onError(error);
  }

  // A time-only stamp is resolved against the clock on every poll, so an unchanged Quote would move to
  // the next day once that time comes round again. It keeps the day it was first resolved to instead.
  // The first poll after a start has nothing to compare with and takes the Source's resolution.
  function keepFirstDate(src, snapshot) {
    const dated = datedQuotes.get(src);
    const items = snapshot.items.map(item => {
      if (item.providerTimestampRaw === null || item.providerTimestampMs === null) return item;
      const first = dated.get(item.symbol);
      const unchanged = first?.providerTimestampRaw === item.providerTimestampRaw
        && first.buy === item.buy && first.sell === item.sell;
      const kept = unchanged && item.providerTimestampMs - first.providerTimestampMs > HALF_DAY_MS
        ? { ...item, providerTimestamp: first.providerTimestamp, providerTimestampMs: first.providerTimestampMs }
        : item;
      dated.set(item.symbol, kept);
      return kept;
    });
    return { ...snapshot, items };
  }

  // Sources may declare minIntervalMs to be polled less often than the collector ticks.
  async function fetchFrom(src, signal) {
    const nowMs = now();
    const cached = sourceCache.get(src);
    if (src.minIntervalMs && cached && nowMs - cached.at < src.minIntervalMs) {
      if (cached.error) throw cached.error;
      return cached.snapshot;
    }
    try {
      const snapshot = keepFirstDate(src, await src.fetchSnapshot(signal));
      sourceCache.set(src, { at: nowMs, snapshot });
      return snapshot;
    } catch (error) {
      if (!signal.aborted) sourceCache.set(src, { at: nowMs, error });
      throw error;
    }
  }

  function apply(snapshot, isPrimary) {
    if (isPrimary) quotes.clear();
    for (const item of snapshot.items) {
      const current = quotes.get(item.symbol);
      if (!isPrimary && current?.providerTimestampMs != null && (item.providerTimestampMs ?? -Infinity) < current.providerTimestampMs) continue;
      quotes.set(item.symbol, { ...applyMultiplierToQuote(item, multiplierConfig), source: snapshot.source });
    }
    meta = {
      source: snapshot.source,
      upstreamSource: snapshot.upstreamSource,
      fetchedAt: snapshot.fetchedAt,
      fetchedAtMs: snapshot.fetchedAtMs,
    };
  }

  async function pollOnce() {
    if (inFlight) return inFlight;

    const controller = new AbortController();
    abortController = controller;

    inFlight = (async () => {
      try {
        let chosen = null;
        let firstOk = null;
        let primaryFailure = null;
        let failure = null;

        for (const [index, src] of sources.entries()) {
          let snapshot;
          try {
            snapshot = await fetchFrom(src, controller.signal);
          } catch (error) {
            if (controller.signal.aborted && !running) return null;
            failure ??= error;
            if (index === 0) primaryFailure = error;
            reportSourceError(src, error);
            continue;
          }
          loggedErrors.delete(src);
          firstOk ??= { snapshot, index };
          if (!isQuiet(snapshot)) {
            chosen = { snapshot, index };
            break;
          }
        }
        chosen ??= firstOk;

        if (!chosen) {
          consecutiveErrors++;
          primaryError = primaryFailure?.message || 'Upstream fetch failed';
          lastError = (primaryFailure ?? failure)?.message || 'Upstream fetch failed';
          if (meta && consecutiveErrors === 1) notify(buildSnapshotView());
          return null;
        }

        let nextPrimaryError = null;
        if (primaryFailure) nextPrimaryError = primaryFailure.message || 'Upstream fetch failed';
        else if (chosen.index > 0) nextPrimaryError = 'Quotes are Stale';

        const nextFallback = chosen.index > 0;
        if (nextFallback !== fallback) {
          log(nextFallback
            ? `[collector] Fallback: serving Quotes from ${chosen.snapshot.source} (${primary.name}: ${nextPrimaryError})`
            : `[collector] Recovered: serving Quotes from ${chosen.snapshot.source} again`);
        }
        fallback = nextFallback;
        primaryError = nextPrimaryError;
        if (firstOk.index === 0 && chosen.index > 0) apply(firstOk.snapshot, true);
        apply(chosen.snapshot, chosen.index === 0);
        lastError = null;
        consecutiveErrors = 0;

        const view = buildSnapshotView();
        notify(view);
        return view;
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
      : Math.min(pollIntervalMs * (2 ** (consecutiveErrors - 1)), Math.max(maxBackoffMs, pollIntervalMs));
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
        source: primary.name,
        fallback: false,
        primaryError,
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
      fallback: view.fallback,
      primaryError: view.primaryError,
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
