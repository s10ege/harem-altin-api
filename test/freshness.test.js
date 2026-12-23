import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollector } from '../src/collector.js';
import { createAnlikSource } from '../src/sources/anlik.js';
import { createDovizSource } from '../src/sources/doviz.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// 12:00:05 in Istanbul (UTC+3)
const NOON = Date.parse('2026-12-17T09:00:05.000Z');

function istanbulTime(ms) {
  return new Date(ms + 3 * 60 * MINUTE).toISOString().slice(11, 19);
}

function anlik(clock, feed) {
  return createAnlikSource({
    now: () => clock.nowMs,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ GRAM: { alis: String(feed.buy), satis: '6190', zaman: feed.stamp } }),
    }),
  });
}

function doviz(clock, feed) {
  return createDovizSource({
    now: () => clock.nowMs,
    fetchImpl: async () => ({
      ok: true,
      text: async () => `<tr><td data-socket-key="23-gram-altin" data-socket-attr="ts">${feed.stamp.slice(0, 5)}</td>
<td data-socket-attr="bid">${String(feed.buy).replace('.', ',')}</td><td data-socket-attr="ask">6190,00</td></tr>`,
    }),
  });
}

function collect(clock, sources, logs = []) {
  return createCollector({ sources, now: () => clock.nowMs, log: message => logs.push(message) });
}

for (const [name, createSource] of [['anlik', anlik], ['doviz', doviz]]) {
  test(`a frozen ${name} feed never turns fresh again over several days`, async () => {
    const clock = { nowMs: NOON };
    const collector = collect(clock, [createSource(clock, { stamp: '12:00:00', buy: 6100 })]);
    await collector.pollOnce();
    assert.equal(collector.getSnapshot().prices.GRAM.stale, false);

    let lastAgeMs = 0;
    for (clock.nowMs += 2 * MINUTE; clock.nowMs < NOON + 3 * DAY + 60 * MINUTE; clock.nowMs += MINUTE) {
      await collector.pollOnce();
      const { stale, ageMs } = collector.getSnapshot().prices.GRAM;
      const at = new Date(clock.nowMs).toISOString();
      assert.equal(stale, true, `fresh again at ${at}`);
      assert.ok(ageMs > lastAgeMs, `age went back at ${at}`);
      lastAgeMs = ageMs;
    }
    assert.ok(lastAgeMs > 3 * DAY);
  });

  test(`a changed ${name} Quote with the same time of day is fresh on a later day`, async () => {
    const clock = { nowMs: NOON };
    const feed = { stamp: '12:00:00', buy: 6100 };
    const collector = collect(clock, [createSource(clock, feed)]);
    await collector.pollOnce();

    clock.nowMs += DAY;
    await collector.pollOnce();
    assert.equal(collector.getSnapshot().prices.GRAM.stale, true);

    feed.buy = 6101;
    clock.nowMs += 15_000;
    await collector.pollOnce();
    const { stale, ageMs } = collector.getSnapshot().prices.GRAM;
    assert.equal(stale, false);
    assert.ok(ageMs <= 20_000);
  });

  test(`a changed ${name} Quote is fresh just after midnight in Istanbul`, async () => {
    // 23:59:50, then 00:00:10 with a stamp from either side of midnight
    for (const stamp of ['23:59:58', '00:00:08']) {
      const clock = { nowMs: Date.parse('2026-12-17T20:59:50.000Z') };
      const feed = { stamp: '23:59:45', buy: 6100 };
      const collector = collect(clock, [createSource(clock, feed)]);
      await collector.pollOnce();

      Object.assign(feed, { stamp, buy: 6101 });
      clock.nowMs += 20_000;
      await collector.pollOnce();
      const { stale, ageMs } = collector.getSnapshot().prices.GRAM;
      assert.equal(stale, false, stamp);
      assert.ok(ageMs <= 12_000, stamp);
    }
  });
}

test('a frozen primary never counts as recovered over several days', async () => {
  const clock = { nowMs: NOON };
  const live = { stamp: '12:00:00', buy: 6107 };
  const logs = [];
  const collector = collect(clock, [anlik(clock, { stamp: '12:00:00', buy: 6100 }), doviz(clock, live)], logs);
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().source, 'anlik');

  for (clock.nowMs += 2 * MINUTE; clock.nowMs < NOON + 3 * DAY + 60 * MINUTE; clock.nowMs += MINUTE) {
    live.stamp = istanbulTime(clock.nowMs);
    await collector.pollOnce();
    const view = collector.getSnapshot();
    const at = new Date(clock.nowMs).toISOString();
    assert.equal(view.fallback, true, `recovered at ${at}`);
    assert.equal(view.prices.GRAM.source, 'doviz', at);
    assert.equal(view.prices.GRAM.stale, false, at);
  }
  assert.equal(logs.length, 1);
});

test('an unchanged Quote keeps its age across an outage', async () => {
  const clock = { nowMs: NOON };
  const source = anlik(clock, { stamp: '12:00:00', buy: 6100 });
  const { fetchSnapshot } = source;
  const collector = collect(clock, [source]);
  await collector.pollOnce();

  source.fetchSnapshot = async () => { throw new Error('down'); };
  clock.nowMs += DAY / 2;
  await collector.pollOnce();

  source.fetchSnapshot = fetchSnapshot;
  clock.nowMs += DAY / 2;
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.ageMs, DAY + 5000);
});

test('an unchanged doviz Quote still counts as published at the end of its minute', async () => {
  const clock = { nowMs: NOON };
  const collector = collect(clock, [doviz(clock, { stamp: '12:00:00', buy: 6100 })]);
  await collector.pollOnce();

  clock.nowMs += 85_000; // 12:01:30
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, '2026-12-17T09:00:59.000Z');
});

test('a full date in the feed is used as it is', async () => {
  const clock = { nowMs: NOON };
  const collector = collect(clock, [anlik(clock, { stamp: '16-12-2026 12:00:00', buy: 6100 })]);
  for (let day = 1; day <= 3; day++, clock.nowMs += DAY) {
    await collector.pollOnce();
    assert.equal(collector.getSnapshot().prices.GRAM.ageMs, day * DAY + 5000);
  }
});

test('the first poll after a restart dates a Quote to the latest time its stamp allows, then ages it', async () => {
  const feed = { stamp: '12:00:00', buy: 6100 };
  const clock = { nowMs: NOON + DAY };
  const restarted = collect(clock, [anlik(clock, feed)]);
  await restarted.pollOnce();
  assert.equal(restarted.getSnapshot().prices.GRAM.ageMs, 5000);

  clock.nowMs += DAY;
  await restarted.pollOnce();
  assert.equal(restarted.getSnapshot().prices.GRAM.ageMs, DAY + 5000);
});

test('the retry delay backs off but is never shorter than the poll interval', async t => {
  async function delays(options) {
    const seen = [];
    let next;
    const timer = t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
      seen.push(delay);
      next = callback;
    });
    const collector = createCollector({
      ...options,
      sources: [{ name: 'down', fetchSnapshot: async () => { throw new Error('down'); } }],
    });
    try {
      await collector.start();
      for (let i = 0; i < 5; i++) await next();
      await collector.stop();
    } finally {
      timer.mock.restore();
    }
    return seen;
  }

  assert.deepEqual(await delays({}), [3000, 6000, 12000, 24000, 30000, 30000]);
  assert.deepEqual(await delays({ pollIntervalMs: 60_000 }), Array(6).fill(60_000));
});
