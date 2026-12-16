import { parseArgs } from 'node:util';
import { loadKey, prices, history, stream, redact } from './client.js';

const usage = `Usage:
  node cli.js prices [--source harem] [--symbols "HAS ALTIN,USD/TL"]
  node cli.js history --symbol "HAS ALTIN" --from YYYY-MM-DD --to YYYY-MM-DD [--period 1d|1h]
  node cli.js stream [--source harem] [--duration SECONDS]

REST output is JSON; stream output is one complete price array per line.
Without --duration, stream runs until Ctrl-C. Errors go to stderr.`;
let key;
try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    source: { type: 'string' }, symbols: { type: 'string' }, symbol: { type: 'string' },
    from: { type: 'string' }, to: { type: 'string' }, period: { type: 'string' },
    duration: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); }
  else {
    const command = positionals[0];
    const allowed = { prices: ['source', 'symbols'], history: ['symbol', 'from', 'to', 'period'], stream: ['source', 'duration'] };
    if (positionals.length !== 1 || !allowed[command]) throw new Error(usage);
    if (Object.keys(values).some(name => !allowed[command].includes(name))) throw new Error('Option does not apply to this command');
    const options = { ...values };
    if (options.symbols !== undefined) {
      options.symbols = options.symbols.split(',').map(s => s.trim());
      if (options.symbols.some(s => !s)) throw new Error('Provide nonempty symbol names');
    }
    if (command === 'history') {
      const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
      if (!options.symbol?.trim() || /[,\*]/.test(options.symbol)) throw new Error('History requires one symbol');
      if (!validDate(options.from) || !validDate(options.to) || options.from > options.to ||
        (Date.parse(options.to) - Date.parse(options.from)) / 86400000 > 6) throw new Error('History requires a valid window of at most seven inclusive days');
      if (options.period && !['1d', '1h'].includes(options.period)) throw new Error('Period must be 1d or 1h');
    }
    if (options.duration !== undefined) {
      options.duration = Number(options.duration);
      if (!Number.isFinite(options.duration) || options.duration <= 0 || options.duration > 300) throw new Error('Duration must be greater than zero and at most 300 seconds');
    }
    key = await loadKey();
    options.key = key;
    const emit = data => console.log(redact(JSON.stringify(data), key));
    if (command === 'stream') {
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try { await stream({ ...options, signal: controller.signal, emit }); }
      finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
    } else emit(await (command === 'prices' ? prices(options) : history(options)));
  }
} catch (error) {
  // parseArgs can include supplied option text. Suppress it until the key is known.
  console.error(redact(error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid command arguments; run with --help' : error.message, key));
  process.exitCode = 1;
}
