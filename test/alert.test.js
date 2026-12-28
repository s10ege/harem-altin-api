import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlert, ALERT_TITLE } from '../src/alert.js';

const MIN = 60_000;

function mockGithub({ existing = [] } = {}) {
  const calls = [];
  let nextNumber = 41;
  const impl = async (url, init) => {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, pathname, body, auth: init.headers.Authorization });
    const json = data => ({ ok: true, status: 200, json: async () => data });
    if (init.method === 'GET') return json(existing);
    if (init.method === 'POST' && pathname.endsWith('/issues')) return json({ number: nextNumber++ });
    return json({});
  };
  return { calls, impl };
}

function setup({ existing, health } = {}) {
  const clock = { nowMs: Date.parse('2026-12-17T12:00:00.000Z') };
  const state = { health: { fallback: false, stale: false, source: 'anlik', ...health } };
  const github = mockGithub({ existing });
  const logs = [];
  const errors = [];
  const alert = createAlert({
    collector: { getHealth: () => state.health },
    token: 'ghp_test',
    repo: 'owner/repo',
    fetchImpl: github.impl,
    now: () => clock.nowMs,
    log: m => logs.push(m),
    onError: e => errors.push(e.message),
  });
  return { clock, state, github, logs, errors, alert };
}

const writes = calls => calls.filter(c => c.method !== 'GET').map(c => `${c.method} ${c.pathname}`);

test('opens one issue after more than 10 minutes on a Fallback Source and closes it on recovery', async () => {
  const { clock, state, github, alert } = setup();

  await alert.tick();
  state.health = { fallback: true, stale: false, source: 'doviz', primaryError: 'Anlik down' };
  await alert.tick();
  clock.nowMs += 10 * MIN;
  await alert.tick();
  assert.deepEqual(writes(github.calls), [], 'exactly 10 minutes is not yet more than 10');

  clock.nowMs += 1000;
  await alert.tick();
  assert.deepEqual(writes(github.calls), ['POST /repos/owner/repo/issues']);
  const open = github.calls.find(c => c.method === 'POST');
  assert.equal(open.body.title, ALERT_TITLE);
  assert.match(open.body.body, /Fallback Source `doviz`/);
  assert.match(open.body.body, /Anlik down/);
  assert.equal(open.auth, 'Bearer ghp_test');

  clock.nowMs += 5 * MIN;
  await alert.tick();
  assert.equal(writes(github.calls).length, 1, 'no duplicate issue while the problem continues');

  state.health = { fallback: false, stale: false, source: 'anlik' };
  await alert.tick();
  assert.deepEqual(writes(github.calls), [
    'POST /repos/owner/repo/issues',
    'PATCH /repos/owner/repo/issues/41',
  ]);
  assert.deepEqual(github.calls.at(-1).body, { state: 'closed', state_reason: 'completed' });

  await alert.tick();
  assert.equal(writes(github.calls).length, 2, 'nothing more once closed');
});

test('Stale Quotes alert the same way, and a recovery before 10 minutes opens nothing', async () => {
  const { clock, state, github, alert } = setup();

  state.health = { fallback: false, stale: true, source: 'anlik', lastError: 'boom' };
  await alert.tick();
  clock.nowMs += 9 * MIN;
  await alert.tick();
  state.health = { fallback: false, stale: false, source: 'anlik' };
  await alert.tick();
  assert.deepEqual(writes(github.calls), []);

  // The clock restarts after a recovery
  state.health = { fallback: false, stale: true, source: 'anlik', lastError: 'boom' };
  await alert.tick();
  clock.nowMs += 9 * MIN;
  await alert.tick();
  assert.deepEqual(writes(github.calls), []);
  clock.nowMs += 2 * MIN;
  await alert.tick();
  assert.deepEqual(writes(github.calls), ['POST /repos/owner/repo/issues']);
  assert.match(github.calls.at(-1).body.body, /Stale/);
});

test('an issue left open by a previous run is reused and closed, not duplicated', async () => {
  const existing = [
    { number: 7, title: 'Something else' },
    { number: 8, title: ALERT_TITLE, pull_request: {} },
    { number: 9, title: ALERT_TITLE },
  ];
  const { clock, state, github, alert } = setup({ existing, health: { fallback: true, source: 'doviz' } });

  await alert.tick();
  clock.nowMs += 11 * MIN;
  await alert.tick();
  assert.deepEqual(writes(github.calls), ['PATCH /repos/owner/repo/issues/9']);

  state.health = { fallback: false, stale: false, source: 'anlik' };
  await alert.tick();
  assert.deepEqual(writes(github.calls), [
    'PATCH /repos/owner/repo/issues/9',
    'PATCH /repos/owner/repo/issues/9',
  ]);
  assert.equal(github.calls.at(-1).body.state, 'closed');
});

