import { parseArgs } from 'node:util';
import { loadConfig } from './src/config.js';
import { createAnlikSource } from './src/sources/anlik.js';
import { createStore } from './src/store.js';
import { createCollector } from './src/collector.js';
import { createApp } from './src/app.js';

const USAGE = `Usage: node server.js [--config path/to/config.json]

Environment variables (override config file):
  CONFIG_PATH          Optional JSON config file path
  HOST                 Bind address (default: 127.0.0.1)
  PORT                 Listen port (default: 8787)
  POLL_INTERVAL_MS     Upstream poll interval in ms, >= 1000 (default: 3000)
  STALE_AFTER_MS       Quote staleness threshold in ms, >= 1000 (default: 60000)
  DB_PATH              SQLite database path (default: ./data/prices.sqlite)
  API_KEY              Optional shared secret for REST/WS auth
  PRICE_MULTIPLIER     Default multiplicative factor > 0 (default: 1.0)
  SYMBOL_MULTIPLIERS   Per-symbol overrides: JSON object or SYM=1.005,SYM2=1.002
  ANLIK_URL            Override upstream Anlik JSON endpoint`;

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

  const source = createAnlikSource({ url: config.anlikUrl });
  const store = createStore(config.dbPath);
  const collector = createCollector({
    source,
    store,
    multiplier: config.multiplier,
    symbolMultipliers: config.symbolMultipliers,
    pollIntervalMs: config.pollIntervalMs,
    staleAfterMs: config.staleAfterMs,
    onError: error => {
      console.error(`[collector] ${error?.message || 'Unknown error'}`);
    },
  });
  const app = createApp({ collector, store, apiKey: config.apiKey });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down...`);
    try {
      await collector.stop();
      await app.close();
      store.close();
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
    `[server] Listening on http://${host}:${port} (source=${source.name}, poll=${config.pollIntervalMs}ms, multiplier=${config.multiplier}, overrides=${overrideCount}, auth=${config.apiKey ? 'enabled' : 'disabled'}, db=${config.dbPath})`,
  );

  void collector.start();
}

main().catch(error => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
