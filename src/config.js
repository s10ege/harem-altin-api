import { readFile } from 'node:fs/promises';
import { DEFAULT_ANLIK_URL } from './sources/anlik.js';
import { validateMultiplier, normalizeSymbolMultipliers } from './multiplier.js';

export const DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 8787,
  pollIntervalMs: 3000,
  staleAfterMs: 60000,
  dbPath: './data/prices.sqlite',
  apiKey: '',
  multiplier: 1,
  symbolMultipliers: {},
  anlikUrl: DEFAULT_ANLIK_URL,
});

function parseIntOption(value, label, { min, max = Number.MAX_SAFE_INTEGER }) {
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Invalid ${label}: must be an integer between ${min} and ${max}`);
  }
  return num;
}

function parseFloatOption(value, label) {
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return validateMultiplier(num, label);
}

export function parseSymbolMultipliersEnv(raw) {
  const trimmed = String(raw).trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(trimmed); }
    catch { throw new Error('Invalid SYMBOL_MULTIPLIERS: malformed JSON'); }
    return normalizeSymbolMultipliers(parsed);
  }
  const map = {};
  for (const part of trimmed.split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const eq = entry.indexOf('=');
    if (eq <= 0) {
      throw new Error('Invalid SYMBOL_MULTIPLIERS: expected JSON object or SYMBOL=FACTOR pairs');
    }
    const symbol = entry.slice(0, eq).trim();
    const factor = Number(entry.slice(eq + 1).trim());
    if (!symbol) throw new Error('Invalid SYMBOL_MULTIPLIERS: empty symbol name');
    map[symbol] = validateMultiplier(factor, `symbol multiplier for ${symbol}`);
  }
  return normalizeSymbolMultipliers(map);
}

function validateUrl(value, label) {
  let parsed;
  try { parsed = new URL(value); }
  catch { throw new Error(`Invalid ${label}: must be a valid URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Invalid ${label}: must use http or https`);
  }
  return parsed.toString();
}

export async function loadConfig({ env = process.env, configPath = env.CONFIG_PATH } = {}) {
  let fileConfig = {};
  if (configPath) {
    let content;
    try { content = await readFile(configPath, 'utf8'); }
    catch (error) {
      throw new Error(`Cannot read config file "${configPath}": ${error.code || error.message}`);
    }
    try { fileConfig = JSON.parse(content); }
    catch { throw new Error(`Invalid JSON in config file "${configPath}"`); }
    if (!fileConfig || typeof fileConfig !== 'object' || Array.isArray(fileConfig)) {
      throw new Error(`Config file "${configPath}" must contain a JSON object`);
    }
  }

  const host = (env.HOST ?? fileConfig.host ?? DEFAULTS.host).trim();
  if (!host) throw new Error('Invalid host: must not be empty');

  const port = parseIntOption(
    env.PORT !== undefined && env.PORT !== '' ? env.PORT : (fileConfig.port ?? DEFAULTS.port),
    'port',
    { min: 0, max: 65535 },
  );

  const pollIntervalMs = parseIntOption(
    env.POLL_INTERVAL_MS !== undefined && env.POLL_INTERVAL_MS !== ''
      ? env.POLL_INTERVAL_MS
      : (fileConfig.pollIntervalMs ?? DEFAULTS.pollIntervalMs),
    'pollIntervalMs',
    { min: 1000 },
  );

  const staleAfterMs = parseIntOption(
    env.STALE_AFTER_MS !== undefined && env.STALE_AFTER_MS !== ''
      ? env.STALE_AFTER_MS
      : (fileConfig.staleAfterMs ?? DEFAULTS.staleAfterMs),
    'staleAfterMs',
    { min: 1000 },
  );

  const dbPath = String(
    env.DB_PATH !== undefined && env.DB_PATH !== '' ? env.DB_PATH : (fileConfig.dbPath ?? DEFAULTS.dbPath),
  ).trim();
  if (!dbPath) throw new Error('Invalid dbPath: must not be empty');

  const apiKey = String(
    env.API_KEY !== undefined ? env.API_KEY : (fileConfig.apiKey ?? DEFAULTS.apiKey),
  ).trim();

  const multiplier = parseFloatOption(
    env.PRICE_MULTIPLIER !== undefined && env.PRICE_MULTIPLIER !== ''
      ? env.PRICE_MULTIPLIER
      : (fileConfig.multiplier ?? DEFAULTS.multiplier),
    'multiplier',
  );

  const symbolMultipliers = env.SYMBOL_MULTIPLIERS !== undefined && env.SYMBOL_MULTIPLIERS !== ''
    ? parseSymbolMultipliersEnv(env.SYMBOL_MULTIPLIERS)
    : normalizeSymbolMultipliers(fileConfig.symbolMultipliers ?? DEFAULTS.symbolMultipliers);

  const anlikUrl = validateUrl(
    env.ANLIK_URL !== undefined && env.ANLIK_URL !== ''
      ? env.ANLIK_URL
      : (fileConfig.anlikUrl ?? DEFAULTS.anlikUrl),
    'anlikUrl',
  );

  return {
    host,
    port,
    pollIntervalMs,
    staleAfterMs,
    dbPath,
    apiKey,
    multiplier,
    symbolMultipliers,
    anlikUrl,
  };
}
