import { parseArgs } from 'node:util';
import { loadConfig } from './src/config.js';
import { createAnlikSource } from './src/sources/anlik.js';
import { createDovizSource } from './src/sources/doviz.js';
import { createCollector } from './src/collector.js';
import { createApp } from './src/app.js';
import { createAlert } from './src/alert.js';
import { createCanliReader } from './src/sources/canli.js';
import { createSecondOpinion } from './src/second-opinion.js';

const USAGE = `Usage: node server.js [--config path/to/config.json]

Environment variables (override config file):
  CONFIG_PATH          Optional JSON config file path
  HOST                 Bind address (default: 127.0.0.1)
  PORT                 Listen port (default: 8787)
  POLL_INTERVAL_MS     Upstream poll interval in ms, >= 1000 (default: 3000)
  API_KEY              Optional shared secret for REST/WS auth
  PRICE_MULTIPLIER     Default multiplicative factor > 0 (default: 1.0)
  SYMBOL_MULTIPLIERS   Per-symbol overrides as JSON, e.g. {"CEYREK":1.005}
  GITHUB_TOKEN         Optional token that can write issues in GITHUB_REPO (enables the alert)
  GITHUB_REPO          Repo for the alert issue, as owner/name`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      help: { type: 'boolean' },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (positionals.length > 0) {
    throw new Error(`Unexpected arguments: ${positionals.join(' ')}\n\n${USAGE}`);
  }

  const config = await loadConfig({
    env: process.env,
    configPath: values.config ?? process.env.CONFIG_PATH,
  });

  const sources = [createDovizSource(), createAnlikSource()];
  const secondOpinion = config.githubToken && config.githubRepo ? createSecondOpinion({
    reader: createCanliReader(),
    getDovizQuote: () => collector.getDovizGram(),
    log: message => console.log(message),
  }) : null;
  const collector = createCollector({
    sources,
    secondOpinion,
    multiplier: config.multiplier,
    symbolMultipliers: config.symbolMultipliers,
    pollIntervalMs: config.pollIntervalMs,
    onError: error => {
      console.error(`[collector] ${error?.message || 'Unknown error'}`);
    },
    log: message => console.log(message),
  });
  const alert = createAlert({
    collector,
    token: config.githubToken,
    repo: config.githubRepo,
    onError: error => {
      console.error(`[alert] ${error?.message || 'Unknown error'}`);
    },
    log: message => console.log(message),
  });
  const app = createApp({ collector, apiKey: config.apiKey });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down...`);
    try {
      await alert.stop();
      await secondOpinion?.stop();
      await collector.stop();
      await app.close();
    } catch (error) {
      console.error(`[server] Shutdown error: ${error?.message || error}`);
      process.exitCode = 1;
    }
  }

  process.once('SIGINT', () => { void shutdown('SIGINT'); });
  process.once('SIGTERM', () => { void shutdown('SIGTERM'); });

  const { host, port } = await app.listen({ host: config.host, port: config.port });
  const overrideCount = Object.keys(config.symbolMultipliers).length;
  console.log(
    `[server] Listening on http://${host}:${port} (sources=${sources.map(s => s.name).join('>')}, poll=${config.pollIntervalMs}ms, multiplier=${config.multiplier}, overrides=${overrideCount}, auth=${config.apiKey ? 'enabled' : 'disabled'})`,
  );

  alert.start();
  secondOpinion?.start();
  void collector.start();
}

main().catch(error => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
