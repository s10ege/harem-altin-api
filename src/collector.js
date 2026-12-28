import { applyMultiplierToQuote } from './multiplier.js';
import { calculateHas } from './has.js';

export const STALE_AFTER_MS = 5 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const PROOF_MS = 30 * 60 * 1000;
const EXCLUDED = new Set(['HAS', 'ATA5', 'ATA5_ESKI']);

export function createCollector({
  sources = [],
  multiplier = 1,
  symbolMultipliers = {},
  pollIntervalMs = 3000,
  staleAfterMs = STALE_AFTER_MS,
  maxBackoffMs = 30000,
  secondOpinion = null,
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
  const backupQuotes = new Map();
  const proofs = new Map();
  const backupJobs = new Map();
  const latest = new Map();
  let generation = 0;
  let meta = null;
  let backupMeta = null;
  let notifiedFallback = false;
  let primaryError = null;
  let lastError = null;
  let consecutiveErrors = 0;
  let running = false;
  let timer = null;
  let inFlight = null;
  let abortController = null;
  let dovizGram = null;

  function buildSnapshotView(nowMs = now()) {
    if (!meta) return null;
    const prices = {};
    let staleCount = 0;

    const selected = new Map(quotes);
    for (const [symbol, item] of backupQuotes) {
      if (proven(item, nowMs) && newer(item, selected.get(symbol))) selected.set(symbol, item);
    }
    const fallbackSymbols = [...selected.values()].filter(item => item.source === 'anlik').map(item => item.symbol);
    const fallback = fallbackSymbols.length > 0;
    const servingMeta = fallback ? backupMeta : meta;
    const primaryServed = fallbackSymbols.length < selected.size;
    const lastFetch = primaryServed && meta.fetchedAtMs > servingMeta.fetchedAtMs ? meta : servingMeta;
    const fetchAgeMs = Math.max(0, nowMs - lastFetch.fetchedAtMs);
    if (selected.has('GRAM')) selected.set('HAS', calculateHas(selected.get('GRAM')));

    for (const rawItem of selected.values()) {
      const item = applyMultiplierToQuote(rawItem, multiplierConfig);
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
        ...(item.calculated ? { calculated: true } : {}),
        percent: item.percent,
        raw: item.raw,
        providerTimestamp: item.providerTimestamp,
        providerTimestampRaw: item.providerTimestampRaw,
        ageMs,
        stale: itemStale,
      };
    }

    const upstreamOk = fallback || lastError === null;
    const stale = !upstreamOk || fetchAgeMs > staleAfterMs || (selected.size > 0 && staleCount === selected.size);

    return {
      source: fallback ? 'anlik' : meta.source,
      upstreamSource: servingMeta.upstreamSource,
      fallback,
      primaryError: primaryError ?? (fallback
        ? `Quotes missing, Stale or older than the backup: ${fallbackSymbols.join(', ')}`
        : null),
      fetchedAt: lastFetch.fetchedAt,
      fetchAgeMs,
      stale,
      staleAfterMs,
      staleCount,
      upstreamOk,
      lastError: upstreamOk ? null : lastError,
      count: selected.size,
      prices,
    };
  }

  function notify(view) {
    if (!view) return;
    if (view.fallback !== notifiedFallback) {
      log(view.fallback
        ? `[collector] Fallback: serving Quotes from anlik (${primary.name}: ${view.primaryError})`
        : `[collector] Recovered: serving Quotes from ${primary.name} again`);
      notifiedFallback = view.fallback;
    }
    for (const listener of listeners) {
      try { listener(view); }
      catch (error) { onError(error); }
    }
  }

  function fresh(item, at = now()) {
    return item?.providerTimestampMs != null && at - item.providerTimestampMs <= staleAfterMs;
  }

  function newer(item, current) {
    return !current || (item.providerTimestampMs ?? -Infinity) > (current.providerTimestampMs ?? -Infinity);
  }

  function agrees(item, reference) {
    return reference && Math.abs(item.buy - reference.buy) <= reference.buy * 0.005
      && Math.abs(item.sell - reference.sell) <= reference.sell * 0.005;
  }

  function proven(item, at = now()) {
    const proof = proofs.get(item.symbol);
    return proof && at - proof.at <= PROOF_MS && agrees(item, proof.reference);
  }

  function isQuiet(snapshot) {
    return !snapshot.items.some(item => !EXCLUDED.has(item.symbol) && fresh(item));
  }

  function compareBackup(src) {
    const snapshot = latest.get(src);
    const reference = latest.get(primary);
    if (!snapshot || !reference) return;
    const counterparts = new Map(reference.items.map(item => [item.symbol, item]));
    for (const item of snapshot.items) {
      if (EXCLUDED.has(item.symbol)) continue;
      const candidate = counterparts.get(item.symbol);
      const retained = quotes.get(item.symbol);
      const counterpart = candidate && (!retained || !newer(retained, candidate)) ? candidate : null;
      const comparison = counterpart ?? proofs.get(item.symbol)?.reference;
      if (comparison && !agrees(item, comparison)) {
        proofs.delete(item.symbol);
        continue;
      }
      if (counterpart && fresh(item) && fresh(counterpart)) {
        proofs.set(item.symbol, { at: Math.min(snapshot.fetchedAtMs, reference.fetchedAtMs), reference: counterpart });
      }
      if (!proven(item)) continue;
      const current = quotes.get(item.symbol);
      const unavailable = lastError !== null || !fresh(current)
        || !reference.items.some(row => row.symbol === item.symbol);
      if (unavailable && newer(item, current) && newer(item, backupQuotes.get(item.symbol))) {
        backupQuotes.set(item.symbol, { ...item, source: snapshot.source });
      }
    }
  }

  // Anlik is sampled independently, including while Doviz is healthy. Never await it on the primary path.
  function pollBackup(src) {
    if (backupJobs.has(src)) return;
    const controller = new AbortController();
    const startedIn = generation;
    const job = { controller };
    backupJobs.set(src, job);
    void fetchFrom(src, controller.signal).then(snapshot => {
      if (controller.signal.aborted || generation !== startedIn) return;
      latest.set(src, snapshot);
      backupMeta = snapshot;
      loggedErrors.delete(src);
      compareBackup(src);
      notify(buildSnapshotView());
    }).catch(error => {
      if (!controller.signal.aborted && generation === startedIn) reportSourceError(src, error);
    }).finally(() => {
      if (backupJobs.get(src)?.controller === controller) backupJobs.delete(src);
    });
  }

  // A Source that keeps failing the same way is reported once, not on every poll.
  function reportSourceError(src, error) {
    const message = error?.message || 'Upstream fetch failed';
    if (loggedErrors.get(src) === message) return;
    loggedErrors.set(src, message);
    onError(error);
  }

  // A time-only stamp is resolved against the clock or page date on every poll, so an unchanged Quote would move to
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
      // A row briefly ahead of the page clock resolves to the previous day; storing that would pin it there.
      if (!first || kept.providerTimestampMs >= first.providerTimestampMs) dated.set(item.symbol, kept);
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
      const fetched = await src.fetchSnapshot(signal);
      if (signal.aborted) throw signal.reason;
      const snapshot = keepFirstDate(src, fetched);
      sourceCache.set(src, { at: nowMs, snapshot });
      return snapshot;
    } catch (error) {
      if (!signal.aborted) sourceCache.set(src, { at: nowMs, error });
      throw error;
    }
  }

  function apply(snapshot) {
    for (const item of snapshot.items) {
      if (EXCLUDED.has(item.symbol)) continue;
      const current = quotes.get(item.symbol);
      if (current && (item.providerTimestampMs ?? -Infinity) < (current.providerTimestampMs ?? -Infinity)) continue;
      quotes.set(item.symbol, { ...item, source: snapshot.source });
      if (snapshot.source === 'doviz' && item.symbol === 'GRAM') {
        dovizGram = {
          buy: item.buyDecimal ?? String(item.buy),
          sell: item.sellDecimal ?? String(item.sell),
          providerTimestamp: item.providerTimestamp,
          providerTimestampMs: item.providerTimestampMs,
          fetchedAt: snapshot.fetchedAt,
          fetchedAtMs: snapshot.fetchedAtMs,
        };
      }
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
    for (const src of sources.slice(1)) pollBackup(src);

    inFlight = (async () => {
      try {
        try {
          const snapshot = await fetchFrom(primary, controller.signal);
          if (controller.signal.aborted) return null;
          latest.set(primary, snapshot);
          loggedErrors.delete(primary);
          apply(snapshot);
          primaryError = isQuiet(snapshot) ? 'Quotes are Stale' : null;
          lastError = null;
          consecutiveErrors = 0;
        } catch (error) {
          if (controller.signal.aborted) return null;
          consecutiveErrors++;
          primaryError = lastError = error?.message || 'Upstream fetch failed';
          reportSourceError(primary, error);
        }
        for (const src of sources.slice(1)) compareBackup(src);
        const view = buildSnapshotView();
        notify(view);
        return lastError !== null && !view?.fallback ? null : view;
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
    generation++;
    for (const { controller } of backupJobs.values()) controller.abort();
    backupJobs.clear();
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
    const opinion = secondOpinion ? { secondOpinion: secondOpinion.getStatus(nowMs) } : {};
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
        ...opinion,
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
      ...opinion,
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
    getDovizGram: () => dovizGram,
  };
}
