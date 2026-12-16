import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer, WebSocket } from 'ws';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_HISTORY_LIMIT = 10000;
const DEFAULT_HISTORY_LIMIT = 1000;
const MAX_WS_BUFFERED_BYTES = 1024 * 1024;

function sha256(value) {
  return createHash('sha256').update(String(value)).digest();
}

function constantTimeEquals(a, b) {
  return timingSafeEqual(sha256(a), sha256(b));
}

function extractApiKey(req, url, { allowQueryToken = false } = {}) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  if (allowQueryToken) {
    const token = url.searchParams.get('token');
    if (token && token.trim()) return token.trim();
  }
  return '';
}

export function parseTimeBound(value, { endOfDay = false } = {}) {
  const trimmed = value.trim();
  const dateOnly = DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    const [, yStr, mStr, dStr] = dateOnly;
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    const ms = endOfDay
      ? Date.UTC(year, month - 1, day, 23, 59, 59, 999)
      : Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return null;
    }
    return ms;
  }
  if (!ISO_TS_RE.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

export function createApp({ collector, store, apiKey = '' } = {}) {
  if (!collector) throw new Error('createApp requires a collector');
  if (!store) throw new Error('createApp requires a store');

  const expectedKey = String(apiKey || '').trim();

  function isAuthorized(req, url, options) {
    if (!expectedKey) return true;
    const supplied = extractApiKey(req, url, options);
    return supplied.length > 0 && constantTimeEquals(supplied, expectedKey);
  }

  const wss = new WebSocketServer({ noServer: true });

  const unsubscribe = collector.subscribe(snapshot => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({ type: 'snapshot', ...snapshot });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < MAX_WS_BUFFERED_BYTES) {
        client.send(payload);
      }
    }
  });

  wss.on('connection', ws => {
    ws.on('error', () => {});
    const snapshot = collector.getSnapshot();
    if (snapshot && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'snapshot', ...snapshot }));
    }
  });

  const server = createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Invalid request URL' });
      return;
    }

    if (!isAuthorized(req, url, { allowQueryToken: false })) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
      return;
    }

    const { pathname } = url;

    if (pathname === '/health') {
      const health = collector.getHealth();
      sendJson(res, health.hasSnapshot ? 200 : 503, health);
      return;
    }

    if (pathname === '/prices') {
      const snapshot = collector.getSnapshot();
      if (!snapshot) {
        const health = collector.getHealth();
        sendJson(res, 503, {
          error: 'No price snapshot available yet',
          stale: true,
          upstreamOk: health.upstreamOk,
          lastError: health.lastError,
        });
        return;
      }
      sendJson(res, 200, snapshot);
      return;
    }

    if (pathname.startsWith('/prices/')) {
      const rawSymbol = pathname.slice('/prices/'.length);
      if (!rawSymbol || rawSymbol.includes('/')) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      let symbol;
      try { symbol = decodeURIComponent(rawSymbol).trim(); }
      catch {
        sendJson(res, 400, { error: 'Malformed symbol encoding' });
        return;
      }
      if (!symbol) {
        sendJson(res, 400, { error: 'Symbol must not be empty' });
        return;
      }
      const result = collector.getQuote(symbol);
      if (!result) {
        const health = collector.getHealth();
        sendJson(res, 503, {
          error: 'No price snapshot available yet',
          stale: true,
          upstreamOk: health.upstreamOk,
          lastError: health.lastError,
        });
        return;
      }
      if (!result.price) {
        sendJson(res, 404, { error: 'Symbol not found', symbol });
        return;
      }
      const { snapshot, price } = result;
      sendJson(res, 200, {
        source: snapshot.source,
        upstreamSource: snapshot.upstreamSource,
        fetchedAt: snapshot.fetchedAt,
        fetchAgeMs: snapshot.fetchAgeMs,
        stale: price.stale || !snapshot.upstreamOk || snapshot.fetchAgeMs > snapshot.staleAfterMs,
        staleAfterMs: snapshot.staleAfterMs,
        upstreamOk: snapshot.upstreamOk,
        lastError: snapshot.lastError,
        price,
      });
      return;
    }

    if (pathname === '/history') {
      const symbolParam = url.searchParams.get('symbol');
      const symbol = symbolParam && symbolParam.trim() ? symbolParam.trim() : null;

      const fromParam = url.searchParams.get('from');
      const toParam = url.searchParams.get('to');
      const limitParam = url.searchParams.get('limit');

      let fromMs = null;
      if (fromParam !== null && fromParam.trim() !== '') {
        fromMs = parseTimeBound(fromParam, { endOfDay: false });
        if (fromMs === null) {
          sendJson(res, 400, { error: 'Invalid "from" timestamp: use YYYY-MM-DD or ISO-8601 with timezone' });
          return;
        }
      }

      let toMs = null;
      if (toParam !== null && toParam.trim() !== '') {
        toMs = parseTimeBound(toParam, { endOfDay: true });
        if (toMs === null) {
          sendJson(res, 400, { error: 'Invalid "to" timestamp: use YYYY-MM-DD or ISO-8601 with timezone' });
          return;
        }
      }

      if (fromMs !== null && toMs !== null && fromMs > toMs) {
        sendJson(res, 400, { error: '"from" must not be after "to"' });
        return;
      }

      let limit = DEFAULT_HISTORY_LIMIT;
      if (limitParam !== null && limitParam.trim() !== '') {
        const parsed = Number(limitParam.trim());
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_HISTORY_LIMIT) {
          sendJson(res, 400, { error: `Invalid "limit": must be an integer between 1 and ${MAX_HISTORY_LIMIT}` });
          return;
        }
        limit = parsed;
      }

      const ticks = store.queryHistory({ symbol, fromMs, toMs, limit });
      sendJson(res, 200, {
        symbol,
        from: fromMs !== null ? new Date(fromMs).toISOString() : null,
        to: toMs !== null ? new Date(toMs).toISOString() : null,
        limit,
        count: ticks.length,
        ticks,
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (url.pathname !== '/stream') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!isAuthorized(req, url, { allowQueryToken: true })) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit('connection', ws, req);
    });
  });

  async function listen({ host = '127.0.0.1', port = 8787 } = {}) {
    server.listen(port, host);
    await once(server, 'listening');
    const addr = server.address();
    return { host: addr.address, port: addr.port };
  }

  async function close() {
    unsubscribe();
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.close(1001, 'Server shutting down');
      } else {
        client.terminate();
      }
    }
    await new Promise(resolve => wss.close(resolve));
    if (server.listening) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
  }

  return { server, wss, listen, close };
}
