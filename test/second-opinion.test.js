import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCanliReader, parseCanliPage, CANLI_URL, SECOND_OPINION_INTERVAL_MS } from '../src/sources/canli.js';
import { createSecondOpinion } from '../src/second-opinion.js';
import { createDovizSource, parseDovizPages } from '../src/sources/doviz.js';
import { createCollector } from '../src/collector.js';
import { createAlert } from '../src/alert.js';
import { createApp } from '../src/app.js';

const canliPage = await readFile(new URL('./fixtures/canli.html', import.meta.url), 'utf8');
const dovizPage = await readFile(new URL('./fixtures/doviz-gold.html', import.meta.url), 'utf8');
const MIN = 60_000;
const START = Date.parse('2026-12-28T14:28:00Z');
const secondPage = (buy, sell) => canliPage.replace('5951.58', buy).replace('6061.58', sell);
const primaryPage = (buy, sell) => dovizPage.replace('5.978,97', buy).replace('6.060,46', sell);

function setup({ at = START, staleAfterMs = 86400000, multiplier = 1 } = {}) {
  const state = { at, buy: '100', sell: '200', primaryBuy: '100,00', primarySell: '200,00', fail: false, primaryFail: false };
  const logs = [];
  const writes = [];
  let pageRequests = 0;
  const reader = createCanliReader({
    now: () => state.at,
    fetchImpl: async (url, init) => {
      pageRequests++;
      assert.equal(url, CANLI_URL);
      assert.equal(init.redirect, 'error');
      if (state.fail) throw new Error('unreadable page');
      return { ok: true, text: async () => secondPage(state.buy, state.sell) };
    },
  });
  const secondOpinion = createSecondOpinion({ reader, getDovizQuote: () => collector.getDovizGram(), now: () => state.at, log: m => logs.push(m) });
  const source = createDovizSource({
    now: () => state.at,
    fetchImpl: async url => {
      if (state.primaryFail) throw new Error('doviz.com unreachable');
      return { ok: true, text: async () => url.includes('altin.doviz.com') ? primaryPage(state.primaryBuy, state.primarySell) : '' };
    },
  });
  const collector = createCollector({ sources: [source], secondOpinion, staleAfterMs, multiplier, now: () => state.at });
  const alert = createAlert({
    collector, token: 'test', repo: 'example/repo', now: () => state.at,
    fetchImpl: async (_url, init) => {
      if (init.method !== 'GET') writes.push({ method: init.method, body: JSON.parse(init.body) });
      return { ok: true, json: async () => init.method === 'GET' ? [] : { number: 41 } };
    },
  });
  async function sample(minutes = 0) {
    state.at += minutes * MIN;
    await collector.pollOnce();
    await secondOpinion.pollOnce();
    await alert.tick();
  }
  return { state, logs, writes, collector, alert, secondOpinion, sample, pageRequests: () => pageRequests };
}

test('saved front page selects the timed GRAM quote and rejects changed, duplicate or invalid fields', () => {
  const quote = parseCanliPage(canliPage, START);
  assert.equal(quote.buy, '5951.58');
  assert.equal(quote.sell, '6061.58');
  assert.equal(quote.providerTimestampRaw, '22:27:22');
  for (const page of [
    canliPage.replace('KC_GRAM_ALIS', 'OTHER_ALIS'),
    canliPage.replace('5951.58', '0'),
    canliPage.replace('6061.58', '6.061,58'),
    canliPage.replace('22:27:22', '25:27:22'),
    canliPage + '<div id="KC_GRAM_ALIS">100</div>',
  ]) assert.throws(() => parseCanliPage(page), /Invalid second opinion page/);
});

test('agreement and exactly 0.5 percent in either direction do not alert, before multipliers', async () => {
  // Doviz is the denominator: 0.50 / 100 and 1 / 200 are exactly 0.5%.
  for (const [buy, sell] of [['100', '200'], ['100.50', '201'], ['99.50', '199']]) {
    const s = setup({ multiplier: 3 });
    s.state.buy = buy;
    s.state.sell = sell;
    await s.sample();
    await s.sample(5);
    await s.sample(5);
    await s.sample(1);
    assert.equal(s.collector.getHealth().secondOpinion.deviating, false);
    assert.deepEqual(s.writes, []);
    assert.equal(s.collector.getSnapshot().prices.GRAM.buy, 300);
  }
});

