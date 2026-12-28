import { loadConfig } from './src/config.js';

try {
  const { host, port, apiKey } = await loadConfig();
  const connectHost = host === '0.0.0.0' || host === '::'
    ? '127.0.0.1'
    : host.includes(':') ? `[${host}]` : host;
  const response = await fetch(`http://${connectHost}:${port}/health`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(4000),
  });
  await response.body?.cancel();
  process.exitCode = response.status === 200 ? 0 : 1;
} catch {
  process.exitCode = 1;
}
