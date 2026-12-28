import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollector } from '../src/collector.js';

const START = Date.parse('2026-12-28T12:00:00Z');
const MINUTE = 60_000;
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(options = {}) {
  const clock = { nowMs: START };
  function source(name) {
    return {
      name, calls: 0, fail: false, ageMs: 1000,
      prices: { GRAM: [5990.30, 6069.26], CEYREK: [9800, 9900] },
      async fetchSnapshot() {
        this.calls++;
        if (this.fail) throw new Error(`${name} down`);
        const ts = clock.nowMs - this.ageMs;
        return {
          source: name, upstreamSource: 'Harem', fetchedAtMs: clock.nowMs,
          fetchedAt: new Date(clock.nowMs).toISOString(),
          items: Object.entries(this.prices).map(([symbol, [buy, sell]]) => ({
            symbol, buy, sell, percent: null, raw: { alis: String(buy), satis: String(sell) },
            providerTimestampMs: ts, providerTimestamp: new Date(ts).toISOString(), providerTimestampRaw: null,
          })),
        };
      },
    };
  }
  const primary = source('doviz');
  const backup = source('anlik');
  const errors = [];
  const collector = createCollector({ sources: [primary, backup], now: () => clock.nowMs,
    onError: error => errors.push(error.message), ...options });
  async function poll() {
    const result = await collector.pollOnce();
    await settle();
    return result;
  }
  return { clock, primary, backup, errors, collector, poll };
}

test('Doviz stays primary while Anlik is sampled regularly for comparison', async () => {
  const { primary, backup, collector, poll } = setup();
  await poll();
  await poll();
  const view = collector.getSnapshot();
  assert.equal(primary.calls, 2);
  assert.equal(backup.calls, 2);
  assert.equal(view.source, 'doviz');
  assert.equal(view.fallback, false);
  assert.equal(view.prices.GRAM.source, 'doviz');
  assert.equal(view.prices.HAS.calculated, true);
  assert.equal(view.staleAfterMs, 300_000);
});

test('a cold start with Doviz down serves nothing from Anlik', async () => {
  const { primary, collector, poll } = setup();
  primary.fail = true;
  await poll();
  assert.equal(collector.getSnapshot(), null);
  assert.equal(collector.getHealth().fallback, false);
});

test('per-symbol proof checks both prices and excludes unsupported Instruments and upstream HAS', async () => {
  const { clock, primary, backup, collector, poll } = setup();
  backup.prices = { GRAM: [6100, 6190], CEYREK: [9800, 9900],
    HAS: [1, 2], ATA5: [1, 2], ATA5_ESKI: [1, 2], UNKNOWN: [1, 2] };
  await poll();
  primary.fail = true;
  clock.nowMs += MINUTE;
  await poll();
  const view = collector.getSnapshot();
  assert.equal(view.fallback, true);
  assert.equal(view.source, 'anlik');
  assert.equal(view.prices.GRAM.source, 'doviz');
  assert.equal(view.prices.HAS.source, 'doviz');
  assert.equal(view.prices.CEYREK.source, 'anlik');
  for (const symbol of ['ATA5', 'ATA5_ESKI', 'UNKNOWN']) assert.equal(view.prices[symbol], undefined);
});

for (const side of [0, 1]) {
  test(`Anlik must agree on ${side === 0 ? 'buy' : 'sell'}, including after proof was established`, async () => {
    const { clock, primary, backup, collector, poll } = setup();
    await poll();
    primary.fail = true;
    clock.nowMs += MINUTE;
    backup.prices.GRAM[side] *= 1.006;
    await poll();
    assert.equal(collector.getSnapshot().prices.GRAM.source, 'doviz');
  });
}

test('the 0.5 percent bound includes equality and rejects a larger difference', async () => {
  const { clock, primary, backup, collector, poll } = setup();
  primary.prices.GRAM = [6000, 6100];
  backup.prices.GRAM = [6030, 6069.5];
  await poll();
  primary.fail = true;
  clock.nowMs += MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.source, 'anlik');
  backup.prices.GRAM[0] = 6030.01;
  clock.nowMs += MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.source, 'doviz');
});

test('proof expires without Doviz after 30 minutes, including between polls', async () => {
  const { clock, primary, collector, poll } = setup();
  await poll();
  const original = collector.getSnapshot().prices.GRAM;
  primary.fail = true;
  clock.nowMs += MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.source, 'anlik');
  clock.nowMs = START + 30 * MINUTE;
  assert.equal(collector.getSnapshot().fallback, true);
  clock.nowMs++;
  const expired = collector.getSnapshot();
  assert.equal(expired.fallback, false);
  assert.equal(expired.prices.GRAM.source, 'doviz');
  assert.equal(expired.prices.GRAM.providerTimestamp, original.providerTimestamp);
  assert.equal(expired.prices.GRAM.stale, true);
  assert.equal(expired.prices.HAS.providerTimestamp, original.providerTimestamp);
  await poll();
  assert.equal(collector.getSnapshot().fallback, false);
});