test('either side above 0.5 percent needs more than ten minutes and closes on agreement', async () => {
  for (const [buy, sell] of [['100.500000000000001', '200'], ['100', '198.999999999999999']]) {
    const s = setup();
    s.state.buy = buy;
    s.state.sell = sell;
    await s.sample();
    await s.sample(5);
    await s.sample(5);
    assert.deepEqual(s.writes, [], 'exactly ten minutes is not enough');
    s.state.at++;
    await s.alert.tick();
    assert.equal(s.writes.length, 1);
    const body = s.writes[0].body.body;
    assert.match(body, /doviz.com: buy 100.00, sell 200.00/);
    assert.match(body, /canlialtinfiyatlari.com: buy /);
    assert.match(body, /2026-12-28T14:38:00.000Z/);
    assert.match(body, /2026-12-28T14:27:59.000Z/);
    assert.match(body, /22:27:22/);
    s.state.buy = '100';
    s.state.sell = '200';
    await s.sample(1);
    assert.equal(s.writes.at(-1).body.state, 'closed');
  }
});

test('recovery before ten minutes resets deviation, and missing comparisons cannot open an issue', async () => {
  const s = setup();
  s.state.buy = '102';
  await s.sample();
  await s.sample(5);
  s.state.buy = '100';
  await s.sample(4);
  s.state.buy = '102';
  await s.sample(1);
  await s.sample(5);
  s.state.fail = true;
  await s.sample(5);
  await s.sample(5);
  assert.deepEqual(s.writes, []);
  assert.equal(s.logs.length, 1);
  assert.equal(s.collector.getHealth().secondOpinion.deviating, null);
});

test('an unreadable page does not count as agreement for an already open deviation issue', async () => {
  const s = setup();
  s.state.buy = '102';
  await s.sample();
  await s.sample(5);
  await s.sample(5);
  await s.sample(1);
  s.state.fail = true;
  await s.sample(5);
  assert.equal(s.writes.length, 1);
  s.state.fail = false;
  s.state.buy = '100';
  await s.sample(5);
  assert.equal(s.writes.at(-1).body.state, 'closed');
});

test('only Doviz readings within five minutes of the second page are compared', async () => {
  const s = setup();
  s.state.buy = '102';
  await s.collector.pollOnce();
  s.state.at += 5 * MIN + 1;
  await s.secondOpinion.pollOnce();
  assert.equal(s.secondOpinion.getStatus().deviating, null);
  // The quote must actually have come from Doviz, never Anlik.
  const secondOpinion = createSecondOpinion({ reader: { read: async () => parseCanliPage(canliPage, START) }, getDovizQuote: () => collector.getDovizGram(), now: () => START });
  const collector = createCollector({
    sources: [
      { name: 'doviz', fetchSnapshot: async () => {
        const snapshot = parseDovizPages({ gold: dovizPage }, START);
        return { ...snapshot, items: snapshot.items.map(item => ({ ...item, symbol: 'CEYREK' })) };
      } },
      { name: 'anlik', fetchSnapshot: async () => ({ ...parseDovizPages({ gold: dovizPage }, START), source: 'anlik' }) },
    ],
    secondOpinion, now: () => START,
  });
  await collector.pollOnce();
  await secondOpinion.pollOnce();
  assert.equal(secondOpinion.getStatus().deviating, null);
});