test('Stale and Fallback have independent ten-minute delays', async () => {
  const { clock, state, github, alert } = setup({ health: { stale: true } });
  await alert.tick();
  clock.nowMs += 9 * MIN;
  state.health = { stale: false, fallback: true, source: 'anlik' };
  await alert.tick();
  clock.nowMs += 2 * MIN;
  await alert.tick();
  assert.deepEqual(writes(github.calls), []);
  clock.nowMs += 9 * MIN;
  await alert.tick();
  assert.equal(github.calls.at(-1).method, 'POST');
});

test('closed-market proof only suppresses Stale, never Fallback', async () => {
  const { clock, github, alert } = setup({ health: {
    stale: true, fallback: true, source: 'anlik', secondOpinion: { marketClosed: true, deviating: false },
  } });
  await alert.tick();
  clock.nowMs += 11 * MIN;
  await alert.tick();
  const body = github.calls.at(-1).body.body;
  assert.match(body, /fallback: since/);
  assert.doesNotMatch(body, /stale: since/);
});

test('a legacy alert issue is reused after restart', async () => {
  const { github, alert } = setup({ existing: [{ number: 12, title: 'Harem Altin API: Quotes are Stale or on a Fallback Source' }] });
  await alert.tick();
  assert.deepEqual(writes(github.calls), ['PATCH /repos/owner/repo/issues/12']);
  assert.equal(github.calls.at(-1).body.state, 'closed');
});

test('one issue stays open while another reason remains, without borrowing its elapsed time', async () => {
  const { clock, state, github, alert } = setup({ health: { stale: true } });
  await alert.tick();
  clock.nowMs += 11 * MIN;
  await alert.tick();
  state.health = { stale: false, fallback: true, source: 'anlik' };
  await alert.tick();
  assert.equal(writes(github.calls).length, 1);
  clock.nowMs += 11 * MIN;
  await alert.tick();
  assert.equal(github.calls.at(-1).body.state, undefined, 'existing issue is updated, not closed or duplicated');
  assert.match(github.calls.at(-1).body.body, /fallback: since/);
  state.health = { stale: false, fallback: false };
  await alert.tick();
  assert.equal(github.calls.at(-1).body.state, 'closed');
});

test('a failing GitHub call is reported and retried on the next check', async () => {
  const clock = { nowMs: Date.parse('2026-12-17T12:00:00.000Z') };
  let failing = true;
  const calls = [];
  const errors = [];
  const alert = createAlert({
    collector: { getHealth: () => ({ fallback: true, stale: false, source: 'doviz' }) },
    token: 'ghp_test',
    repo: 'owner/repo',
    fetchImpl: async (url, init) => {
      calls.push(init.method);
      if (init.method === 'GET') return { ok: true, json: async () => [] };
      if (failing) return { ok: false, status: 403, body: null };
      return { ok: true, json: async () => ({ number: 1 }) };
    },
    now: () => clock.nowMs,
    onError: e => errors.push(e.message),
  });

  await alert.tick();
  clock.nowMs += 11 * MIN;
  await alert.tick();
  assert.deepEqual(errors, ['GitHub API POST /issues failed (HTTP 403)']);

  failing = false;
  await alert.tick();
  assert.equal(errors.length, 1);
  assert.deepEqual(calls.filter(m => m === 'POST'), ['POST', 'POST']);
});

test('without a token or repo the alert is disabled with a log line and never calls GitHub', async () => {
  for (const [token, repo, pattern] of [['', '', /Disabled: set GITHUB_TOKEN and GITHUB_REPO/], ['ghp_test', '', /both GITHUB_TOKEN and GITHUB_REPO/]]) {
    const logs = [];
    const alert = createAlert({
      collector: { getHealth: () => ({ fallback: true, stale: true }) },
      token,
      repo,
      fetchImpl: () => { throw new Error('must not be called'); },
      log: m => logs.push(m),
    });
    assert.equal(alert.enabled, false);
    alert.start();
    await alert.tick();
    await alert.stop();
    assert.match(logs[0], pattern);
  }
});

test('a malformed repo is rejected', () => {
  assert.throws(() => createAlert({ collector: {}, token: 'x', repo: 'not-a-repo' }), /owner\/name/);
});

test('stillness cannot close an issue already opened for Stale quotes', async () => {
  const { clock, state, github, alert } = setup({ health: { stale: true } });
  await alert.tick();
  clock.nowMs += 11 * MIN;
  await alert.tick();
  state.health.secondOpinion = { marketClosed: true, deviating: false };
  await alert.tick();
  assert.equal(writes(github.calls).length, 1, 'stillness keeps the existing stale issue open');
  state.health.stale = false;
  await alert.tick();
  assert.equal(github.calls.at(-1).body.state, 'closed', 'fresh quotes clear the stale reason');
});

test('stillness cannot close an adopted stale issue after restart', async () => {
  const { state, github, alert } = setup({
    existing: [{ number: 15, title: ALERT_TITLE, body: 'stale: since 2026-12-17T10:00:00Z' }],
    health: { stale: true, secondOpinion: { marketClosed: true, deviating: false } },
  });
  await alert.tick();
  assert.deepEqual(writes(github.calls), []);
  state.health.stale = false;
  await alert.tick();
  assert.equal(github.calls.at(-1).body.state, 'closed');
});
