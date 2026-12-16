export const DEFAULT_ANLIK_URL = 'https://anlikaltinfiyatlari.com/js/fetch/kapalicarsi.php';

const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DOT_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const TIME_ONLY_RE = /^(\d{2}):(\d{2}):(\d{2})$/;
const DMY_TIME_RE = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/;
const YMD_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

export function parseDotNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!DOT_NUMBER_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function validTime(hour, minute, second) {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}

function toIstanbulUtcMs(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || !validTime(hour, minute, second)) return null;
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wallMs);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return wallMs - ISTANBUL_OFFSET_MS;
}

export function parseIstanbulTimestamp(value, nowMs = Date.now()) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const timeOnly = TIME_ONLY_RE.exec(trimmed);
  if (timeOnly) {
    const [, h, m, s] = timeOnly.map(Number);
    if (!validTime(h, m, s)) return null;
    const istanbulNow = new Date(nowMs + ISTANBUL_OFFSET_MS);
    let candidate = toIstanbulUtcMs(
      istanbulNow.getUTCFullYear(),
      istanbulNow.getUTCMonth() + 1,
      istanbulNow.getUTCDate(),
      h, m, s,
    );
    if (candidate === null) return null;
    if (candidate - nowMs > FUTURE_SKEW_MS) candidate -= DAY_MS;
    else if ((candidate + DAY_MS) - nowMs <= FUTURE_SKEW_MS) candidate += DAY_MS;
    return candidate;
  }

  const dmy = DMY_TIME_RE.exec(trimmed);
  if (dmy) {
    const [, day, month, year, h, m, s] = dmy.map(Number);
    return toIstanbulUtcMs(year, month, day, h, m, s);
  }

  const ymd = YMD_TIME_RE.exec(trimmed);
  if (ymd) {
    const [, year, month, day, h, m, s] = ymd.map(Number);
    return toIstanbulUtcMs(year, month, day, h, m, s);
  }

  return null;
}

export function parseAnlikPayload(payload, nowMs = Date.now()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid Anlik response: expected JSON object');
  }

  const upstreamSource = typeof payload.SOURCE?.source === 'string' && payload.SOURCE.source.trim()
    ? payload.SOURCE.source.trim()
    : null;

  const items = [];
  for (const [symbol, entry] of Object.entries(payload)) {
    if (symbol === 'SOURCE') continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (!Object.hasOwn(entry, 'alis') || !Object.hasOwn(entry, 'satis')) continue;

    const buy = parseDotNumber(entry.alis);
    const sell = parseDotNumber(entry.satis);
    if (buy === null || sell === null || buy <= 0 || sell <= 0) continue;

    const percent = Object.hasOwn(entry, 'percent') ? parseDotNumber(entry.percent) : null;
    const providerTimestampRaw = typeof entry.zaman === 'string' ? entry.zaman : null;
    const providerTimestampMs = parseIstanbulTimestamp(providerTimestampRaw, nowMs);
    const providerTimestamp = providerTimestampMs !== null ? new Date(providerTimestampMs).toISOString() : null;

    items.push({
      symbol,
      buy,
      sell,
      percent,
      raw: structuredClone(entry),
      providerTimestamp,
      providerTimestampMs,
      providerTimestampRaw,
    });
  }

  if (items.length === 0) {
    throw new Error('Invalid Anlik response: no valid price entries found');
  }

  return {
    source: 'anlik',
    upstreamSource,
    fetchedAt: new Date(nowMs).toISOString(),
    fetchedAtMs: nowMs,
    items,
  };
}

export function createAnlikSource({
  url = DEFAULT_ANLIK_URL,
  timeoutMs = 10000,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  return {
    name: 'anlik',
    async fetchSnapshot(signal) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response;
      try {
        response = await fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: combinedSignal,
          redirect: 'error',
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('Anlik upstream request failed or timed out');
      }
      if (!response.ok) {
        await response.body?.cancel?.();
        throw new Error(`Anlik upstream request failed (HTTP ${response.status})`);
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error('Anlik upstream returned invalid JSON');
      }
      return parseAnlikPayload(payload, now());
    },
  };
}
