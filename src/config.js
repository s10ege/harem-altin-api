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
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('Invalid SYMBOL_MULTIPLIERS: must be a JSON object such as {"CEYREK":1.008}'); }
  return normalizeSymbolMultipliers(parsed);
}

function envValue(env, name) {
  const value = env[name];
  return value === undefined || String(value).trim() === '' ? undefined : value;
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

  const host = String(envValue(env, 'HOST') ?? fileConfig.host ?? DEFAULTS.host).trim();
  if (!host) throw new Error('Invalid host: must not be empty');

  const port = parseIntOption(
    envValue(env, 'PORT') ?? fileConfig.port ?? DEFAULTS.port,
    'port',
    { min: 0, max: 65535 },
  );

  const pollIntervalMs = parseIntOption(
    envValue(env, 'POLL_INTERVAL_MS') ?? fileConfig.pollIntervalMs ?? DEFAULTS.pollIntervalMs,
    'pollIntervalMs',
    { min: 1000 },
  );

  const staleAfterMs = parseIntOption(
    envValue(env, 'STALE_AFTER_MS') ?? fileConfig.staleAfterMs ?? DEFAULTS.staleAfterMs,
    'staleAfterMs',
    { min: 1000 },
  );

  const dbPath = String(envValue(env, 'DB_PATH') ?? fileConfig.dbPath ?? DEFAULTS.dbPath).trim();
  if (!dbPath) throw new Error('Invalid dbPath: must not be empty');

  const apiKey = String(envValue(env, 'API_KEY') ?? fileConfig.apiKey ?? DEFAULTS.apiKey).trim();

  const multiplier = parseFloatOption(
    envValue(env, 'PRICE_MULTIPLIER') ?? fileConfig.multiplier ?? DEFAULTS.multiplier,
    'multiplier',
  );

  const symbolMultipliers = envValue(env, 'SYMBOL_MULTIPLIERS') !== undefined
    ? parseSymbolMultipliersEnv(env.SYMBOL_MULTIPLIERS)
    : normalizeSymbolMultipliers(fileConfig.symbolMultipliers ?? DEFAULTS.symbolMultipliers);

  const anlikUrl = validateUrl(
    envValue(env, 'ANLIK_URL') ?? fileConfig.anlikUrl ?? DEFAULTS.anlikUrl,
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
