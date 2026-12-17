export const ALERT_AFTER_MS = 10 * 60 * 1000;
export const ALERT_CHECK_INTERVAL_MS = 30 * 1000;
export const ALERT_TITLE = 'Harem Altin API: Quotes are Stale or on a Fallback Source';

const API_BASE = 'https://api.github.com';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function validateRepo(repo) {
  if (!REPO_RE.test(repo)) {
    throw new Error('Invalid GitHub repo: must look like "owner/name"');
  }
  return repo;
}

function describeProblem(health) {
  const parts = [];
  if (health.fallback) {
    parts.push(`Serving Quotes from Fallback Source \`${health.source}\`; primary Source problem: ${health.primaryError ?? 'unknown'}.`);
  }
  if (health.stale) {
    parts.push(`Quotes are Stale (last fetch ${health.fetchedAt ?? 'never'}, last error: ${health.lastError ?? 'none'}).`);
  }
  return parts.join('\n');
}

// Opens one GitHub issue once the service has been on a Fallback Source or Stale for longer than
// alertAfterMs, and closes it again when Quotes recover. Without a token or repo it does nothing.
export function createAlert({
  collector,
  token = '',
  repo = '',
  alertAfterMs = ALERT_AFTER_MS,
  checkIntervalMs = ALERT_CHECK_INTERVAL_MS,
  fetchImpl = fetch,
  now = Date.now,
  onError = () => {},
  log = () => {},
} = {}) {
  const enabled = Boolean(token && repo);
  if (!enabled) {
    log(token || repo
      ? '[alert] Disabled: both GITHUB_TOKEN and GITHUB_REPO are required'
      : '[alert] Disabled: set GITHUB_TOKEN and GITHUB_REPO to open a GitHub issue when Quotes stay Stale or on a Fallback Source');
    return { enabled, start() {}, stop() {}, tick: async () => {} };
  }
  validateRepo(repo);

  let problemSinceMs = null;
  let openIssue = null;
  let adopted = false;
  let timer = null;
  let running = false;
  let inFlight = null;

  async function github(method, path, body) {
    const response = await fetchImpl(`${API_BASE}/repos/${repo}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'harem-altin-api',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      await response.body?.cancel?.();
      throw new Error(`GitHub API ${method} ${path} failed (HTTP ${response.status})`);
    }
    return response.json();
  }

  // After a restart an issue from the previous run may still be open: reuse it instead of opening a duplicate.
  async function adoptExistingIssue() {
    if (adopted) return;
    const issues = await github('GET', '/issues?state=open&per_page=100');
    openIssue = issues.find(issue => !issue.pull_request && issue.title === ALERT_TITLE)?.number ?? null;
    adopted = true;
  }

  async function evaluate() {
    const health = collector.getHealth();
    const nowMs = now();
    const problem = health.fallback || health.stale;

    if (problem) {
      problemSinceMs ??= nowMs;
      if (nowMs - problemSinceMs <= alertAfterMs) return;
      await adoptExistingIssue();
      if (openIssue !== null) return;
      const minutes = Math.floor((nowMs - problemSinceMs) / 60000);
      const issue = await github('POST', '/issues', {
        title: ALERT_TITLE,
        body: `Quotes have been Stale or on a Fallback Source for more than ${minutes} minutes (since ${new Date(problemSinceMs).toISOString()}).\n\n${describeProblem(health)}\n\nThis issue closes automatically when Quotes recover.`,
      });
      openIssue = issue.number;
      log(`[alert] Opened issue #${openIssue}`);
      return;
    }

    problemSinceMs = null;
    await adoptExistingIssue();
    if (openIssue === null) return;
    const number = openIssue;
    await github('POST', `/issues/${number}/comments`, {
      body: `Quotes recovered: serving fresh Quotes from Source \`${health.source}\` again.`,
    });
    await github('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' });
    openIssue = null;
    log(`[alert] Closed issue #${number}`);
  }

  function tick() {
    inFlight ??= evaluate()
      .catch(onError)
      .finally(() => { inFlight = null; });
    return inFlight;
  }

  function schedule() {
    if (!running) return;
    timer = setTimeout(async () => {
      timer = null;
      await tick();
      schedule();
    }, checkIntervalMs);
  }

  function start() {
    if (running) return;
    running = true;
    log(`[alert] Enabled: issues in ${repo} after ${Math.round(alertAfterMs / 60000)} minutes on a Fallback Source or Stale`);
    schedule();
  }

  async function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    await inFlight;
  }

  return { enabled, start, stop, tick };
}
