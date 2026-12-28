import { SECOND_OPINION_INTERVAL_MS, SECOND_OPINION_TIMEOUT_MS } from './sources/canli.js';
import { STALE_AFTER_MS } from './collector.js';

const CLOSE_ALLOWANCE_MS = 60 * 60 * 1000;

// Compare decimal integers at a common scale: |second - Doviz| * 200 > Doviz.
// No rounded percentage or binary floating point is used at the 0.5% boundary.
function integers(a, b) {
  const parts = [a, b].map(value => String(value).split('.'));
  const scale = Math.max(...parts.map(([, fraction = '']) => fraction.length));
  return parts.map(([whole, fraction = '']) => BigInt(whole + fraction.padEnd(scale, '0')));
}

function differs(a, b) {
  const [left, right] = integers(a, b);
  return left !== right;
}

function deviates(a, b) {
  const [second, doviz] = integers(a, b);
  return (second > doviz ? second - doviz : doviz - second) * 200n > doviz;
}

export function createSecondOpinion({ reader, getDovizQuote, now = Date.now, log = () => {} }) {
  let quote = null;
  let movementAfterMs = null;
  let unchanged = false;
  let comparison = null;
  let unavailable = true;
  let loggedFailure = false;
  let timer = null;
  let running = false;
  let controller = null;
  let inFlight = null;

  function pollOnce() {
    if (inFlight) return inFlight;
    const requestController = new AbortController();
    controller = requestController;
    inFlight = Promise.resolve().then(async () => {
      try {
        const next = await reader.read(requestController.signal);
        if (requestController.signal.aborted) return;
        unchanged = quote !== null && !differs(next.buy, quote.buy) && !differs(next.sell, quote.sell);
        // A changed price moved sometime AFTER the preceding reading, not
        // necessarily after Doviz's quote or at the time we first saw it.
        if (quote && !unchanged) movementAfterMs = quote.fetchedAtMs;
        const reference = getDovizQuote();
        const comparable = reference !== null && reference.fetchedAtMs <= next.fetchedAtMs
          && next.fetchedAtMs - reference.fetchedAtMs <= SECOND_OPINION_INTERVAL_MS;
        comparison = comparable ? {
          doviz: { ...reference },
          deviating: deviates(next.buy, reference.buy) || deviates(next.sell, reference.sell),
        } : null;
        quote = next;
        unavailable = false;
        loggedFailure = false;
      } catch {
        if (requestController.signal.aborted) return;
        unavailable = true;
        if (!loggedFailure) log('[second opinion] Cannot read GRAM from the front page; stale alerts use the normal rules');
        loggedFailure = true;
      } finally {
        controller = null;
        inFlight = null;
      }
    });
    return inFlight;
  }

  function getStatus(at = now()) {
    const doviz = getDovizQuote();
    const available = !unavailable && quote !== null
      && at - quote.fetchedAtMs <= SECOND_OPINION_INTERVAL_MS + SECOND_OPINION_TIMEOUT_MS;
    return {
      quote,
      doviz: comparison?.doviz ?? null,
      available,
      deviating: available ? comparison?.deviating ?? null : null,
      marketClosed: available && unchanged && doviz?.providerTimestampMs != null
        && at - doviz.fetchedAtMs <= STALE_AFTER_MS
        && quote.fetchedAtMs > doviz.providerTimestampMs
        && (movementAfterMs === null || movementAfterMs <= doviz.providerTimestampMs + CLOSE_ALLOWANCE_MS),
    };
  }

  function start() {
    if (running) return;
    running = true;
    void pollOnce();
    // Fixed request cadence, also after errors. Never runs on the collector's loop.
    timer = setInterval(() => { void pollOnce(); }, SECOND_OPINION_INTERVAL_MS);
  }

  async function stop() {
    running = false;
    clearInterval(timer);
    timer = null;
    controller?.abort();
    await inFlight;
  }

  return { start, stop, pollOnce, getStatus };
}
