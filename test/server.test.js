import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { loadConfig, parseSymbolMultipliersEnv } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createCollector } from '../src/collector.js';
import { createApp } from '../src/app.js';

function makeSnapshot({ fetchedAtMs, hasBuy = 6083.24, hasSell = 6120.49, hasTsMs = fetchedAtMs - 3000, sekTsMs = fetchedAtMs - 300_000 }) {
  return {
    source: 'anlik',
    upstreamSource: 'HA',
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    fetchedAtMs,
    items: [
      {
        symbol: 'HAS',
        buy: hasBuy,
        sell: hasSell,
        percent: -0.31,
        raw: { alis: String(hasBuy), satis: String(hasSell), zaman: '00:39:34', percent: '-0.31' },
        providerTimestamp: new Date(hasTsMs).toISOString(),
        providerTimestampMs: hasTsMs,
        providerTimestampRaw: '00:39:34',
      },
      {
        symbol: 'CEYREK',
        buy: 9857,
        sell: 10008,
        percent: -0.77,
        raw: { alis: '9857', satis: '10008', zaman: '00:39:34', percent: '-0.77' },
        providerTimestamp: new Date(hasTsMs).toISOString(),
        providerTimestampMs: hasTsMs,
        providerTimestampRaw: '00:39:34',
      },
      {
        symbol: 'SEKTRY',
        buy: 3.802,
        sell: 4.722,
        percent: -5.91,
        raw: { alis: '3.802', satis: '4.722', zaman: '12-12-2026 20:54:41', percent: '-5.91' },
        providerTimestamp: new Date(sekTsMs).toISOString(),
        providerTimestampMs: sekTsMs,
        providerTimestampRaw: '12-12-2026 20:54:41',
      },
    ],
  };
}

test('loadConfig supports defaults, JSON file, env overrides, and strict validation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'harem-own-api-cfg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const defaults = await loadConfig({ env: {} });
  assert.equal(defaults.host, '127.0.0.1');
  assert.equal(defaults.port, 8787);
  assert.equal(defaults.pollIntervalMs, 3000);
  assert.equal(defaults.multiplier, 1);
  assert.deepEqual(defaults.symbolMultipliers, {});

  const configPath = join(dir, 'config.json');
  await writeFile(configPath, JSON.stringify({
    host: '100.64.0.10',
    port: 9000,
    pollIntervalMs: 2500,
    multiplier: 1.003,
    symbolMultipliers: { CEYREK: 1.008 },
    apiKey: 'file-secret',
  }));

  const fromFile = await loadConfig({ env: {}, configPath });
  assert.equal(fromFile.host, '100.64.0.10');
  assert.equal(fromFile.port, 9000);
  assert.equal(fromFile.pollIntervalMs, 2500);
  assert.equal(fromFile.multiplier, 1.003);
  assert.deepEqual(fromFile.symbolMultipliers, { CEYREK: 1.008 });
  assert.equal(fromFile.apiKey, 'file-secret');

  const overridden = await loadConfig({
    configPath,
    env: {
      HOST: '127.0.0.1',
      PORT: '8080',
      PRICE_MULTIPLIER: '1.01',
      SYMBOL_MULTIPLIERS: '{"GRAM":1.002,"CEYREK":1.009}',
      API_KEY: 'env-secret',
    },
  });
  assert.equal(overridden.host, '127.0.0.1');
  assert.equal(overridden.port, 8080);
  assert.equal(overridden.multiplier, 1.01);
  assert.deepEqual(overridden.symbolMultipliers, { GRAM: 1.002, CEYREK: 1.009 });
  assert.equal(overridden.apiKey, 'env-secret');

  assert.deepEqual(parseSymbolMultipliersEnv('{"HAS":1.005}'), { HAS: 1.005 });
  assert.throws(() => parseSymbolMultipliersEnv('GRAM=1.002'), /SYMBOL_MULTIPLIERS/);

  // Blank env values fall back to the config file instead of overriding it
  const blankEnv = await loadConfig({ configPath, env: { API_KEY: '', HOST: '', PORT: '  ' } });
  assert.equal(blankEnv.apiKey, 'file-secret');
  assert.equal(blankEnv.host, '100.64.0.10');
  assert.equal(blankEnv.port, 9000);
  const blankEnvNoFile = await loadConfig({ env: { API_KEY: '', HOST: '' } });
  assert.equal(blankEnvNoFile.apiKey, '');
  assert.equal(blankEnvNoFile.host, '127.0.0.1');
  await assert.rejects(() => loadConfig({ env: { POLL_INTERVAL_MS: '500' } }), /pollIntervalMs/);
  await assert.rejects(() => loadConfig({ env: { PRICE_MULTIPLIER: '0' } }), /multiplier/);
  await assert.rejects(() => loadConfig({ env: { PORT: '70000' } }), /port/);
  await assert.rejects(() => loadConfig({ env: {}, configPath: join(dir, 'missing.json') }), /Cannot read config/);
});

