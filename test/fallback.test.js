import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollector } from '../src/collector.js';

const START = Date.parse('2026-12-17T12:00:00.000Z');

function snapshot(source, nowMs, quotes, { ageMs = 1000 } = {}) {
  const tsMs = nowMs - ageMs;
  return {
    source,
    upstreamSource: source === 'anlik' ? 'HA' : 'Harem',
    fetchedAt: new Date(nowMs).toISOString(),
    fetchedAtMs: nowMs,
    items: Object.entries(quotes).map(([symbol, [buy, sell]]) => ({
      symbol,
      buy,
      sell,
      percent: null,
      raw: { alis: String(buy), satis: String(sell) },
      providerTimestamp: new Date(tsMs).toISOString(),
      providerTimestampMs: tsMs,
      providerTimestampRaw: null,
    })),
  };
}

function setup() {
  const clock = { nowMs: START };
  const primary = {
    name: 'anlik',
    mode: 'ok',
    calls: 0,
    async fetchSnapshot() {
      this.calls++;
      if (this.mode === 'fail') throw new Error('Anlik upstream request failed (HTTP 503)');
      return snapshot('anlik', clock.nowMs, { HAS: [6000, 6050], GRAM: [6100, 6190] }, { ageMs: this.mode === 'quiet' ? 600_000 : 1000 });
    },
  };
  const backup = {
    name: 'doviz',
    mode: 'ok',
    calls: 0,
    async fetchSnapshot() {
      this.calls++;
      if (this.mode === 'fail') throw new Error('Doviz upstream request failed (HTTP 500)');
      return snapshot('doviz', clock.nowMs, { GRAM: [6107, 6195] });
    },
  };
  const logs = [];
  const errors = [];
  const collector = createCollector({
    sources: [primary, backup],
    staleAfterMs: 60_000,
    now: () => clock.nowMs,
    onError: error => errors.push(error.message),
    log: message => logs.push(message),
  });
  return { clock, primary, backup, collector, logs, errors };
}

test('healthy primary is the only Source polled and tags every Quote with it', async () => {
  const { primary, backup, collector } = setup();
  await collector.pollOnce();

  const view = collector.getSnapshot();
  assert.equal(primary.calls, 1);
  assert.equal(backup.calls, 0);
  assert.equal(view.source, 'anlik');
  assert.equal(view.fallback, false);
  assert.equal(view.primaryError, null);
  assert.equal(view.prices.HAS.source, 'anlik');
  assert.equal(view.prices.GRAM.source, 'anlik');
});

test('Fallback serves backup Quotes while the primary fails, then returns to the primary', async () => {
  const { clock, primary, backup, collector, logs, errors } = setup();
  await collector.pollOnce();

  primary.mode = 'fail';
  clock.nowMs += 3000;
  await collector.pollOnce();

  let view = collector.getSnapshot();
  assert.equal(view.source, 'doviz');
  assert.equal(view.fallback, true);
  assert.equal(view.primaryError, 'Anlik upstream request failed (HTTP 503)');
  assert.equal(view.upstreamOk, true);
  assert.equal(view.stale, false);
  // Quote switches Source with its price jumping as published: no smoothing
  assert.equal(view.prices.GRAM.source, 'doviz');
  assert.equal(view.prices.GRAM.buy, 6107);
  // A Quote the backup does not cover keeps its last primary value and ages to Stale
  assert.equal(view.prices.HAS.source, 'anlik');
  assert.equal(view.prices.HAS.buy, 6000);
  assert.equal(view.prices.HAS.stale, false);
  clock.nowMs += 120_000;
  assert.equal(collector.getSnapshot().prices.HAS.stale, true);
  assert.deepEqual(errors, ['Anlik upstream request failed (HTTP 503)']);
  assert.match(logs.at(-1), /Fallback: serving Quotes from doviz/);
  assert.equal(collector.getHealth().fallback, true);

  // Same failure on later ticks is not reported again
  await collector.pollOnce();
  assert.equal(errors.length, 1);

  primary.mode = 'ok';
  await collector.pollOnce();
  view = collector.getSnapshot();
  assert.equal(view.source, 'anlik');
  assert.equal(view.fallback, false);
  assert.equal(view.primaryError, null);
  assert.equal(view.prices.GRAM.source, 'anlik');
  assert.equal(view.prices.GRAM.buy, 6100);
  assert.match(logs.at(-1), /Recovered: serving Quotes from anlik/);
  assert.equal(backup.calls >= 1, true);
});

test('Fallback also starts when the primary answers but is quiet', async () => {
  const { primary, collector } = setup();
  primary.mode = 'quiet';
  await collector.pollOnce();

  const view = collector.getSnapshot();
  assert.equal(view.source, 'doviz');
  assert.equal(view.fallback, true);
  assert.equal(view.primaryError, 'Quotes are Stale');
  assert.equal(view.prices.GRAM.source, 'doviz');
  assert.equal(view.prices.HAS.source, 'anlik');
  assert.equal(view.prices.HAS.buy, 6000);
  assert.equal(view.prices.HAS.stale, true);
});

test('a backup Quote never replaces a fresher Quote', async () => {
  const { clock, primary, backup, collector } = setup();
  await collector.pollOnce();

  primary.mode = 'fail';
  clock.nowMs += 3000;
  backup.fetchSnapshot = async () => {
    const fresh = snapshot('doviz', clock.nowMs, { CEYREK: [10000, 10200] });
    const old = snapshot('doviz', clock.nowMs, { GRAM: [6000, 6090] }, { ageMs: 20 * 60_000 });
    return { ...fresh, items: [...fresh.items, ...old.items] };
  };
  await collector.pollOnce();

  const view = collector.getSnapshot();
  assert.equal(view.fallback, true);
  assert.equal(view.prices.CEYREK.source, 'doviz');
  assert.equal(view.prices.GRAM.source, 'anlik');
  assert.equal(view.prices.GRAM.buy, 6100);
  assert.equal(view.prices.GRAM.stale, false);
});

test('with every Source down the last Quotes are kept and flagged Stale', async () => {
  const { clock, primary, backup, collector } = setup();
  await collector.pollOnce();

  primary.mode = 'fail';
  backup.mode = 'fail';
  clock.nowMs += 5000;
  assert.equal(await collector.pollOnce(), null);

  const view = collector.getSnapshot();
  assert.equal(view.upstreamOk, false);
  assert.equal(view.stale, true);
  assert.equal(view.lastError, 'Anlik upstream request failed (HTTP 503)');
  assert.equal(view.prices.HAS.buy, 6000);
});

test('a Source with minIntervalMs is polled no more often than that', async () => {
  const { clock, primary, backup, collector } = setup();
  backup.minIntervalMs = 15_000;
  primary.mode = 'fail';

  for (let i = 0; i < 6; i++) {
    await collector.pollOnce();
    clock.nowMs += 3000;
  }
  assert.equal(primary.calls, 6);
  assert.equal(backup.calls, 2);
  assert.equal(collector.getSnapshot().source, 'doviz');
});