test('a Doviz response without GRAM does not refresh the comparison reference', async () => {
  let at = START;
  let omitGram = false;
  const source = {
    name: 'doviz',
    fetchSnapshot: async () => {
      const snapshot = parseDovizPages({ gold: dovizPage }, at);
      return { ...snapshot, items: omitGram ? snapshot.items.map(item => ({ ...item, symbol: 'CEYREK' })) : snapshot.items };
    },
  };
  const collector = createCollector({ sources: [source], now: () => at });
  await collector.pollOnce();
  omitGram = true;
  at += 5 * MIN + 1;
  await collector.pollOnce();
  const secondOpinion = createSecondOpinion({
    reader: { read: async () => parseCanliPage(canliPage, at) },
    getDovizQuote: () => collector.getDovizGram(), now: () => at,
  });
  await secondOpinion.pollOnce();
  assert.equal(collector.getDovizGram().fetchedAtMs, START);
  assert.equal(secondOpinion.getStatus().deviating, null);
});

test('closed market suppresses only the stale reason after two readings, and movement starts a new ten minutes', async () => {
  const s = setup({ at: START + 86400000, staleAfterMs: 5 * MIN });
  await s.sample();
  assert.equal(s.collector.getHealth().stale, true);
  assert.equal(s.secondOpinion.getStatus().marketClosed, false, 'startup has no proof');
  await s.sample(5);
  assert.equal(s.secondOpinion.getStatus().marketClosed, true);
  await s.sample(5);
  await s.sample(5);
  assert.deepEqual(s.writes, []);
  s.state.buy = '100.1'; // Moves within the deviation tolerance: only stale should alarm.
  await s.sample(5);
  assert.equal(s.secondOpinion.getStatus().marketClosed, false);
  await s.sample(5);
  await s.sample(5);
  assert.deepEqual(s.writes, []);
  await s.sample(0.01);
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0].body.body, /stale: since/);
  assert.doesNotMatch(s.writes[0].body.body, /deviation: since/);
});

test('unreadable or expired second-page evidence restores normal stale alerts', async () => {
  const s = setup({ at: START + 86400000, staleAfterMs: 5 * MIN });
  await s.sample();
  await s.sample(5);
  assert.equal(s.secondOpinion.getStatus().marketClosed, true);
  s.state.at += SECOND_OPINION_INTERVAL_MS + 10001;
  assert.equal(s.secondOpinion.getStatus().marketClosed, false);
  s.state.fail = true;
  await s.sample();
  await s.sample(5);
  await s.sample(5);
  await s.sample(0.01);
  assert.equal(s.writes.length, 1);
  assert.equal(s.logs.length, 1);
});

test('timer makes one request each five minutes, including after errors, and stops cleanly', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup();
  s.state.fail = true;
  s.secondOpinion.start();
  await s.secondOpinion.pollOnce();
  assert.equal(s.pageRequests(), 1);
  t.mock.timers.tick(SECOND_OPINION_INTERVAL_MS - 1);
  assert.equal(s.pageRequests(), 1);
  t.mock.timers.tick(1);
  await s.secondOpinion.pollOnce();
  assert.equal(s.pageRequests(), 2);
  assert.equal(s.logs.length, 1);
  s.state.fail = false;
  t.mock.timers.tick(SECOND_OPINION_INTERVAL_MS);
  await s.secondOpinion.pollOnce();
  s.state.fail = true;
  t.mock.timers.tick(SECOND_OPINION_INTERVAL_MS);
  await s.secondOpinion.pollOnce();
  assert.equal(s.logs.length, 2, 'a new failure after recovery is logged once');
  await s.secondOpinion.stop();
  t.mock.timers.tick(SECOND_OPINION_INTERVAL_MS);
  assert.equal(s.pageRequests(), 4);
});

