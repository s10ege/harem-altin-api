import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateMultiplier,
  normalizeSymbolMultipliers,
  resolveMultiplier,
  applyFactor,
  applyMultiplierToQuote,
} from '../src/multiplier.js';

test('passthrough multiplier 1.0 preserves exact parsed values and raw fields', () => {
  const quote = {
    symbol: 'HAS',
    buy: 6083.24,
    sell: 6120.49,
    raw: { alis: '6083.24', satis: '6120.49', zaman: '00:39:34' },
  };
  const adjusted = applyMultiplierToQuote(quote, { multiplier: 1 });
  assert.equal(adjusted.buy, 6083.24);
  assert.equal(adjusted.sell, 6120.49);
  assert.equal(adjusted.rawBuy, 6083.24);
  assert.equal(adjusted.rawSell, 6120.49);
  assert.equal(adjusted.multiplier, 1);
  assert.deepEqual(adjusted.raw, quote.raw);
});

test('global multiplier nudges buy and sell without floating-point noise while keeping raw values', () => {
  // Calibration example from spec: nudge 6350 -> 6380
  const factor = 6380 / 6350;
  assert.equal(applyFactor(6350, factor), 6380);

  // Values prone to IEEE-754 artifacts (10008 * 1.005 = 10058.039999999999)
  assert.equal(applyFactor(10008, 1.005), 10058.04);
  assert.equal(applyFactor(6083.24, 1.005), 6113.6562);
  assert.equal(applyFactor(0.3121, 1.005), 0.3136605);

  const quote = {
    symbol: 'HAS',
    buy: 6350,
    sell: 6370,
    raw: { alis: '6350', satis: '6370' },
  };
  const adjusted = applyMultiplierToQuote(quote, { multiplier: 1.005 });
  assert.equal(adjusted.rawBuy, 6350);
  assert.equal(adjusted.rawSell, 6370);
  assert.equal(adjusted.buy, 6381.75);
  assert.equal(adjusted.sell, 6401.85);
  assert.equal(adjusted.multiplier, 1.005);
  assert.equal(adjusted.raw.alis, '6350');
});

test('per-symbol overrides take precedence over default multiplier for bars vs coins', () => {
  const config = {
    multiplier: 1.004,
    symbolMultipliers: {
      CEYREK: 1.008,
      ceyrek_eski: 1.006,
    },
  };

  assert.equal(resolveMultiplier('HAS', config), 1.004);
  assert.equal(resolveMultiplier('CEYREK', config), 1.008);
  assert.equal(resolveMultiplier('CEYREK_ESKI', config), 1.006);

  const bar = applyMultiplierToQuote({ symbol: 'HAS', buy: 6000, sell: 6050, raw: { alis: '6000', satis: '6050' } }, config);
  const coin = applyMultiplierToQuote({ symbol: 'CEYREK', buy: 10000, sell: 10100, raw: { alis: '10000', satis: '10100' } }, config);

  assert.equal(bar.buy, 6024);
  assert.equal(bar.sell, 6074.2);
  assert.equal(bar.rawBuy, 6000);
  assert.equal(bar.multiplier, 1.004);

  assert.equal(coin.buy, 10080);
  assert.equal(coin.sell, 10180.8);
  assert.equal(coin.rawBuy, 10000);
  assert.equal(coin.multiplier, 1.008);
});

test('multiplier validation rejects zero, negative, non-finite, and malformed override tables', () => {
  for (const bad of [0, -1, -0.5, NaN, Infinity, -Infinity, '1.05', null, undefined]) {
    assert.throws(() => validateMultiplier(bad), /Invalid multiplier/);
  }
  assert.throws(() => normalizeSymbolMultipliers(null), /Invalid symbolMultipliers/);
  assert.throws(() => normalizeSymbolMultipliers([]), /Invalid symbolMultipliers/);
  assert.throws(() => normalizeSymbolMultipliers({ '': 1.01 }), /must not be empty/);
  assert.throws(() => normalizeSymbolMultipliers({ HAS: 0 }), /symbol multiplier for HAS/);
});
