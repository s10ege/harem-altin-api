import test from 'node:test';
import assert from 'node:assert/strict';
import { createDovizSource, parseDovizPages, parseTurkishNumber } from '../src/sources/doviz.js';
import { loadConfig } from '../src/config.js';

// 00:12 in Istanbul (UTC+3) on 2026-12-18
const NOW_MS = Date.parse('2026-12-17T21:12:30.000Z');

const GOLD_HTML = `
<span class="gold-head__meta">Son güncelleme: 18 Aralık 2026, 00:12 · Kaynak: Harem</span>
<table id="golds"><tbody>
<tr><td><a href="https://altin.doviz.com/harem/gram-altin"><span class="gold-table__name">Gram Altın</span>
<span class="gold-table__time" data-socket-key="23-gram-altin" data-socket-attr="ts">00:12</span></a></td>
<td data-socket-key="23-gram-altin" data-socket-attr="bid" data-socket-animate="true">6.107,10</td>
<td data-socket-key="23-gram-altin" data-socket-attr="ask" data-socket-animate="true">6.194,96</td>
<td class="change" data-socket-key="23-gram-altin" data-socket-attr="c">%-0,13</td></tr>
<tr><td><span class="gold-table__time" data-socket-key="23-ons" data-socket-attr="ts">00:10</span></td>
<td data-socket-key="23-ons" data-socket-attr="bid">3.699,80</td>
<td data-socket-key="23-ons" data-socket-attr="ask">3.700,28</td></tr>
<tr><td><span data-socket-key="23-unknown-thing" data-socket-attr="ts">00:12</span></td>
<td data-socket-key="23-unknown-thing" data-socket-attr="bid">1,00</td>
<td data-socket-key="23-unknown-thing" data-socket-attr="ask">2,00</td></tr>
<tr><td><span data-socket-key="23-tam-altin" data-socket-attr="ts">00:12</span></td>
<td data-socket-key="23-tam-altin" data-socket-attr="bid">-</td>
<td data-socket-key="23-tam-altin" data-socket-attr="ask">40.250,00</td></tr>
</tbody></table>`;

const CURRENCY_HTML = `
<span>Son güncelleme: 18 Aralık 2026, 00:09 · Kaynak: Harem</span>
<table><tbody>
<tr data-name="USD - Harem Amerikan Doları"><td><a href="https://kur.doviz.com/harem/amerikan-dolari"><div>USD</div></a></td>
<td class="text-bold rate-val" >51,2610</td>
<td class="text-bold rate-val" >51,3270</td>
<td class="time" data-socket-key="23-USD" data-socket-attr="ts">00:09</td></tr>
<tr data-name="JPY - Harem Japon Yeni"><td><div>JPY</div></td>
<td class="text-bold rate-val" >0,3136</td>
<td class="text-bold rate-val" >0,3180</td>
<td class="time" data-socket-key="23-JPY" data-socket-attr="ts">00:10</td></tr>
</tbody></table>`;

test('parseTurkishNumber reads dot-thousands and comma-decimals only', () => {
  assert.equal(parseTurkishNumber('3.699,80'), 3699.8);
  assert.equal(parseTurkishNumber('51,2610'), 51.261);
  assert.equal(parseTurkishNumber('10.093,00'), 10093);
  assert.equal(parseTurkishNumber('-'), null);
  assert.equal(parseTurkishNumber(''), null);
  assert.equal(parseTurkishNumber(undefined), null);
});

test('parseDovizPages maps rows to the Anlik symbols and tags the snapshot as Doviz/Harem', () => {
  const snapshot = parseDovizPages({ gold: GOLD_HTML, currency: CURRENCY_HTML }, NOW_MS);
  assert.equal(snapshot.source, 'doviz');
  assert.equal(snapshot.upstreamSource, 'Harem');
  assert.deepEqual(snapshot.items.map(i => i.symbol), ['GRAM', 'ONS', 'USDTRY', 'JPYTRY']);

  const gram = snapshot.items[0];
  assert.equal(gram.buy, 6107.1);
  assert.equal(gram.sell, 6194.96);
  assert.equal(gram.percent, null);
  assert.deepEqual(gram.raw, { alis: '6.107,10', satis: '6.194,96', zaman: '00:12' });
  // 00:12 Istanbul counts as published at the end of that minute, never later than the fetch
  assert.equal(gram.providerTimestampMs, Date.parse('2026-12-17T21:12:30.000Z'));
  assert.equal(snapshot.items[1].providerTimestamp, '2026-12-17T21:10:59.000Z');
  assert.equal(snapshot.items[2].buy, 51.261);
  assert.equal(snapshot.items[3].sell, 0.318);
});

test('parseDovizPages rejects a page without any recognisable row', () => {
  assert.throws(() => parseDovizPages({ gold: '<html>Verify you are human</html>', currency: '' }, NOW_MS), /no valid price entries/);
});

test('createDovizSource fetches both pages, survives one failing and fails with both', async () => {
  const seen = [];
  const make = pages => createDovizSource({
    now: () => NOW_MS,
    fetchImpl: async url => {
      seen.push(url);
      const page = pages[url];
      if (page === undefined) return { ok: false, status: 503, body: null };
      return { ok: true, text: async () => page };
    },
  });
  const goldUrl = 'https://altin.doviz.com/harem';
  const currencyUrl = 'https://kur.doviz.com/harem';

  const source = make({ [goldUrl]: GOLD_HTML, [currencyUrl]: CURRENCY_HTML });
  assert.equal(source.name, 'doviz');
  assert.equal((await source.fetchSnapshot()).items.length, 4);
  assert.deepEqual(seen, [goldUrl, currencyUrl]);

  const goldOnly = await make({ [goldUrl]: GOLD_HTML }).fetchSnapshot();
  assert.deepEqual(goldOnly.items.map(i => i.symbol), ['GRAM', 'ONS']);

  await assert.rejects(() => make({}).fetchSnapshot(), /Doviz upstream request failed \(HTTP 503\)/);
});

test('loadConfig reads the GitHub alert settings from env or file and validates the repo', async () => {
  const defaults = await loadConfig({ env: {} });
  assert.equal(defaults.githubToken, '');
  assert.equal(defaults.githubRepo, '');

  const configured = await loadConfig({ env: { GITHUB_TOKEN: ' ghp_x ', GITHUB_REPO: 'owner/repo' } });
  assert.equal(configured.githubToken, 'ghp_x');
  assert.equal(configured.githubRepo, 'owner/repo');

  await assert.rejects(() => loadConfig({ env: { GITHUB_REPO: 'nope' } }), /owner\/name/);
});
