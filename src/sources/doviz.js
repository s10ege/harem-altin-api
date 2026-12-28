import { parseIstanbulTimestamp } from './anlik.js';

export const DEFAULT_DOVIZ_URLS = Object.freeze([
  'https://altin.doviz.com/harem',
  'https://kur.doviz.com/harem',
]);

// doviz.com row key (gold page) or currency code (currency page) -> Instrument symbol used by the Anlik Source.
const GOLD_SYMBOLS = Object.freeze({
  '23-ons': 'ONS',
  '23-gram-altin': 'GRAM',
  '23-ceyrek-altin': 'CEYREK',
  '23-eski-ceyrek-altin': 'CEYREK_ESKI',
  '23-yarim-altin': 'YARIM',
  '23-eski-yarim-altin': 'YARIM_ESKI',
  '23-tam-altin': 'TEK',
  '23-eski-tam-altin': 'TEK_ESKI',
  '23-ata-altin': 'ATA',
  '23-eski-ata-altin': 'ATA_ESKI',
  '23-14-ayar-altin': 'AYAR14',
  '23-22-ayar-bilezik': 'AYAR22',
  '23-gremse-altin': 'GREMSE',
  '23-eski-gremse-altin': 'GREMSE_ESKI',
  '23-usd-kg': 'USDKG',
  '23-eur-kg': 'EURKG',
  '23-gumus': 'GUMUSTRY',
});
const CURRENCY_SYMBOLS = Object.freeze({
  USD: 'USDTRY',
  EUR: 'EURTRY',
  GBP: 'GBPTRY',
  CHF: 'CHFTRY',
  CAD: 'CADTRY',
  AUD: 'AUDTRY',
  SEK: 'SEKTRY',
  NOK: 'NOKTRY',
  JPY: 'JPYTRY',
  SAR: 'SARTRY',
});

const ROW_RE = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/g;
const TS_RE = /data-socket-key="([^"]+)" data-socket-attr="ts"[^>]*>\s*(\d{2}:\d{2})\s*</;
const BID_RE = /data-socket-attr="bid"[^>]*>\s*([^<]*?)\s*</;
const ASK_RE = /data-socket-attr="ask"[^>]*>\s*([^<]*?)\s*</;
const RATE_RE = /class="[^"]*\brate-val\b[^"]*"\s*>\s*([^<]*?)\s*</g;
const CURRENCY_ROW_RE = /data-name="([A-Z]{3}) - /;

// Turkish number format: "3.699,80" -> 3699.8
export function parseTurkishNumber(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\./g, '').replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAY_MS = 24 * 60 * 60 * 1000;

// Only the table's Harem source line dates its rows, never the fetch clock or news dates.
function pageTimestamp(html) {
  const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  const match = /Son güncelleme:\s*(\d{1,2}) (\S+) (\d{4}),? (\d{2}:\d{2}) · Kaynak:\s*Harem\b/.exec(text);
  if (!match) return null;
  const [, day, monthName, year, time] = match;
  const month = MONTHS.indexOf(monthName) + 1;
  if (!month) return null;
  return parseIstanbulTimestamp(`${day.padStart(2, '0')}-${String(month).padStart(2, '0')}-${year} ${time}:00`);
}

// Rows later than the page's own clock belong to the preceding day.
function minuteTimestampMs(hhmm, pageMs, nowMs) {
  if (pageMs === null || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const localDay = new Date(pageMs + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let start = Date.parse(`${localDay}T${hhmm}:00+03:00`);
  if (start > pageMs) start -= DAY_MS;
  if (start > nowMs) return null;
  return Math.min(start + 59_000, nowMs);
}

function buildItem(symbol, bidRaw, askRaw, hhmm, pageMs, nowMs) {
  const buy = parseTurkishNumber(bidRaw);
  const sell = parseTurkishNumber(askRaw);
  if (buy === null || sell === null || buy <= 0 || sell <= 0) return null;
  const providerTimestampMs = minuteTimestampMs(hhmm, pageMs, nowMs);
  return {
    symbol,
    buy,
    sell,
    buyDecimal: bidRaw.trim().replace(/\./g, '').replace(',', '.'),
    sellDecimal: askRaw.trim().replace(/\./g, '').replace(',', '.'),
    // doviz.com's change figure uses a different baseline than Harem's, so it is not republished.
    percent: null,
    raw: { alis: bidRaw, satis: askRaw, zaman: hhmm },
    providerTimestamp: providerTimestampMs !== null ? new Date(providerTimestampMs).toISOString() : null,
    providerTimestampMs,
    providerTimestampRaw: hhmm,
  };
}

export function parseDovizGoldPage(html, nowMs = Date.now()) {
  const items = [];
  const pageMs = pageTimestamp(html);
  for (const [, , body] of html.matchAll(ROW_RE)) {
    const ts = TS_RE.exec(body);
    if (!ts || !Object.hasOwn(GOLD_SYMBOLS, ts[1])) continue;
    const item = buildItem(
      GOLD_SYMBOLS[ts[1]],
      BID_RE.exec(body)?.[1],
      ASK_RE.exec(body)?.[1],
      ts[2],
      pageMs,
      nowMs,
    );
    if (item) items.push(item);
  }
  return items;
}

export function parseDovizCurrencyPage(html, nowMs = Date.now()) {
  const items = [];
  const pageMs = pageTimestamp(html);
  for (const [, attrs, body] of html.matchAll(ROW_RE)) {
    const code = CURRENCY_ROW_RE.exec(attrs)?.[1];
    if (!code || !Object.hasOwn(CURRENCY_SYMBOLS, code)) continue;
    const rates = [...body.matchAll(RATE_RE)].map(m => m[1]);
    const ts = TS_RE.exec(body);
    if (rates.length < 2 || !ts) continue;
    const item = buildItem(CURRENCY_SYMBOLS[code], rates[0], rates[1], ts[2], pageMs, nowMs);
    if (item) items.push(item);
  }
  return items;
}

export function parseDovizPages(pages, nowMs = Date.now()) {
  const items = [
    ...parseDovizGoldPage(pages.gold ?? '', nowMs),
    ...parseDovizCurrencyPage(pages.currency ?? '', nowMs),
  ];
  if (items.length === 0) {
    throw new Error('Invalid Doviz response: no valid price entries found');
  }
  return {
    source: 'doviz',
    upstreamSource: 'Harem',
    fetchedAt: new Date(nowMs).toISOString(),
    fetchedAtMs: nowMs,
    items,
  };
}

// Republishes Harem Altin's prices on doviz.com ("Kaynak: Harem"). Plain HTTP GET of the public pages.
export function createDovizSource({
  urls = DEFAULT_DOVIZ_URLS,
  timeoutMs = 10000,
  minIntervalMs = 15000,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  async function fetchPage(url, signal) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; harem-altin-api)' },
        signal: combinedSignal,
        redirect: 'error',
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('Doviz upstream request failed or timed out');
    }
    if (!response.ok) {
      await response.body?.cancel?.();
      throw new Error(`Doviz upstream request failed (HTTP ${response.status})`);
    }
    return response.text();
  }

  return {
    name: 'doviz',
    minIntervalMs,
    async fetchSnapshot(signal) {
      const [gold, currency] = await Promise.allSettled(urls.map(url => fetchPage(url, signal)));
      if (signal?.aborted) throw signal.reason;
      if (gold.status === 'rejected' && currency.status === 'rejected') throw gold.reason;
      return parseDovizPages({
        gold: gold.value,
        currency: currency.value,
      }, now());
    },
  };
}
