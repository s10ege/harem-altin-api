import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { loadKey, redact, parsePrices, parsePriceResponse, parseHistory, request, prices, history, stream } from '../client.js';
const fixture = async name => JSON.parse(await readFile(new URL(`fixtures/${name}.json`, import.meta.url)));
const snapshot = await fixture('snapshot');

async function server(t, handler) {
  const http = createServer(handler);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise(resolve => { http.closeAllConnections(); http.close(resolve); }));
  return { http, base: `http://127.0.0.1:${http.address().port}` };
}
async function socketServer(t, handler) {
  const { http, base } = await server(t);
  const ws = new WebSocketServer({ server: http });
  ws.on('connection', handler);
  t.after(() => { for (const socket of ws.clients) socket.terminate(); ws.close(); });
  return base.replace('http:', 'ws:') + '/stream';
}

test('environment takes precedence; KEY=value, quoted keys, missing key and legacy curl', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hasfiyat-'));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, '.env');
  await writeFile(file, 'HASFIYAT_API_KEY="local-test-value"\n');
  assert.equal(await loadKey({ HASFIYAT_API_KEY: 'env-test-value' }, file), 'env-test-value');
  assert.equal(await loadKey({}, file), 'local-test-value');
  await writeFile(file, 'curl https://api.hasfiyat.com/api/prices');
  await assert.rejects(loadKey({}, file), /KEY=value/);
  await assert.rejects(loadKey({}, join(dir, 'missing')), /Set HASFIYAT/);
});

test('price parsing preserves Turkish strings and rejects unrequested symbols', async () => {
  const body = await fixture('prices');
  assert.equal(parsePrices(body.data)[0].buy, '6.584,13');
  assert.equal(parsePrices(body.data)[2].sell, '42,3600');
  const filtered = { ...body, count: 1, data: [body.data[2]] };
  assert.deepEqual(parsePriceResponse(filtered, { source: 'harem', symbols: ['USD/TL'] }), filtered);
  assert.throws(() => parsePriceResponse(body, { source: 'harem', symbols: ['USD/TL'] }), /symbol/);
  assert.throws(() => parsePriceResponse(filtered, { source: 'harem', symbols: ['USD'] }), /symbol/);
  assert.throws(() => parsePriceResponse({ ...body, count: 100 }), /count/);
  assert.throws(() => parsePriceResponse(body, { source: 'other' }), /source/);
  for (const value of [null, {}, [{ title: 'A', buy: 1, sell: '2' }]]) assert.throws(() => parsePrices(value));
});

test('dot-only thousands and optional numeric fields survive REST and stream parsing', async () => {
  const body = await fixture('numeric-prices');
  const result = parsePriceResponse(body, { source: 'harem' });
  assert.deepEqual(result, body);
  assert.equal(result.data[0].buy, '10.467');
  assert.equal(result.data[0].buyNum, 10467);
  assert.equal(result.data[1].buy, '211.907');
  assert.equal(result.data[1].buyNum, 211907);
  assert.deepEqual(parsePrices(body.data), body.data);
});

test('history validates requested symbol and numeric OHLC', async () => {
  const body = await fixture('history');
  assert.equal(parseHistory(body, 'HAS ALTIN').data[0].close, 6595.4);
  assert.throws(() => parseHistory(body, 'USD/TL'));
  assert.throws(() => parseHistory({ ...body, data: [{ ...body.data[0], close: '6.595,40' }] }, 'HAS ALTIN'));
});

test('history for symbol * accepts the documented object of bar arrays', async () => {
  const all = await fixture('history-all');
  assert.deepEqual(parseHistory(all, '*'), all);
  assert.equal(parseHistory(all, '*').data['USD/TL'][1].close, 42.41);
  assert.throws(() => parseHistory({ ...all, data: { ...all.data, 'USD/TL': [{ ...all.data['USD/TL'][0], close: '42,36' }] } }, '*'));
  assert.throws(() => parseHistory({ ...all, data: all.data['USD/TL'] }, '*'));
  assert.throws(() => parseHistory({ ...all, symbol: 'HAS ALTIN' }, 'HAS ALTIN'));
});

test('REST paths, headers, query encoding, parsing and no retry on failures', async t => {
  let calls = 0, filter = true;
  const { base } = await server(t, async (req, res) => {
    calls++;
    assert.equal(req.headers.authorization, 'Bearer test-only');
    const url = new URL(req.url, 'http://local');
    if (url.pathname.endsWith('history')) {
      const symbol = url.searchParams.get('symbol');
      assert.ok(['HAS ALTIN', '*'].includes(symbol));
      res.end(JSON.stringify(await fixture(symbol === '*' ? 'history-all' : 'history')));
    } else {
      assert.equal(url.searchParams.get('symbols'), 'HAS ALTIN,USD/TL');
      const body = await fixture('prices');
      res.end(JSON.stringify(filter ? { ...body, count: 2, data: [body.data[0], body.data[2]] } : body));
    }
  });
  const result = await prices({ key: 'test-only', source: 'harem', symbols: ['HAS ALTIN', 'USD/TL'], base });
  assert.deepEqual([result.count, result.data.map(item => item.title), result.dataAgeMs], [2, ['HAS ALTIN', 'USD/TL'], 1200]);
  assert.equal((await history({ key: 'test-only', symbol: 'HAS ALTIN', from: '2026-10-19', to: '2026-10-19', base })).count, 1);
  assert.deepEqual(Object.keys((await history({ key: 'test-only', symbol: '*', from: '2026-09-01', to: '2026-10-20', base })).data), ['HAS ALTIN', 'USD/TL']);
  filter = false;
  await assert.rejects(prices({ key: 'test-only', source: 'harem', symbols: ['HAS ALTIN', 'USD/TL'], base }), /Unexpected price symbol/);
  assert.equal(calls, 4);
});

