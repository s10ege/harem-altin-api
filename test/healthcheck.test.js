import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createCollector } from '../src/collector.js';
import { createApp } from '../src/app.js';
import { resolveHealthTarget, checkHealth } from '../healthcheck.js';

function makeSnapshot(fetchedAtMs) {
  return {
    source: 'doviz',
    upstreamSource: 'Doviz/Harem',
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    fetchedAtMs,
    items: [
      {
        symbol: 'GRAM',
        buy: 6052.82,
        sell: 6144.97,
        percent: -0.31,
        raw: { alis: '6.052,82', satis: '6.144,97', zaman: '12:00:00', percent: '-0.31' },
        providerTimestamp: new Date(fetchedAtMs - 1000).toISOString(),
        providerTimestampMs: fetchedAtMs - 1000,
        providerTimestampRaw: '12:00:00',
      },
    ],
  };
}

function runHealthcheckCli(env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, ['healthcheck.js'], {
      cwd: new URL('..', import.meta.url),
      env: { PATH: process.env.PATH, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', rejectPromise);
    child.on('close', (code, signal) => {
      resolvePromise({ code, signal, stdout, stderr });
    });
  });
}

test('resolveHealthTarget reads defaults, wildcard hosts, CONFIG_PATH, and env overrides', async t => {
  assert.deepEqual(await resolveHealthTarget({}), {
    url: 'http://127.0.0.1:8787/health',
    apiKey: '',
  });

  assert.deepEqual(await resolveHealthTarget({ HOST: '0.0.0.0', PORT: '9000', API_KEY: 'secret-key' }), {
    url: 'http://127.0.0.1:9000/health',
    apiKey: 'secret-key',
  });

  assert.deepEqual(await resolveHealthTarget({ HOST: '::', PORT: '8787' }), {
    url: 'http://127.0.0.1:8787/health',
    apiKey: '',
  });

  assert.deepEqual(await resolveHealthTarget({ HOST: '::1', PORT: '8787' }), {
    url: 'http://[::1]:8787/health',
    apiKey: '',
  });

  const dir = await mkdtemp(join(tmpdir(), 'harem-healthcheck-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'config.json');
  await writeFile(configPath, JSON.stringify({ host: '127.0.0.1', port: 9123, apiKey: 'file-key' }));

  assert.deepEqual(await resolveHealthTarget({ CONFIG_PATH: configPath }), {
    url: 'http://127.0.0.1:9123/health',
    apiKey: 'file-key',
  });

  assert.deepEqual(await resolveHealthTarget({ CONFIG_PATH: configPath, HOST: '0.0.0.0', PORT: '8787', API_KEY: '  ' }), {
    url: 'http://127.0.0.1:8787/health',
    apiKey: 'file-key',
  });

  assert.deepEqual(await resolveHealthTarget({ CONFIG_PATH: configPath, API_KEY: 'env-key' }), {
    url: 'http://127.0.0.1:9123/health',
    apiKey: 'env-key',
  });
});

test('healthcheck works without API_KEY and with API_KEY from env without exposing the key on argv', async t => {
  let nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
  const collector = createCollector({
    sources: [{ name: 'doviz', fetchSnapshot: async () => makeSnapshot(nowMs) }],
    now: () => nowMs,
  });

  const openApp = createApp({ collector });
  const openAddr = await openApp.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => openApp.close());

  const protectedApp = createApp({ collector, apiKey: 'top-secret-token' });
  const protectedAddr = await protectedApp.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => protectedApp.close());

  // Before first snapshot: /health returns 503 for both open and key-protected apps.
  assert.equal(await checkHealth({ env: { PORT: String(openAddr.port) } }), false);
  const preOpen = await runHealthcheckCli({ HOST: '0.0.0.0', PORT: String(openAddr.port) });
  assert.equal(preOpen.code, 1);

  const preProtected = await runHealthcheckCli({
    HOST: '0.0.0.0',
    PORT: String(protectedAddr.port),
    API_KEY: 'top-secret-token',
  });
  assert.equal(preProtected.code, 1);

  // Populate first snapshot.
  await collector.pollOnce();

  // Open app becomes healthy.
  assert.equal(await checkHealth({ env: { PORT: String(openAddr.port) } }), true);
  const postOpen = await runHealthcheckCli({ HOST: '0.0.0.0', PORT: String(openAddr.port) });
  assert.equal(postOpen.code, 0);

  // Protected app remains closed without key (401 -> exit 1).
  const missingKey = await runHealthcheckCli({ HOST: '0.0.0.0', PORT: String(protectedAddr.port) });
  assert.equal(missingKey.code, 1);

  // Protected app passes with key in env (200 -> exit 0) and prints no secret.
  const withKey = await runHealthcheckCli({
    HOST: '0.0.0.0',
    PORT: String(protectedAddr.port),
    API_KEY: 'top-secret-token',
  });
  assert.equal(withKey.code, 0);
  assert.equal(withKey.stdout, '');
  assert.equal(withKey.stderr, '');

  // After the 5-minute freshness limit passes, /health still returns 200 with stale=true.
  nowMs += 6 * 60 * 1000;
  assert.equal(collector.getHealth().stale, true);
  assert.equal(await checkHealth({
    env: { HOST: '0.0.0.0', PORT: String(protectedAddr.port), API_KEY: 'top-secret-token' },
  }), true);
});
