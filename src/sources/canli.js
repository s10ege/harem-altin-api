export const CANLI_URL = 'https://canlialtinfiyatlari.com/';
export const SECOND_OPINION_INTERVAL_MS = 5 * 60 * 1000;
export const SECOND_OPINION_TIMEOUT_MS = 10000;

export function parseCanliPage(html, nowMs = Date.now()) {
  function value(id) {
    const matches = [...html.matchAll(new RegExp(`<[^>]+\\bid=["']${id}["'][^>]*>\\s*([^<]*?)\\s*<`, 'g'))];
    if (matches.length !== 1) throw new Error('Invalid second opinion page: missing or ambiguous GRAM quote');
    return matches[0][1].trim();
  }
  const buy = value('KC_GRAM_ALIS');
  const sell = value('KC_GRAM_SATIS');
  const providerTimestampRaw = value('KC_GRAM_ZAMAN');
  if (![buy, sell].every(price => /^\d+(?:\.\d+)?$/.test(price) && /[1-9]/.test(price))
    || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(providerTimestampRaw)) {
    throw new Error('Invalid second opinion page: invalid GRAM price or time');
  }
  return { buy, sell, providerTimestampRaw, fetchedAt: new Date(nowMs).toISOString(), fetchedAtMs: nowMs };
}

// Only the public front page is requested. This Source never supplies service prices.
export function createCanliReader({ fetchImpl = fetch, now = Date.now } = {}) {
  return {
    async read(signal) {
      const response = await fetchImpl(CANLI_URL, {
        headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; harem-altin-api)' },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(SECOND_OPINION_TIMEOUT_MS)])
          : AbortSignal.timeout(SECOND_OPINION_TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel?.();
        throw new Error('Second opinion page request failed');
      }
      return parseCanliPage(await response.text(), now());
    },
  };
}