test('store persists ticks to SQLite, deduplicates unchanged quotes, and supports time-range queries', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'harem-own-api-db-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'nested', 'prices.sqlite');

  const t1 = Date.parse('2026-12-16T21:00:00.000Z');
  const t2 = Date.parse('2026-12-16T21:00:05.000Z');
  const t3 = Date.parse('2026-12-16T21:00:10.000Z');

  const store = createStore(dbPath);
  const s1 = makeSnapshot({ fetchedAtMs: t1 });
  s1.items = s1.items.map(i => ({ ...i, rawBuy: i.buy, rawSell: i.sell, multiplier: 1 }));
  assert.equal(store.appendSnapshot(s1), 3);

  // Identical prices/timestamps on next poll do not bloat SQLite
  const s2Same = makeSnapshot({ fetchedAtMs: t2 });
  s2Same.items = s2Same.items.map(i => ({ ...i, rawBuy: i.buy, rawSell: i.sell, multiplier: 1 }));
  assert.equal(store.appendSnapshot(s2Same), 0);

  // Price update on HAS inserts only the changed symbol
  const s3Changed = makeSnapshot({ fetchedAtMs: t3, hasBuy: 6090.0, hasSell: 6125.0 });
  s3Changed.items = s3Changed.items.map(i => ({ ...i, rawBuy: i.buy, rawSell: i.sell, multiplier: 1 }));
  assert.equal(store.appendSnapshot(s3Changed), 1);
  store.close();

  // Reopen from disk and verify persistence + dedup state reload
  const reopened = createStore(dbPath);
  t.after(() => reopened.close());
  assert.equal(reopened.appendSnapshot(s3Changed), 0);

  const { ticks: hasTicks, truncated } = reopened.queryHistory({ symbol: 'HAS' });
  assert.equal(truncated, false);
  assert.equal(hasTicks.length, 2);
  assert.equal(hasTicks[0].buy, 6083.24);
  assert.equal(hasTicks[0].raw.alis, '6083.24');
  assert.equal(hasTicks[1].buy, 6090);

  assert.deepEqual(reopened.queryHistory({ symbol: 'has' }).ticks.map(tick => tick.buy), [6083.24, 6090]);

  // A capped query returns the newest ticks (oldest to newest) and flags truncation
  const t4 = Date.parse('2026-12-16T21:00:15.000Z');
  const s4 = makeSnapshot({ fetchedAtMs: t4, hasBuy: 6095.0, hasSell: 6130.0 });
  s4.items = s4.items.map(i => ({ ...i, rawBuy: i.buy, rawSell: i.sell, multiplier: 1 }));
  assert.equal(reopened.appendSnapshot(s4), 1);
  const capped = reopened.queryHistory({ symbol: 'HAS', limit: 2 });
  assert.equal(capped.truncated, true);
  assert.deepEqual(capped.ticks.map(tick => tick.buy), [6090, 6095]);
  const exact = reopened.queryHistory({ symbol: 'HAS', limit: 3 });
  assert.equal(exact.truncated, false);
  assert.deepEqual(exact.ticks.map(tick => tick.buy), [6083.24, 6090, 6095]);

  const { ticks: windowed } = reopened.queryHistory({ symbol: 'HAS', fromMs: t2, toMs: t3 });
  assert.equal(windowed.length, 1);
  assert.equal(windowed[0].ingestedAt, new Date(t3).toISOString());
});