test('cached Doviz responses do not renew comparison proof', async () => {
  const { clock, primary, collector, poll } = setup();
  primary.minIntervalMs = 60 * MINUTE;
  await poll();
  clock.nowMs += 6 * MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().fallback, true);
  clock.nowMs = START + 30 * MINUTE + 1;
  await poll();
  assert.equal(primary.calls, 1);
  assert.equal(collector.getSnapshot().fallback, false);
});

test('newer Quotes survive older Doviz responses and recovery waits until Doviz catches up', async () => {
  const { clock, primary, collector, poll } = setup();
  await poll();
  const initial = collector.getSnapshot().prices.GRAM.providerTimestamp;
  clock.nowMs += MINUTE;
  primary.ageMs = 10 * MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, initial);
  primary.fail = true;
  await poll();
  const fallbackTime = collector.getSnapshot().prices.GRAM.providerTimestamp;
  assert.equal(collector.getSnapshot().fallback, true);
  primary.fail = false;
  primary.ageMs = 2 * MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.providerTimestamp, fallbackTime);
  assert.equal(collector.getSnapshot().fallback, true);
  clock.nowMs += MINUTE;
  primary.ageMs = 1000;
  await poll();
  assert.equal(collector.getSnapshot().fallback, false);
});

test('an omitted Instrument can use its earlier proof while another Doviz Instrument is fresh', async () => {
  const { clock, primary, backup, collector, poll } = setup();
  await poll();
  delete primary.prices.CEYREK;
  clock.nowMs += MINUTE;
  await poll();
  assert.equal(collector.getSnapshot().prices.GRAM.source, 'doviz');
  // Its earlier counterpart and proof remain valid for at most 30 minutes.
  assert.equal(collector.getSnapshot().prices.CEYREK.source, 'anlik');
  backup.prices.CEYREK = [1, 2];
  await poll();
  assert.equal(collector.getSnapshot().fallback, false);
});

test('a slow or failing Anlik cannot block Doviz, overlap requests, or prevent shutdown', async () => {
  const { clock, primary, backup, collector, poll } = setup();
  let release;
  backup.fetchSnapshot = () => { backup.calls++; return new Promise(resolve => { release = resolve; }); };
  await poll();
  clock.nowMs += MINUTE;
  await poll();
  assert.equal(primary.calls, 2);
  assert.equal(backup.calls, 1);
  assert.equal(collector.getSnapshot().source, 'doviz');
  await collector.stop();
  release({ items: [] });
  await settle();
  assert.equal(collector.getSnapshot().source, 'doviz');
});

test('Anlik errors are deduplicated and source polling respects minimum intervals', async () => {
  const { clock, primary, backup, collector, poll, errors } = setup();
  primary.minIntervalMs = 15_000;
  backup.fail = true;
  for (let i = 0; i < 6; i++, clock.nowMs += 3000) await poll();
  assert.equal(primary.calls, 2);
  assert.equal(backup.calls, 6);
  assert.deepEqual(errors, ['anlik down']);
  assert.equal(collector.getSnapshot().upstreamOk, true);
});

test('fallback HAS is derived from the accepted Anlik GRAM and inherits its time', async () => {
  const { clock, primary, backup, collector, poll } = setup();
  await poll();
  backup.prices.GRAM = [6000, 6070];
  primary.fail = true;
  clock.nowMs += MINUTE;
  await poll();
  const { GRAM, HAS } = collector.getSnapshot().prices;
  assert.equal(GRAM.source, 'anlik');
  assert.equal(HAS.source, 'anlik');
  assert.equal(HAS.providerTimestamp, GRAM.providerTimestamp);
  assert.equal(HAS.buy, 6030.15);
  assert.equal(HAS.sell, 6045.82);
  assert.equal(HAS.calculated, true);
});

test('a partial Fallback reports its reason and the latest fetch of the served Sources', async () => {
  const logs = [];
  const { clock, primary, backup, collector, poll } = setup({ log: message => logs.push(message) });
  await poll();
  delete primary.prices.CEYREK;
  clock.nowMs += MINUTE;
  await poll();
  assert.match(collector.getHealth().primaryError, /CEYREK/);
  assert.doesNotMatch(collector.getHealth().primaryError, /GRAM/);
  assert.match(logs[0], /CEYREK/);

  async function sevenMinutes() {
    for (let i = 0; i < 7; i++) {
      clock.nowMs += MINUTE;
      backup.ageMs += MINUTE;
      await poll();
    }
    const view = collector.getSnapshot();
    assert.equal(view.prices.CEYREK.source, 'anlik');
    assert.equal(view.fetchAgeMs, 0);
    assert.equal(view.fetchedAt, new Date(clock.nowMs).toISOString());
    return view;
  }
  assert.equal((await sevenMinutes()).stale, false);
  backup.fail = true;
  assert.equal((await sevenMinutes()).stale, false);
  backup.fail = false;
  primary.fail = true;
  await sevenMinutes();
});
