import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer, WebSocket } from 'ws';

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
  if (allowQueryToken) {
    const token = url.searchParams.get('token');
    if (token && token.trim()) return token.trim();
  }
  return '';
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

export function createApp({ collector, apiKey = '' } = {}) {
  if (!collector) throw new Error('createApp requires a collector');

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
        fallback: snapshot.fallback,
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