test('collector tracks per-symbol staleness, serves cached snapshot on upstream failure, and deduplicates concurrent polls', async () => {
  let nowMs = Date.parse('2026-12-16T21:39:37.000Z');
  let fetchCount = 0;
  let shouldFail = false;

  const source = {
    name: 'mock-source',
    async fetchSnapshot() {
      fetchCount++;
      await new Promise(resolve => setTimeout(resolve, 10));
      if (shouldFail) throw new Error('upstream unreachable');
      return makeSnapshot({ fetchedAtMs: nowMs });
    },
  };

  const collector = createCollector({
    source,
    multiplier: 1.005,
    symbolMultipliers: { CEYREK: 1.01 },
    staleAfterMs: 60_000,
    now: () => nowMs,
  });

  // Single-flight: parallel pollOnce calls issue only one upstream fetch
  await Promise.all([collector.pollOnce(), collector.pollOnce()]);
  assert.equal(fetchCount, 1);

  const view = collector.getSnapshot();
  assert.equal(view.stale, false);
  assert.equal(view.upstreamOk, true);
  assert.equal(view.staleCount, 1); // SEKTRY is 300s old
  assert.equal(view.prices.HAS.stale, false);
  assert.equal(view.prices.SEKTRY.stale, true);
  assert.equal(view.prices.HAS.multiplier, 1.005);
  assert.equal(view.prices.CEYREK.multiplier, 1.01);
  assert.equal(view.prices.CEYREK.rawBuy, 9857);
  assert.equal(view.prices.CEYREK.buy, 9955.57);

  // Upstream goes unreachable: last-known snapshot is still served, clearly flagged stale
  shouldFail = true;
  nowMs += 5000;
  await collector.pollOnce();
  const degraded = collector.getSnapshot();
  assert.equal(degraded.stale, true);
  assert.equal(degraded.upstreamOk, false);
  assert.equal(degraded.lastError, 'upstream unreachable');
  assert.equal(degraded.prices.HAS.rawBuy, 6083.24);
  assert.equal(degraded.fetchAgeMs, 5000);

  // Even without another poll, advancing time past staleAfterMs marks every quote stale dynamically
  nowMs += 90_000;
  const aged = collector.getSnapshot();
  assert.equal(aged.prices.HAS.stale, true);
  assert.equal(aged.staleCount, 3);

  // Recovery clears error and restores fresh status
  shouldFail = false;
  await collector.pollOnce();
  const recovered = collector.getSnapshot();
  assert.equal(recovered.upstreamOk, true);
  assert.equal(recovered.lastError, null);
  assert.equal(recovered.stale, false);
  assert.equal(recovered.prices.HAS.stale, false);
});

test('REST endpoints, history filtering, optional API key, and WebSocket /stream work end-to-end', async t => {
  let nowMs = Date.parse('2026-12-16T21:39:37.000Z');
  let priceStep = 0;
  let failUpstream = false;

  const source = {
    name: 'anlik',
    async fetchSnapshot() {
      if (failUpstream) throw new Error('network down');
      priceStep++;
      return makeSnapshot({
        fetchedAtMs: nowMs,
        hasBuy: 6080 + priceStep,
        hasSell: 6120 + priceStep,
      });
    },
  };

  const store = createStore(':memory:');
  t.after(() => store.close());

  const collector = createCollector({
    source,
    store,
    multiplier: 1.005,
    symbolMultipliers: { CEYREK: 1.01 },
    staleAfterMs: 60_000,
    now: () => nowMs,
  });

  const apiKey = 'captain-local-secret';
  const app = createApp({ collector, store, apiKey });
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await collector.stop();
    await app.close();
  });

  const base = `http://127.0.0.1:${port}`;
  const authHeaders = { Authorization: `Bearer ${apiKey}` };

  // Auth enforcement
  assert.equal((await fetch(`${base}/prices`)).status, 401);
  assert.equal((await fetch(`${base}/prices`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await fetch(`${base}/prices`, { headers: { 'X-API-Key': apiKey } })).status, 401);

  // 503 before initial snapshot arrives
  const preHealth = await fetch(`${base}/health`, { headers: authHeaders });
  assert.equal(preHealth.status, 503);
  const prePrices = await fetch(`${base}/prices`, { headers: authHeaders });
  assert.equal(prePrices.status, 503);

  // Trigger first poll
  await collector.pollOnce();

  // GET /prices
  const pricesRes = await fetch(`${base}/prices`, { headers: authHeaders });
  assert.equal(pricesRes.status, 200);
  const pricesBody = await pricesRes.json();
  assert.equal(pricesBody.count, 3);
  assert.equal(pricesBody.stale, false);
  assert.equal(pricesBody.prices.HAS.rawBuy, 6081);
  assert.equal(pricesBody.prices.HAS.buy, 6111.405);
  assert.equal(pricesBody.prices.CEYREK.multiplier, 1.01);

  // GET /prices/:symbol (exact + case-insensitive + 404 + 400 + 405)
  const singleRes = await fetch(`${base}/prices/has`, { headers: authHeaders });
  assert.equal(singleRes.status, 200);
  const singleBody = await singleRes.json();
  assert.equal(singleBody.price.symbol, 'HAS');
  assert.equal(singleBody.stale, false);

  const staleSingleRes = await fetch(`${base}/prices/SEKTRY`, { headers: authHeaders });
  assert.equal(staleSingleRes.status, 200);
  assert.equal((await staleSingleRes.json()).stale, true);

  assert.equal((await fetch(`${base}/prices/UNKNOWN`, { headers: authHeaders })).status, 404);
  assert.equal((await fetch(`${base}/prices/%E0%A4%A`, { headers: authHeaders })).status, 400);
  assert.equal((await fetch(`${base}/prices`, { method: 'POST', headers: authHeaders })).status, 405);

  // WebSocket /stream rejects unauthorized and wrong path
  const badWs = new WebSocket(`ws://127.0.0.1:${port}/stream`);
  const [, badWsRes] = await once(badWs, 'unexpected-response');
  assert.equal(badWsRes.statusCode, 401);
  badWsRes.resume();

  const notFoundWs = new WebSocket(`ws://127.0.0.1:${port}/other?token=${apiKey}`);
  const [, notFoundRes] = await once(notFoundWs, 'unexpected-response');
  assert.equal(notFoundRes.statusCode, 404);
  notFoundRes.resume();

  // Authorized WebSocket receives initial snapshot, live update, and stale alert on failure
  const ws = new WebSocket(`ws://127.0.0.1:${port}/stream?token=${apiKey}`);
  const messages = [];
  ws.on('message', data => messages.push(JSON.parse(data.toString())));
  await once(ws, 'message');
  assert.equal(messages[0].type, 'snapshot');
  assert.equal(messages[0].prices.HAS.rawBuy, 6081);

  nowMs += 3000;
  const nextMsg = once(ws, 'message');
  await collector.pollOnce();
  await nextMsg;
  assert.equal(messages[1].prices.HAS.rawBuy, 6082);

  failUpstream = true;
  nowMs += 3000;
  const staleMsg = once(ws, 'message');
  await collector.pollOnce();
  await staleMsg;
  assert.equal(messages[2].stale, true);
  assert.equal(messages[2].upstreamOk, false);
  ws.close();
  await once(ws, 'close');

  // GET /history
  const histRes = await fetch(`${base}/history?symbol=HAS&from=2026-12-16&to=2026-12-16`, { headers: authHeaders });
  assert.equal(histRes.status, 200);
  const histBody = await histRes.json();
  assert.equal(histBody.symbol, 'HAS');
  assert.equal(histBody.count, 2);
  assert.equal(histBody.truncated, false);
  assert.deepEqual(histBody.ticks.map(item => item.rawBuy), [6081, 6082]);

  const lowerHistBody = await (await fetch(`${base}/history?symbol=has`, { headers: authHeaders })).json();
  assert.deepEqual(lowerHistBody.ticks.map(item => item.rawBuy), [6081, 6082]);

  const cappedHistBody = await (await fetch(`${base}/history?symbol=HAS&limit=1`, { headers: authHeaders })).json();
  assert.equal(cappedHistBody.truncated, true);
  assert.deepEqual(cappedHistBody.ticks.map(item => item.rawBuy), [6082]);

  // History query validation
  assert.equal((await fetch(`${base}/history?from=2026-02-30`, { headers: authHeaders })).status, 400);
  assert.equal((await fetch(`${base}/history?from=2026-12-17&to=2026-12-16`, { headers: authHeaders })).status, 400);
  assert.equal((await fetch(`${base}/history?limit=0`, { headers: authHeaders })).status, 400);
});