test('slow second page leaves collector and loopback API responsive, without adding service prices', async t => {
  let release;
  const secondOpinion = createSecondOpinion({
    reader: { read: () => new Promise(resolve => { release = resolve; }) },
    getDovizQuote: () => collector.getDovizGram(), now: () => START,
  });
  const collector = createCollector({ sources: [createDovizSource({ now: () => START, fetchImpl: async () => ({ ok: true, text: async () => dovizPage }) })], secondOpinion, now: () => START });
  const pending = secondOpinion.pollOnce();
  await collector.pollOnce();
  const app = createApp({ collector });
  t.after(() => app.close());
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  const get = async path => (await fetch(`http://127.0.0.1:${port}${path}`)).json();
  const before = await get('/prices');
  const healthBefore = await get('/health');
  assert.equal(healthBefore.secondOpinion.available, false);
  release(parseCanliPage(secondPage('1', '2'), START));
  await pending;
  const after = await get('/prices');
  assert.deepEqual(after, before);
  const healthAfter = await get('/health');
  assert.equal(healthAfter.secondOpinion.quote.buy, '1');
  const { secondOpinion: _before, ...oldBefore } = healthBefore;
  const { secondOpinion: _after, ...oldAfter } = healthAfter;
  assert.deepEqual(oldAfter, oldBefore);
  assert.equal(after.prices.GRAM.source, 'doviz');
  assert.equal(Object.hasOwn(after, 'secondOpinion'), false);
});

test('reader limits the request and rejects HTTP errors without following redirects', async () => {
  let signal;
  let cancelled = false;
  const reader = createCanliReader({ fetchImpl: async (url, init) => {
    assert.equal(url, CANLI_URL);
    assert.equal(init.redirect, 'error');
    signal = init.signal;
    return { ok: false, body: { cancel: async () => { cancelled = true; } } };
  } });
  await assert.rejects(reader.read(), /page request failed/);
  assert.equal(cancelled, true);
  assert.ok(signal instanceof AbortSignal);
  const normalReader = createCanliReader({ fetchImpl: async () => ({ ok: true, text: async () => canliPage }) });
  const before = Date.now();
  const quote = await normalReader.read();
  assert.ok(quote.fetchedAtMs >= before && quote.fetchedAtMs <= Date.now());
});

test('a twenty-minute later close opens at most one issue that closes itself, then the weekend is silent until Monday movement', async () => {
  const s = setup({ at: Date.parse('2026-12-25T14:22:00Z'), staleAfterMs: 5 * MIN });
  const observations = [
    ['2026-12-25T14:22:00Z', '99.8'],
    ['2026-12-25T14:27:00Z', '99.9'],
    ['2026-12-25T14:32:00Z', '100'],
    ['2026-12-25T14:37:00Z', '100.1'],
    ['2026-12-25T14:42:00Z', '100.2'],
    ['2026-12-25T14:47:00Z', '100.3'],
    ['2026-12-25T14:52:00Z', '100.3'],
  ];
  // The Doviz quote closes at 14:27; its saved source date is Friday.
  const fridaySource = createDovizSource({
    now: () => s.state.at,
    fetchImpl: async url => ({ ok: true, text: async () => url.includes('altin.doviz.com')
      ? primaryPage('100,00', '200,00').replace('28 Aralık', '25 Aralık') : '' }),
  });
  const referenceCollector = createCollector({ sources: [fridaySource], now: () => s.state.at });
  const secondOpinion = createSecondOpinion({
    reader: { read: async () => parseCanliPage(secondPage(s.state.buy, '200'), s.state.at) },
    getDovizQuote: () => referenceCollector.getDovizGram(), now: () => s.state.at,
  });
  const writes = [];
  const alert = createAlert({
    collector: { getHealth: () => ({ ...referenceCollector.getHealth(), secondOpinion: secondOpinion.getStatus() }) },
    token: 'test', repo: 'example/repo', now: () => s.state.at,
    fetchImpl: async (_url, init) => {
      if (init.method !== 'GET') writes.push(JSON.parse(init.body));
      return { ok: true, json: async () => init.method === 'GET' ? [] : { number: 1 } };
    },
  });
  // The alert checks every 30 seconds until the next five-minute reading.
  async function observe(at, buy) {
    s.state.at = Date.parse(at);
    s.state.buy = buy;
    await referenceCollector.pollOnce();
    await secondOpinion.pollOnce();
    await alert.tick();
    for (let i = 1; i < 10; i++) {
      s.state.at += MIN / 2;
      await alert.tick();
    }
  }
  for (const [at, buy] of observations) {
    await observe(at, buy);
    if (at === '2026-12-25T14:32:00Z') assert.equal(secondOpinion.getStatus().marketClosed, false, 'different consecutive readings are not stillness');
  }
  assert.equal(secondOpinion.getStatus().marketClosed, true, 'late close within an hour is allowed once readings agree');
  assert.equal(writes.length, 2);
  assert.match(writes[0].body, /stale: since/);
  assert.equal(writes[1].state, 'closed');
  for (let at = Date.parse('2026-12-25T14:57:00Z'); at <= Date.parse('2026-12-28T08:02:00Z'); at += 5 * MIN) {
    await observe(new Date(at).toISOString(), '100.3');
    assert.equal(secondOpinion.getStatus().marketClosed, true);
  }
  assert.equal(writes.length, 2, 'silent for the rest of the weekend');
  await observe('2026-12-28T08:07:00Z', '100.4');
  assert.equal(secondOpinion.getStatus().marketClosed, false);
  await observe('2026-12-28T08:12:00Z', '100.4');
  assert.equal(secondOpinion.getStatus().marketClosed, false, 'proven Monday movement survives later stillness');
  assert.equal(writes.length, 2);
  await observe('2026-12-28T08:17:00Z', '100.4');
  assert.equal(writes.length, 3);
});

