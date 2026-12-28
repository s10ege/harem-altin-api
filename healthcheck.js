import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function envValue(env, name) {
  const value = env[name];
  return value === undefined || String(value).trim() === '' ? undefined : String(value).trim();
}

export async function resolveHealthTarget(env = process.env) {
  let fileConfig = {};
  const configPath = envValue(env, 'CONFIG_PATH');
  if (configPath) {
    const parsed = JSON.parse(await readFile(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      fileConfig = parsed;
    }
  }

  const host = envValue(env, 'HOST') ?? String(fileConfig.host ?? '127.0.0.1').trim();
  const port = envValue(env, 'PORT') ?? String(fileConfig.port ?? 8787).trim();
  const apiKey = envValue(env, 'API_KEY') ?? String(fileConfig.apiKey ?? '').trim();

  const connectHost = !host || host === '0.0.0.0' || host === '::'
    ? '127.0.0.1'
    : host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;

  return {
    url: `http://${connectHost}:${port}/health`,
    apiKey,
  };
}

export async function checkHealth({ env = process.env, fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const { url, apiKey } = await resolveHealthTarget(env);
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  await response.body?.cancel().catch(() => {});
  return response.status === 200;
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  checkHealth()
    .then(ok => {
      if (!ok) process.exitCode = 1;
    })
    .catch(() => {
      process.exitCode = 1;
    });
}
