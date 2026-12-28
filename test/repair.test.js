import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCollector } from '../src/collector.js';
import { createApp } from '../src/app.js';
import { parseDovizPages } from '../src/sources/doviz.js';
import { parseAnlikPayload } from '../src/sources/anlik.js';
import { calculateHas } from '../src/has.js';

// Saved, trimmed public page responses. No requests to price sites in tests.
const gold = await readFile(new URL('fixtures/doviz-gold.html', import.meta.url), 'utf8');
const currency = await readFile(new URL('fixtures/doviz-currency.html', import.meta.url), 'utf8');
const stamp = /Son güncelleme: ([^<]+)/.exec(gold)[1];
const sunday = Date.parse('2026-12-27T15:00:00Z');
const friday = gold.replace(stamp, '25 Aralık 2026, 17:27 · Kaynak: Harem');

test('a Sunday restart serves Friday Doviz Quotes through REST with their real dates', async t => {
  const collector = createCollector({ now: () => sunday, sources: [
    { name: 'doviz', fetchSnapshot: async () => parseDovizPages({ gold: friday, currency }, sunday) },
    { name: 'anlik', fetchSnapshot: async () => parseAnlikPayload({
      GRAM: { alis: '6100', satis: '6190', zaman: '19-12-2026 13:25:55' },
      HAS: { alis: '6091.73', satis: '6113.25', zaman: '18:00:00' },
      ATA5: { alis: '200000', satis: '205000', zaman: '18:00:00' },
      ATA5_ESKI: { alis: '200000', satis: '205000', zaman: '18:00:00' },
    }, sunday) },
  ] });
  const app = createApp({ collector });
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => { await collector.stop(); await app.close(); });
  await collector.pollOnce();
  const response = await fetch(`http://127.0.0.1:${port}/prices`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.source, 'doviz');
  assert.equal(result.fallback, false);
  assert.equal(result.prices.GRAM.providerTimestamp, '2026-12-25T14:27:59.000Z');
  assert.equal(result.prices.GRAM.stale, true);
  assert.equal(result.prices.HAS.providerTimestamp, result.prices.GRAM.providerTimestamp);
  assert.equal(result.prices.HAS.calculated, true);
  assert.equal(result.prices.HAS.stale, true);
  assert.equal(result.prices.USDTRY.providerTimestamp, null);
  assert.equal(result.prices.USDTRY.stale, true);
  for (const symbol of ['ATA5', 'ATA5_ESKI']) {
    assert.equal((await fetch(`http://127.0.0.1:${port}/prices/${symbol}`)).status, 404);
  }
});

test('row times later than the dated page clock belong to the preceding day', () => {
  const midnight = gold.replace(stamp, '1 Ocak 2027, 00:02 · Kaynak: Harem');
  const row = parseDovizPages({ gold: midnight }, Date.parse('2027-01-01T00:00:00Z')).items[0];
  assert.equal(row.providerTimestamp, '2026-12-31T14:27:59.000Z');
  const afterMidnight = midnight.replace(/>17:27</, '>00:01<');
  const current = parseDovizPages({ gold: afterMidnight }, Date.parse('2026-12-31T21:02:00Z')).items[0];
  assert.equal(current.providerTimestamp, '2026-12-31T21:01:59.000Z');
});

test('missing, invalid, or unrelated page dates never date Quotes', () => {
  for (const header of ['', 'Son güncelleme: 31 Şubat 2026, 17:27 · Kaynak: Harem',
    'Son güncelleme: 28 Aralık 2026, 25:27 · Kaynak: Harem',
    '28 Aralık 2026, 17:27', 'Son güncelleme: 28 Aralık 2026, 17:27 · Kaynak: Other']) {
    const snapshot = parseDovizPages({ gold: gold.replace(stamp, header) }, Date.parse('2026-12-28T15:00:00Z'));
    assert.equal(snapshot.items[0].providerTimestamp, null, header);
  }
});

test('each Doviz page supplies its own date; gold cannot date currencies', () => {
  const now = Date.parse('2026-12-28T15:00:00Z');
  const separate = `<span>Son güncelleme: 24 Aralık 2026, 18:00 · Kaynak: Harem</span>${currency}`;
  const snapshot = parseDovizPages({ gold: friday, currency: separate }, now);
  assert.equal(snapshot.items.find(i => i.symbol === 'GRAM').providerTimestamp, '2026-12-25T14:27:59.000Z');
  assert.equal(snapshot.items.find(i => i.symbol === 'USDTRY').providerTimestamp, '2026-12-24T14:24:59.000Z');
});

test('HAS uses exact decimal division and half-up rounding to kuruş', () => {
  // Public Harem examples from the ticket, plus half-kuruş rounding boundaries.
  for (const [buy, sell, expectedBuy, expectedSell] of [
    [5990.30, 6069.26, 6020.40, 6045.08],
    [5986.61, 6065.54, 6016.69, 6041.37],
    [0.995, 1.004, 1, 1],
    [0.999975, 1.00902, 1.01, 1.01],
    [0.999974999, 1.009019999, 1, 1],
  ]) {
    const has = calculateHas({ buy, sell });
    assert.equal(has.buy, expectedBuy);
    assert.equal(has.sell, expectedSell);
  }
});

test('HAS is calculated before the GRAM multiplier, then gets its own multiplier and metadata', async () => {
  const now = Date.parse('2026-12-28T15:00:00Z');
  const quote = { symbol: 'GRAM', buy: 5990.30, sell: 6069.26, percent: 1,
    providerTimestampMs: now - 1000, providerTimestamp: new Date(now - 1000).toISOString(),
    providerTimestampRaw: '18:00:00', raw: { alis: '5990.30', satis: '6069.26' } };
  const collector = createCollector({ multiplier: 1.02, symbolMultipliers: { GRAM: 1.1, HAS: 1.03 },
    now: () => now, sources: [{ name: 'doviz', fetchSnapshot: async () => ({ source: 'doviz',
      upstreamSource: 'Harem', fetchedAt: new Date(now).toISOString(), fetchedAtMs: now,
      items: [quote, { ...quote, symbol: 'HAS', buy: 1, sell: 2 },
        { ...quote, symbol: 'ATA5' }, { ...quote, symbol: 'ATA5_ESKI' }],
    }) }] });
  await collector.pollOnce();
  const { GRAM, HAS, ATA5, ATA5_ESKI } = collector.getSnapshot().prices;
  assert.equal(GRAM.buy, 6589.33);
  assert.equal(HAS.rawBuy, 6020.40);
  assert.equal(HAS.rawSell, 6045.08);
  assert.equal(HAS.buy, 6201.012);
  assert.equal(HAS.sell, 6226.4324);
  assert.equal(HAS.multiplier, 1.03);
  assert.equal(HAS.source, GRAM.source);
  assert.equal(HAS.providerTimestamp, GRAM.providerTimestamp);
  assert.equal(HAS.stale, GRAM.stale);
  assert.equal(HAS.calculated, true);
  assert.equal(HAS.percent, null);
  assert.equal(ATA5, undefined);
  assert.equal(ATA5_ESKI, undefined);
});