test('a failing doviz.com alarms after ten minutes at a closed market', async () => {
  const s = setup({ at: START + 86400000, staleAfterMs: 5 * MIN });
  await s.sample();
  await s.sample(5);
  await s.sample(5);
  assert.equal(s.secondOpinion.getStatus().marketClosed, true);
  s.state.primaryFail = true;
  await s.sample(5);
  await s.sample(5);
  await s.sample(5);
  assert.deepEqual(s.writes, [], 'exactly ten minutes is not enough');
  await s.sample(0.01);
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0].body.body, /last error: Doviz upstream request failed/);
});

test('stillness does not count once the last doviz.com read is older than five minutes', async () => {
  const s = setup({ at: START + 86400000, staleAfterMs: 5 * MIN });
  await s.sample();
  await s.sample(5);
  s.state.at += 5 * MIN;
  await s.secondOpinion.pollOnce();
  assert.equal(s.secondOpinion.getStatus().marketClosed, true);
  s.state.at++;
  assert.equal(s.secondOpinion.getStatus().marketClosed, false);
});

test('comparison is captured with the reference at reading time and survives primary movement until the next reading', async () => {
  const s = setup();
  s.state.buy = '102';
  await s.sample();
  const compared = s.secondOpinion.getStatus().doviz;
  s.state.at += 5 * MIN;
  s.state.primaryBuy = '102,00';
  await s.collector.pollOnce();
  s.state.at += 1000;
  assert.equal(s.secondOpinion.getStatus().deviating, true, 'the new Doviz fetch cannot erase the previous verdict');
  assert.deepEqual(s.secondOpinion.getStatus().doviz, compared, 'issue evidence names the paired reference');
  await s.secondOpinion.pollOnce();
  assert.equal(s.secondOpinion.getStatus().deviating, false, 'only a new second-page reading changes the verdict');
});

test('deviation timer survives an alert check just before each delayed second-page read', async () => {
  const s = setup();
  s.state.buy = '102';
  await s.sample();
  for (let i = 0; i < 2; i++) {
    s.state.at += 5 * MIN + 1000;
    await s.collector.pollOnce();
    await s.alert.tick();
    await s.secondOpinion.pollOnce();
  }
  await s.alert.tick();
  assert.equal(s.writes.filter(write => write.method === 'POST').length, 1);
});

test('a weekday Doviz freeze alarms after ten minutes while the second page keeps moving', async () => {
  const s = setup({ staleAfterMs: 5 * MIN });
  await s.sample();
  s.state.buy = '100.1';
  await s.sample(5); // Doviz's quote is now just over five minutes old.
  s.state.buy = '100.2';
  await s.sample(5);
  s.state.buy = '100.3';
  await s.sample(5);
  assert.deepEqual(s.writes, []);
  s.state.at++;
  await s.alert.tick();
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0].body.body, /stale: since/);
  assert.doesNotMatch(s.writes[0].body.body, /deviation: since/);
});
