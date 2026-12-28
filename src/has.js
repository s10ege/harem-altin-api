// Divide a decimal price by a ratio in thousandths, rounding half up to the kuruş.
function dividePrice(value, divisor) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  let numerator = BigInt(whole + fraction) * 100_000n;
  let denominator = BigInt(divisor);
  if (scale >= 0) denominator *= 10n ** BigInt(scale);
  else numerator *= 10n ** BigInt(-scale);
  return Number((2n * numerator + denominator) / (2n * denominator)) / 100;
}

export function calculateHas(gram) {
  const buy = dividePrice(gram.buy, 995);
  const sell = dividePrice(gram.sell, 1004);
  return {
    ...gram,
    symbol: 'HAS',
    buy,
    sell,
    percent: null,
    raw: { alis: buy.toFixed(2), satis: sell.toFixed(2), zaman: gram.providerTimestampRaw },
    calculated: true,
  };
}
