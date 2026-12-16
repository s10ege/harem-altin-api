export function validateMultiplier(value, label = 'multiplier') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label}: must be a finite number greater than 0`);
  }
  return value;
}

export function normalizeSymbolMultipliers(overrides = {}) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new Error('Invalid symbolMultipliers: must be an object mapping symbol to positive number');
  }
  const normalized = {};
  for (const [rawKey, rawValue] of Object.entries(overrides)) {
    const key = rawKey.trim();
    if (!key) throw new Error('Invalid symbolMultipliers: symbol name must not be empty');
    normalized[key] = validateMultiplier(rawValue, `symbol multiplier for ${key}`);
  }
  return normalized;
}

export function resolveMultiplier(symbol, { multiplier = 1, symbolMultipliers = {} } = {}) {
  const base = validateMultiplier(multiplier, 'multiplier');
  if (Object.hasOwn(symbolMultipliers, symbol)) {
    return validateMultiplier(symbolMultipliers[symbol], `symbol multiplier for ${symbol}`);
  }
  const upper = symbol.toUpperCase();
  for (const [key, value] of Object.entries(symbolMultipliers)) {
    if (key.toUpperCase() === upper) {
      return validateMultiplier(value, `symbol multiplier for ${key}`);
    }
  }
  return base;
}

export function applyFactor(value, factor) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Invalid price value: must be a finite number');
  }
  validateMultiplier(factor, 'multiplier');
  if (factor === 1) return value;
  return Number((value * factor).toPrecision(12));
}

export function applyMultiplierToQuote(quote, config = {}) {
  const factor = resolveMultiplier(quote.symbol, config);
  return {
    ...quote,
    rawBuy: quote.buy,
    rawSell: quote.sell,
    buy: applyFactor(quote.buy, factor),
    sell: applyFactor(quote.sell, factor),
    multiplier: factor,
  };
}
