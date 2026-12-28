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
<tr><td data-socket-key="23-gram-altin" data-socket-attr="ts">${feed.row ?? feed.stamp}</td>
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

for (const [frozen, moving] of [['GREMSE_ESKI', 'GRAM'], ['GRAM', 'GREMSE_ESKI']]) {
  test(`a ${frozen} row frozen since Friday keeps its date while ${moving} moves the page date to Monday`, async () => {
    const keys = { GRAM: '23-gram-altin', GREMSE_ESKI: '23-eski-gremse-altin' };
    const clock = {};
    let page;
    let buy = 6100;
    let down = false;
    const row = (symbol, stamp, bid) => `<tr><td data-socket-key="${keys[symbol]}" data-socket-attr="ts">${stamp}</td>
<td data-socket-attr="bid">${bid},00</td><td data-socket-attr="ask">6190,00</td></tr>`;
    const primary = createDovizSource({ now: () => clock.nowMs, fetchImpl: async () => {
      if (down) throw new Error('down');
      return { ok: true, text: async () => page };
    } });
    const backup = createAnlikSource({ now: () => clock.nowMs, fetchImpl: async () => {
      const zaman = new Date(clock.nowMs + 3 * 60 * MINUTE).toISOString().slice(11, 19);
      const quote = { alis: '6100', satis: '6190', zaman };
      return { ok: true, json: async () => ({ GRAM: quote, GREMSE_ESKI: quote }) };
    } });
    const collector = createCollector({ sources: [primary, backup], now: () => clock.nowMs });
    async function poll(day, time) {
      clock.nowMs = Date.parse(`2026-12-${day}T${time}:30+03:00`);
      page = `<span>Son güncelleme: ${day} Aralık 2026, ${time} · Kaynak: Harem</span>
${row(frozen, '17:25', 6100)}${row(moving, time, buy++)}`;
      await collector.pollOnce();
      await new Promise(resolve => setImmediate(resolve));
      return collector.getSnapshot().prices;
    }

    assert.equal((await poll(25, '17:25'))[frozen].stale, false);
    for (const [day, time] of [[26, '17:26'], [27, '17:26'], [28, '10:00'], [28, '17:26']]) {
      const prices = await poll(day, time);
      assert.equal(prices[moving].stale, false);
      for (const symbol of frozen === 'GRAM' ? ['GRAM', 'HAS'] : [frozen]) {
        assert.equal(prices[symbol].source, 'doviz');
        assert.equal(prices[symbol].providerTimestamp.slice(0, 16), '2026-12-25T14:25');
        assert.equal(prices[symbol].stale, true);
      }
    }

    down = true;
    const prices = await poll(28, '17:27');
    assert.equal(prices[moving].source, 'anlik');
    assert.equal(prices[frozen].source, 'doviz');
  });
}

for (const [name, before, ahead, caughtUp] of [
  ['at midday', ['17', '12:00'], ['17', '12:01', '17', '12:02'], ['17', '12:02']],
  ['across midnight', ['17', '23:58'], ['17', '23:59', '18', '00:01'], ['18', '00:01']],
]) {
  test(`a row ahead of its page header ${name} is served once the header catches up`, async () => {
    const at = (day, time, seconds) => Date.parse(`2026-12-${day}T${time}:${seconds}+03:00`);
    const minute = ms => new Date(ms).toISOString().slice(0, 16);
    const [headerDay, headerTime, rowDay, rowTime] = ahead;
    const clock = { nowMs: at(...before, '30') };
    const feed = { date: `${before[0]} Aralık 2026`, stamp: before[1], buy: 6100 };
    const collector = createCollector({ sources: [doviz(clock, feed)], now: () => clock.nowMs });
    async function poll() {
      await collector.pollOnce();
      return collector.getSnapshot().prices;
    }
    await poll();

    clock.nowMs = at(rowDay, rowTime, '10');
    Object.assign(feed, { date: `${headerDay} Aralık 2026`, stamp: headerTime, row: rowTime, buy: 6110 });
    const waiting = await poll();
    assert.equal(waiting.GRAM.buy, 6100);
    assert.equal(minute(waiting.GRAM.providerTimestamp), minute(at(...before, '00')));

    clock.nowMs = at(rowDay, rowTime, '40');
    Object.assign(feed, { date: `${caughtUp[0]} Aralık 2026`, stamp: caughtUp[1] });
    const current = await poll();
    assert.equal(current.GRAM.buy, 6110);
    assert.equal(current.GRAM.stale, false);
    assert.equal(minute(current.GRAM.providerTimestamp), minute(at(rowDay, rowTime, '00')));
    assert.equal(current.HAS.providerTimestamp, current.GRAM.providerTimestamp);

    clock.nowMs += DAY;
    feed.date = `${Number(caughtUp[0]) + 1} Aralık 2026`;
    const frozen = await poll();
    assert.equal(frozen.GRAM.providerTimestamp, current.GRAM.providerTimestamp);
    assert.equal(frozen.GRAM.stale, true);
  });
}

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
  const nextDay = doviz(clock, { date: '18 Aralık 2026', stamp: '12:01', buy: 6100 });
  primary.fetchSnapshot = nextDay.fetchSnapshot;
  clock.nowMs += 15_000;
  await collector.pollOnce();
  assert.equal(collector.getSnapshot().prices.GRAM.stale, false);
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
