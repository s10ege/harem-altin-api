import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  parseDotNumber,
  parseIstanbulTimestamp,
  parseAnlikPayload,
  createAnlikSource,
} from '../src/sources/anlik.js';

test('parseDotNumber parses decimal-dot values and rejects Turkish comma strings', () => {
  assert.equal(parseDotNumber('6083.24'), 6083.24);
  assert.equal(parseDotNumber('9857'), 9857);
  assert.equal(parseDotNumber(' 0.3121 '), 0.3121);
  assert.equal(parseDotNumber('-0.31'), -0.31);
  assert.equal(parseDotNumber('.5'), 0.5);
  assert.equal(parseDotNumber(42.5), 42.5);

  for (const bad of ['6.584,13', '42,3600', '1,000', '', '   ', 'NaN', 'Infinity', '1e5', 'abc', null, undefined, NaN, Infinity]) {
    assert.equal(parseDotNumber(bad), null, `expected null for ${String(bad)}`);
  }
});

test('parseIstanbulTimestamp resolves TRT time-only, midnight rollover, and explicit dates', () => {
  // 2026-12-16T21:39:37Z === 2026-12-17 00:39:37 Europe/Istanbul (+03:00)
  const nowAfterMidnight = Date.parse('2026-12-16T21:39:37.000Z');
  assert.equal(
    new Date(parseIstanbulTimestamp('00:39:34', nowAfterMidnight)).toISOString(),
    '2026-12-16T21:39:34.000Z',
  );

  // Backward midnight rollover: now is 00:00:02 TRT, quote is 23:59:59 from yesterday TRT
  const justAfterMidnight = Date.parse('2026-12-16T21:00:02.000Z');
  assert.equal(
    new Date(parseIstanbulTimestamp('23:59:59', justAfterMidnight)).toISOString(),
    '2026-12-16T20:59:59.000Z',
  );

  // Forward midnight clock skew: now is 23:59:58 TRT, upstream clock is 4s ahead at 00:00:02 TRT
  const justBeforeMidnight = Date.parse('2026-12-16T20:59:58.000Z');
  assert.equal(
    new Date(parseIstanbulTimestamp('00:00:02', justBeforeMidnight)).toISOString(),
    '2026-12-16T21:00:02.000Z',
  );

  // Same-day older quote: now is 23:00:00 TRT (20:00:00Z), quote is 08:00:00 TRT (05:00:00Z)
  const lateEvening = Date.parse('2026-12-17T20:00:00.000Z');
  assert.equal(
    new Date(parseIstanbulTimestamp('08:00:00', lateEvening)).toISOString(),
    '2026-12-17T05:00:00.000Z',
  );

  // Explicit DD-MM-YYYY HH:MM:SS (observed on stale symbols like SEKTRY/NOKTRY)
  assert.equal(
    new Date(parseIstanbulTimestamp('12-12-2026 20:54:41', nowAfterMidnight)).toISOString(),
    '2026-12-12T17:54:41.000Z',
  );

  // Explicit YYYY-MM-DD HH:MM:SS
  assert.equal(
    new Date(parseIstanbulTimestamp('2026-12-12 20:54:41', nowAfterMidnight)).toISOString(),
    '2026-12-12T17:54:41.000Z',
  );

  // Reject invalid dates/times
  for (const bad of ['31-02-2026 10:00:00', '25:00:00', '12:60:00', '', 'not-a-time', null]) {
    assert.equal(parseIstanbulTimestamp(bad, nowAfterMidnight), null);
  }
});

test('parseAnlikPayload parses valid entries losslessly, extracts SOURCE, and skips malformed quotes', () => {
  const nowMs = Date.parse('2026-12-16T21:39:37.000Z');
  const payload = {
    HAS: { alis: '6083.24', satis: '6120.49', zaman: '00:39:34', percent: '-0.31' },
    CEYREK: { alis: '9857', satis: '10008', zaman: '00:39:34', percent: '-0.77' },
    SEKTRY: { alis: '3.802', satis: '4.722', zaman: '12-12-2026 20:54:41', percent: '-5.91' },
    BROKEN_TURKISH: { alis: '6.584,13', satis: '6.600,00', zaman: '00:39:34' },
    BROKEN_ZERO: { alis: '0', satis: '100', zaman: '00:39:34' },
    SOURCE: { source: 'HA' },
  };

  const snapshot = parseAnlikPayload(payload, nowMs);
  assert.equal(snapshot.source, 'anlik');
  assert.equal(snapshot.upstreamSource, 'HA');
  assert.equal(snapshot.fetchedAt, '2026-12-16T21:39:37.000Z');
  assert.deepEqual(snapshot.items.map(i => i.symbol), ['HAS', 'CEYREK', 'SEKTRY']);

  const has = snapshot.items[0];
  assert.equal(has.buy, 6083.24);
  assert.equal(has.sell, 6120.49);
  assert.equal(has.percent, -0.31);
  assert.deepEqual(has.raw, { alis: '6083.24', satis: '6120.49', zaman: '00:39:34', percent: '-0.31' });
  assert.equal(has.providerTimestamp, '2026-12-16T21:39:34.000Z');
  assert.equal(has.providerTimestampRaw, '00:39:34');

  const sek = snapshot.items[2];
  assert.equal(sek.providerTimestamp, '2026-12-12T17:54:41.000Z');
  assert.equal(sek.providerTimestampRaw, '12-12-2026 20:54:41');

  // Mutating original payload must not mutate stored raw copy
  payload.HAS.alis = 'mutated';
  assert.equal(has.raw.alis, '6083.24');

  assert.throws(() => parseAnlikPayload(null, nowMs), /expected JSON object/);
  assert.throws(() => parseAnlikPayload([], nowMs), /expected JSON object/);
  assert.throws(() => parseAnlikPayload({ SOURCE: { source: 'HA' } }, nowMs), /no valid price entries/);
});

test('createAnlikSource fetches live HTTP JSON and reports HTTP/parse errors cleanly', async t => {
  let mode = 'ok';
  const http = createServer((_req, res) => {
    if (mode === 'ok') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        HAS: { alis: '6350.00', satis: '6380.00', zaman: '12:00:00', percent: '0.10' },
        SOURCE: { source: 'HA' },
      }));
    } else if (mode === '502') {
      res.writeHead(502);
      res.end('Bad Gateway');
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('not json');
    }
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise(resolve => { http.closeAllConnections(); http.close(resolve); }));

  const url = `http://127.0.0.1:${http.address().port}/kapalicarsi.php`;
  const nowMs = Date.parse('2026-12-16T09:00:05.000Z');
  const source = createAnlikSource({ url, now: () => nowMs });

  const snapshot = await source.fetchSnapshot();
  assert.equal(snapshot.source, 'anlik');
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0].buy, 6350);

  mode = '502';
  await assert.rejects(() => source.fetchSnapshot(), /HTTP 502/);

  mode = 'bad-json';
  await assert.rejects(() => source.fetchSnapshot(), /invalid JSON/);
});
