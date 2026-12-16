import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import WebSocket from 'ws';

export async function loadKey(env = process.env, file = '.env') {
  if (env.HASFIYAT_API_KEY?.trim()) return env.HASFIYAT_API_KEY.trim();
  let content;
  try { content = await readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Cannot read local .env'); }
  const key = parseEnv(content ?? '').HASFIYAT_API_KEY?.trim();
  if (!key) throw new Error('Set HASFIYAT_API_KEY in the environment or a KEY=value .env file');
  return key;
}

// Do not include response bodies, socket URLs, or underlying network errors in diagnostics.
export function redact(text, key) {
  return key ? String(text).split(key).join('[REDACTED]').split(encodeURIComponent(key)).join('[REDACTED]') : String(text);
}

export function parsePrices(data) {
  if (!Array.isArray(data) || data.some(item => !item ||
    typeof item.title !== 'string' || typeof item.buy !== 'string' || typeof item.sell !== 'string')) {
    throw new Error('Invalid price array');
  }
  return data;
}

export function parsePriceResponse(body, { source, symbols } = {}) {
  if (!body || typeof body.source !== 'string' || (source && body.source !== source)) {
    throw new Error('Unexpected price source');
  }
  const data = parsePrices(body.data);
  if (body.count !== undefined && body.count !== data.length) throw new Error('Invalid price count');
  if (symbols?.length && data.some(item => !symbols.includes(item.title))) throw new Error('Unexpected price symbol');
  return body;
}

const validBars = bars => Array.isArray(bars) && bars.every(bar => bar && typeof bar.time === 'string' &&
  ['open', 'high', 'low', 'close'].every(field => Number.isFinite(bar[field])));

export function parseHistory(body, symbol) {
  const all = symbol === '*';
  if (!body || body.source !== 'harem' || (all
    ? !body.data || typeof body.data !== 'object' || Array.isArray(body.data) || !Object.values(body.data).every(validBars)
    : body.symbol !== symbol || !validBars(body.data))) {
    throw new Error('Invalid history response or unexpected symbol');
  }
  if (!all && body.count !== undefined && body.count !== body.data.length) throw new Error('Invalid history count');
  return body;
}

export async function request(path, params, key, base = 'https://api.hasfiyat.com') {
  const url = new URL(path, base);
  for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, value);
  let response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000), redirect: 'error' });
  } catch { throw new Error('REST request failed or timed out'); }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error([401, 403].includes(response.status) ? `Authentication failed (HTTP ${response.status})` : `REST request failed (HTTP ${response.status})`);
  }
  try { return await response.json(); }
  catch { throw new Error('Invalid JSON response'); }
}

export async function prices({ key, source, symbols, base }) {
  return parsePriceResponse(await request('/api/prices', { source, symbols: symbols?.join(',') }, key, base), { source, symbols });
}

export async function history({ key, symbol, from, to, period = '1d', base }) {
  return parseHistory(await request('/api/prices/history', { source: 'harem', symbol, from, to, period }, key, base), symbol);
}

export function stream({ key, source = 'harem', duration, signal, emit,
  endpoint = 'wss://api.hasfiyat.com/stream', backoff = 1000, maxBackoff = 30000,
  onReconnect = () => {} }) {
  return new Promise((resolve, reject) => {
    let socket, retryTimer, durationTimer, closeTimer, stopped = false, delay = backoff;
    const url = new URL(endpoint);
    url.searchParams.set('source', source);
    url.searchParams.set('token', key);
    function finish(error) {
      if (stopped) return;
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(durationTimer);
      signal?.removeEventListener('abort', stop);
      const settle = () => { clearTimeout(closeTimer); error ? reject(error) : resolve(); };
      if (socket && socket.readyState !== WebSocket.CLOSED) {
        socket.once('close', settle);
        closeTimer = setTimeout(() => socket.terminate(), 1000);
        if (socket.readyState === WebSocket.OPEN) socket.close(1000);
        else socket.terminate();
      } else settle();
    }
    function stop() { finish(); }
    function connect() {
      if (stopped) return;
      try { socket = new WebSocket(url, { handshakeTimeout: 15000, followRedirects: false }); }
      catch { finish(new Error('Cannot open stream')); return; }
      socket.on('unexpected-response', (_request, response) => {
        const status = response.statusCode;
        response.resume();
        finish(new Error([401, 403].includes(status) ? `Authentication failed (HTTP ${status})` : `Stream handshake failed (HTTP ${status})`));
      });
      socket.on('message', message => {
        if (stopped) return;
        try {
          const body = JSON.parse(message.toString());
          if (body && !Array.isArray(body) && body.error) {
            finish(new Error('Stream rejected authentication or source; check key, subscription and source'));
            return;
          }
          const data = parsePrices(body);
          delay = backoff;
          emit(data);
        } catch { finish(new Error('Invalid stream snapshot')); }
      });
      // ws emits close after network errors. Never print its credential-bearing URL.
      socket.on('error', () => {});
      socket.on('close', code => {
        if (stopped) return;
        if ([1008, 4001, 4003, 4401, 4403].includes(code)) {
          finish(new Error('Stream authentication or policy failure'));
          return;
        }
        onReconnect(delay);
        retryTimer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, maxBackoff);
      });
    }
    if (signal?.aborted) { finish(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    if (duration !== undefined) durationTimer = setTimeout(stop, duration * 1000);
    connect();
  });
}