test('server.js --help prints usage and exits cleanly', async () => {
  const entry = new URL('../server.js', import.meta.url);
  const proc = spawn(process.execPath, [entry.pathname, '--help']);
  let out = '';
  proc.stdout.on('data', chunk => { out += chunk; });
  const [code] = await once(proc, 'close');
  assert.equal(code, 0);
  assert.match(out, /PRICE_MULTIPLIER/);
  assert.match(out, /SYMBOL_MULTIPLIERS/);
});

test('GET /history matches symbols case-insensitively on a table created without COLLATE NOCASE', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = await mkdtemp(join(tmpdir(), 'harem-old-schema-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'history.db');

  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE ticks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      source TEXT NOT NULL,
      buy REAL NOT NULL,
      sell REAL NOT NULL,
      raw_buy REAL NOT NULL,
      raw_sell REAL NOT NULL,
      multiplier REAL NOT NULL,
      raw_json TEXT NOT NULL,
      provider_ts TEXT,
      provider_ts_ms INTEGER,
      provider_ts_raw TEXT,
      ingested_at TEXT NOT NULL,
      ingested_at_ms INTEGER NOT NULL
    );
  `);
  const insert = legacy.prepare(`
    INSERT INTO ticks (symbol, source, buy, sell, raw_buy, raw_sell, multiplier, raw_json, ingested_at, ingested_at_ms)
    VALUES ('HAS', 'anlik', ?, ?, ?, ?, 1, '{}', '2026-12-16T21:39:37.000Z', ?)
  `);
  insert.run(6081, 6121, 6081, 6121, Date.parse('2026-12-16T21:39:37.000Z'));
  insert.run(6082, 6122, 6082, 6122, Date.parse('2026-12-16T21:39:38.000Z'));
  legacy.close();

  const store = createStore(dbPath);
  const collector = createCollector({ source: { name: 'anlik', async fetchSnapshot() { throw new Error('unused'); } }, store });
  const app = createApp({ collector, store });
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await collector.stop();
    await app.close();
    store.close();
  });

  const body = await (await fetch(`http://127.0.0.1:${port}/history?symbol=has`)).json();
  assert.deepEqual(body.ticks.map(item => item.rawBuy), [6081, 6082]);
});
