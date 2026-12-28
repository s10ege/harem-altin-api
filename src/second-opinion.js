import { SECOND_OPINION_INTERVAL_MS, SECOND_OPINION_TIMEOUT_MS } from './sources/canli.js';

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
  let changedAtMs = null;
  let observedTwice = false;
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
        if (quote) {
          observedTwice = true;
          if (differs(next.buy, quote.buy) || differs(next.sell, quote.sell)) changedAtMs = next.fetchedAtMs;
        }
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
    const comparable = available && doviz !== null
      && at - doviz.fetchedAtMs <= SECOND_OPINION_INTERVAL_MS
      && Math.abs(doviz.fetchedAtMs - quote.fetchedAtMs) <= SECOND_OPINION_INTERVAL_MS;
    return {
      quote,
      doviz,
      available,
      deviating: comparable ? deviates(quote.buy, doviz.buy) || deviates(quote.sell, doviz.sell) : null,
      marketClosed: available && observedTwice && doviz?.providerTimestampMs != null
        && quote.fetchedAtMs > doviz.providerTimestampMs
        && (changedAtMs === null || changedAtMs <= doviz.providerTimestampMs),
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
