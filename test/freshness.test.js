import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollector } from '../src/collector.js';
import { createAnlikSource } from '../src/sources/anlik.js';
import { createDovizSource } from '../src/sources/doviz.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOON = Date.parse('2026-12-17T09:00:05Z');

function doviz(clock, feed) {
  return createDovizSource({ now: () => clock.nowMs, fetchImpl: async () => ({ ok: true,
    text: async () => `<span>Son güncelleme: ${feed.date}, ${feed.stamp} · Kaynak: Harem</span>
<tr><td data-socket-key="23-gram-altin" data-socket-attr="ts">${feed.stamp}</td>
<td data-socket-attr="bid">${feed.buy},00</td><td data-socket-attr="ask">6190,00</td></tr>`,
  }) });
}

test('a frozen Doviz page keeps its actual date over several days and a restart', async () => {
  const clock = { nowMs: NOON };
  const source = doviz(clock, { date: '17 Aralık 2026', stamp: '12:00', buy: 6100 });
  const collector = createCollector({ sources: [source], now: () => clock.nowMs });
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.stale, false);
  for (clock.nowMs += 6 * MINUTE; clock.nowMs < NOON + 3 * DAY; clock.nowMs += MINUTE) {
    await collector.pollOnce();
    assert.equal(collector.getSnapshot().prices.GRAM.stale, true);
    assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, '2026-12-17T09:00:59.000Z');
  }
  const restarted = createCollector({ sources: [source], now: () => clock.nowMs });
  await restarted.pollOnce();
  assert.equal(restarted.getSnapshot().prices.GRAM.providerTimestamp, '2026-12-17T09:00:59.000Z');
  assert.equal(restarted.getSnapshot().prices.GRAM.stale, true);
});

test('a new explicit page day advances even when prices and row clock are unchanged', async () => {
  const clock = { nowMs: NOON };
  const feed = { date: '17 Aralık 2026', stamp: '12:00', buy: 6100 };
  const collector = createCollector({ sources: [doviz(clock, feed)], now: () => clock.nowMs });
  await collector.pollOnce();
  clock.nowMs += DAY;
  feed.date = '18 Aralık 2026';
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.stale, false);
  assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, '2026-12-18T09:00:05.000Z');
});

test('an unchanged Doviz Quote counts as published by the end of its minute', async () => {
  const clock = { nowMs: NOON };
  const collector = createCollector({ sources: [doviz(clock,
    { date: '17 Aralık 2026', stamp: '12:00', buy: 6100 })], now: () => clock.nowMs });
  await collector.pollOnce();
  clock.nowMs += 85_000;
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, '2026-12-17T09:00:59.000Z');
});

test('Anlik time-only stamps keep their first resolved date across an outage', async () => {
  const clock = { nowMs: NOON };
  const primary = doviz(clock, { date: '17 Aralık 2026', stamp: '12:00', buy: 6100 });
  let fail = false;
  const backup = createAnlikSource({ now: () => clock.nowMs, fetchImpl: async () => {
    if (fail) throw new Error('down');
    return { ok: true, json: async () => ({ GRAM: { alis: '6100', satis: '6190', zaman: '12:00:00' } }) };
  } });
  const collector = createCollector({ sources: [primary, backup], now: () => clock.nowMs });
  await collector.pollOnce();
  await new Promise(resolve => setImmediate(resolve));
  primary.fetchSnapshot = async () => { throw new Error('down'); };
  clock.nowMs += MINUTE;
  await collector.pollOnce();
  await new Promise(resolve => setImmediate(resolve));
  fail = true;
  clock.nowMs += DAY / 2;
  await collector.pollOnce();
  fail = false;
  clock.nowMs += DAY / 2;
  await collector.pollOnce();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(collector.getSnapshot().fallback, false);
  assert.equal(collector.getSnapshot().prices.GRAM.source, 'doviz');
  assert.equal(collector.getSnapshot().prices.GRAM.stale, true);

  // A new Doviz day with unchanged prices must not revalidate Anlik's frozen clock.
  const nextDay = doviz(clock, { date: '18 Aralık 2026', stamp: '12:00', buy: 6100 });
  primary.fetchSnapshot = nextDay.fetchSnapshot;
  clock.nowMs += 15_000;
  await collector.pollOnce();
  await new Promise(resolve => setImmediate(resolve));
  primary.fetchSnapshot = async () => { throw new Error('down'); };
  clock.nowMs += 15_000;
  await collector.pollOnce();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(collector.getSnapshot().fallback, false);
});

test('the retry delay backs off but is never shorter than the poll interval', async t => {
  async function delays(options) {
    const seen = [];
    let next;
    const timer = t.mock.method(globalThis, 'setTimeout', (callback, delay) => { seen.push(delay); next = callback; });
    const collector = createCollector({ ...options,
      sources: [{ name: 'down', fetchSnapshot: async () => { throw new Error('down'); } }],
    });
    try {
      await collector.start();
      for (let i = 0; i < 5; i++) await next();
      await collector.stop();
    } finally { timer.mock.restore(); }
    return seen;
  }
  assert.deepEqual(await delays({}), [3000, 6000, 12000, 24000, 30000, 30000]);
  assert.deepEqual(await delays({ pollIntervalMs: 60_000 }), Array(6).fill(60_000));
});
