import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { loadConfig, parseSymbolMultipliersEnv } from '../src/config.js';
import { createCollector } from '../src/collector.js';
import { createApp } from '../src/app.js';

function makeSnapshot({ fetchedAtMs, gramBuy = 6083.24, gramSell = 6120.49, gramTsMs = fetchedAtMs - 3000, sekTsMs = fetchedAtMs - 300_000 }) {
  return {
    source: 'doviz',
    upstreamSource: 'Harem',
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    fetchedAtMs,
    items: [
      {
        symbol: 'GRAM',
        buy: gramBuy,
        sell: gramSell,
        percent: -0.31,
        raw: { alis: String(gramBuy), satis: String(gramSell), zaman: '00:39:34', percent: '-0.31' },
        providerTimestamp: new Date(gramTsMs).toISOString(),
        providerTimestampMs: gramTsMs,
        providerTimestampRaw: '00:39:34',
      },
      {
        symbol: 'CEYREK',
        buy: 9857,
        sell: 10008,
        percent: -0.77,
        raw: { alis: '9857', satis: '10008', zaman: '00:39:34', percent: '-0.77' },
        providerTimestamp: new Date(gramTsMs).toISOString(),
        providerTimestampMs: gramTsMs,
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
    sources: [source],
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
  assert.equal(view.prices.GRAM.stale, false);
  assert.equal(view.prices.SEKTRY.stale, true);
  assert.equal(view.prices.GRAM.multiplier, 1.005);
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
  assert.equal(degraded.prices.GRAM.rawBuy, 6083.24);
  assert.equal(degraded.fetchAgeMs, 5000);

  // Even without another poll, advancing time past staleAfterMs marks every quote stale dynamically
  nowMs += 90_000;
  const aged = collector.getSnapshot();
  assert.equal(aged.prices.GRAM.stale, true);
  assert.equal(aged.staleCount, 4);

  // Recovery clears error and restores fresh status
  shouldFail = false;
  await collector.pollOnce();
  const recovered = collector.getSnapshot();
  assert.equal(recovered.upstreamOk, true);
  assert.equal(recovered.lastError, null);
  assert.equal(recovered.stale, false);
  assert.equal(recovered.prices.GRAM.stale, false);
});

test('REST endpoints, optional API key, and WebSocket /stream work end-to-end', async t => {
  let nowMs = Date.parse('2026-12-16T21:39:37.000Z');
  let priceStep = 0;
  let failUpstream = false;

  const source = {
    name: 'doviz',
    async fetchSnapshot() {
      if (failUpstream) throw new Error('network down');
      priceStep++;
      return makeSnapshot({
        fetchedAtMs: nowMs,
        gramBuy: 6080 + priceStep,
        gramSell: 6120 + priceStep,
      });
    },
  };

  const collector = createCollector({
    sources: [source],
    multiplier: 1.005,
    symbolMultipliers: { CEYREK: 1.01 },
    staleAfterMs: 60_000,
    now: () => nowMs,
  });

  const apiKey = 'captain-local-secret';
  const app = createApp({ collector, apiKey });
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
  assert.equal(pricesBody.count, 4);
  assert.equal(pricesBody.stale, false);
  assert.equal(pricesBody.prices.GRAM.rawBuy, 6081);
  assert.equal(pricesBody.prices.GRAM.buy, 6111.405);
  assert.equal(pricesBody.prices.CEYREK.multiplier, 1.01);

  // GET /prices/:symbol (exact + case-insensitive + 404 + 400 + 405)
  const singleRes = await fetch(`${base}/prices/gram`, { headers: authHeaders });
  assert.equal(singleRes.status, 200);
  const singleBody = await singleRes.json();
  assert.equal(singleBody.price.symbol, 'GRAM');
  assert.equal(singleBody.price.source, 'doviz');
  assert.equal(singleBody.fallback, false);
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
  assert.equal(messages[0].prices.GRAM.rawBuy, 6081);

  nowMs += 3000;
  const nextMsg = once(ws, 'message');
  await collector.pollOnce();
  await nextMsg;
  assert.equal(messages[1].prices.GRAM.rawBuy, 6082);

  failUpstream = true;
  nowMs += 3000;
  const staleMsg = once(ws, 'message');
  await collector.pollOnce();
  await staleMsg;
  assert.equal(messages[2].stale, true);
  assert.equal(messages[2].upstreamOk, false);
  ws.close();
  await once(ws, 'close');

  // History is no longer served
  assert.equal((await fetch(`${base}/history`, { headers: authHeaders })).status, 404);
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