for (const status of [401, 403, 429, 500]) test(`REST HTTP ${status} fails once without echoing response secrets`, async t => {
  let calls = 0;
  const { base } = await server(t, (_req, res) => { calls++; res.writeHead(status); res.end('test-secret'); });
  await assert.rejects(request('/', {}, 'test-secret', base), error => !error.message.includes('test-secret') && error.message.includes(String(status)));
  assert.equal(calls, 1);
});

test('invalid JSON fails safely', async t => {
  const { base } = await server(t, (_req, res) => res.end('not JSON test-secret'));
  await assert.rejects(request('/', {}, 'test-secret', base), /Invalid JSON response/);
});

test('stream emits complete snapshots, reconnects after a local drop and closes normally', { timeout: 3000 }, async t => {
  let connections = 0, clean = false;
  const endpoint = await socketServer(t, (ws, req) => {
    assert.equal(new URL(req.url, 'http://local').searchParams.get('token'), 'test-only');
    connections++;
    ws.send(JSON.stringify(snapshot));
    if (connections === 1) setTimeout(() => ws.terminate(), 5);
    else ws.on('close', code => { clean = code === 1000; });
  });
  const received = [], retries = [];
  await stream({ key: 'test-only', endpoint, duration: 0.15, backoff: 5, maxBackoff: 10,
    emit: data => received.push(data), onReconnect: delay => retries.push(delay) });
  assert.equal(connections, 2);
  assert.deepEqual(received, [snapshot, snapshot]);
  assert.deepEqual(retries, [5]);
  // Server receives the close frame before acknowledging the client's shutdown.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(clean, true);
});

test('stream capped backoff and abort during reconnect wait', { timeout: 3000 }, async t => {
  let connections = 0;
  const endpoint = await socketServer(t, ws => { connections++; ws.terminate(); });
  const controller = new AbortController(), delays = [];
  await stream({ key: 'test-only', endpoint, signal: controller.signal, backoff: 5, maxBackoff: 10,
    emit: () => assert.fail(), onReconnect: delay => { delays.push(delay); if (delays.length === 3) setTimeout(() => controller.abort(), 1); } });
  assert.deepEqual(delays, [5, 10, 10]);
  assert.equal(connections, 3);
});

for (const mode of ['error', '1008', '401', '403', 'malformed']) test(`stream ${mode} stops without retry`, { timeout: 3000 }, async t => {
  let connections = 0;
  let endpoint;
  if (['401', '403'].includes(mode)) {
    const { base } = await server(t, (_req, res) => { connections++; res.writeHead(Number(mode)); res.end(); });
    endpoint = base.replace('http:', 'ws:');
  } else endpoint = await socketServer(t, async ws => {
    connections++;
    if (mode === '1008') ws.close(1008, 'test-secret');
    else ws.send(mode === 'error' ? JSON.stringify(await fixture('auth')) : 'invalid JSON');
  });
  await assert.rejects(stream({ key: 'test-secret', endpoint, duration: 1, backoff: 5,
    emit: () => assert.fail(), onReconnect: () => assert.fail('must not retry') }), error => !error.message.includes('test-secret'));
  assert.equal(connections, 1);
});

test('CLI help, invalid options and dates work offline and redact parse errors', async () => {
  const cli = new URL('../cli.js', import.meta.url);
  for (const args of [['--help'], ['prices', '--unknown', 'test-secret'], ['history', '--symbol', 'HAS ALTIN', '--from', '2026-02-30', '--to', '2026-03-01'], ['stream', '--duration', '301']]) {
    const proc = spawn(process.execPath, [cli.pathname, ...args], { env: { PATH: process.env.PATH, HASFIYAT_API_KEY: 'test-secret' } });
    let out = '', err = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.stderr.on('data', chunk => { err += chunk; });
    const [code] = await once(proc, 'close');
    assert.equal(code, args[0] === '--help' ? 0 : 1);
    assert.ok(!(out + err).includes('test-secret'));
  }
  assert.equal(redact('test-secret token=test-secret', 'test-secret'), '[REDACTED] token=[REDACTED]');
});

test('CLI history accepts long windows and * but rejects reversed windows and other periods', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hasfiyat-'));
  t.after(() => rm(dir, { recursive: true }));
  const cli = new URL('../cli.js', import.meta.url);
  const run = async args => {
    const proc = spawn(process.execPath, [cli.pathname, 'history', ...args], { cwd: dir, env: { PATH: process.env.PATH } });
    let err = '';
    proc.stderr.on('data', chunk => { err += chunk; });
    const [code] = await once(proc, 'close');
    assert.equal(code, 1);
    return err;
  };
  assert.match(await run(['--symbol', 'HAS ALTIN', '--from', '2026-10-04', '--to', '2026-12-15']), /Set HASFIYAT_API_KEY/);
  assert.match(await run(['--symbol', '*', '--from', '2026-12-01', '--to', '2026-12-15', '--period', '1h']), /Set HASFIYAT_API_KEY/);
  assert.match(await run(['--symbol', 'HAS ALTIN', '--from', '2026-12-15', '--to', '2026-12-14']), /from not after to/);
  assert.match(await run(['--symbol', 'HAS ALTIN,USD/TL', '--from', '2026-12-14', '--to', '2026-12-15']), /one symbol/);
  assert.match(await run(['--symbol', 'HAS ALTIN', '--from', '2026-12-14', '--to', '2026-12-15', '--period', '1w']), /1d or 1h/);
});
