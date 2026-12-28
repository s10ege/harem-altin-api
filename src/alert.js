export const ALERT_AFTER_MS = 10 * 60 * 1000;
export const ALERT_CHECK_INTERVAL_MS = 30 * 1000;
export const ALERT_TITLE = 'Harem Altin API: Quote Alert';

const API_BASE = 'https://api.github.com';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function validateRepo(repo) {
  if (!REPO_RE.test(repo)) {
    throw new Error('Invalid GitHub repo: must look like "owner/name"');
  }
  return repo;
}

function describeProblem(health, reasons, deviationEvidence) {
  const parts = [];
  if (reasons.includes('fallback')) {
    parts.push(`Serving Quotes from Fallback Source \`${health.source}\`; primary Source problem: ${health.primaryError ?? 'unknown'}.`);
  }
  if (reasons.includes('stale')) {
    parts.push(`Quotes are Stale (last fetch ${health.fetchedAt ?? 'never'}, last error: ${health.lastError ?? 'none'}).`);
  }
  if (reasons.includes('deviation') && !deviationEvidence) {
    parts.push('GRAM differed by more than 0.5% of Doviz before a restart; no new comparison is available yet.');
  } else if (reasons.includes('deviation')) {
    const { quote, doviz } = deviationEvidence;
    parts.push(`GRAM differs by more than 0.5% of Doviz (buy compared with buy, sell with sell, before multipliers).\n`
      + `doviz.com: buy ${doviz.buy}, sell ${doviz.sell}; Quote time ${doviz.providerTimestamp ?? 'unknown'}, read ${doviz.fetchedAt}.\n`
      + `canlialtinfiyatlari.com: buy ${quote.buy}, sell ${quote.sell}; page clock ${quote.providerTimestampRaw} (date not published), read ${quote.fetchedAt}.`);
  }
  return parts.join('\n');
}

// Each reason has its own delay; all reasons share one issue.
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
      ? '[alert] Disabled, with second-opinion requests: both GITHUB_TOKEN and GITHUB_REPO are required'
      : '[alert] Disabled: set GITHUB_TOKEN and GITHUB_REPO to open a GitHub issue when Quotes stay Stale, on a Fallback Source or with GRAM deviation; second-opinion requests are off too');
    return { enabled, start() {}, stop() {}, tick: async () => {} };
  }
  validateRepo(repo);

  const reasons = new Map();
  let reportedReasons = [];
  let openIssue = null;
  let deviationEvidence = null;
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
    const issues = await github('GET', '/issues?state=open&per_page=100');
    const issue = issues.find(issue => !issue.pull_request && issue.title === ALERT_TITLE);
    openIssue = issue?.number ?? null;
    for (const [, reason, since] of (issue?.body ?? '').matchAll(/^(fallback|stale|deviation): since (\d{4}-\d\d-\d\dT[\d:.]+Z)$/gm)) {
      reportedReasons.push(reason);
      reasons.set(reason, Date.parse(since));
    }
    adopted = true;
  }

  function trackReasons(health, nowMs) {
    const opinion = health.secondOpinion;
    const active = {
      fallback: health.fallback,
      stale: health.stale && !(opinion?.marketClosed && health.upstreamOk),
      // Losing the comparison cannot open an issue, but an existing deviation
      // issue waits for agreement rather than treating an unreadable page as recovery.
      deviation: opinion?.deviating === true || (opinion?.deviating === null
        && reportedReasons.includes('deviation') && reasons.has('deviation')),
    };
    for (const [reason, present] of Object.entries(active)) {
      if (!present) reasons.delete(reason);
      else if (!reasons.has(reason)) reasons.set(reason, nowMs);
    }
    return Object.keys(active).filter(reason => nowMs - reasons.get(reason) > alertAfterMs);
  }

  async function evaluate() {
    const health = collector.getHealth();
    const nowMs = now();
    if (health.secondOpinion?.deviating === true) deviationEvidence = health.secondOpinion;
    let mature = trackReasons(health, nowMs);
    if (!adopted) {
      await adoptExistingIssue();
      mature = trackReasons(health, nowMs);
    }

    if (mature.length > 0) {
      if (openIssue !== null && mature.join() === reportedReasons.join()) return;
      const body = `Quote alert reasons:\n\n${mature.map(reason => `${reason}: since ${new Date(reasons.get(reason)).toISOString()}`).join('\n')}\n\n${describeProblem(health, mature, deviationEvidence)}\n\nThis issue closes automatically when no alert reason remains.`;
      if (openIssue !== null) {
        await github('PATCH', `/issues/${openIssue}`, { body });
        reportedReasons = mature;
        return;
      }
      const issue = await github('POST', '/issues', {
        title: ALERT_TITLE,
        body,
      });
      openIssue = issue.number;
      reportedReasons = mature;
      log(`[alert] Opened issue #${openIssue}`);
      return;
    }

    if (openIssue === null) return;
    const number = openIssue;
    await github('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' });
    openIssue = null;
    reportedReasons = [];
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
    log(`[alert] Enabled: issues in ${repo} after ${Math.round(alertAfterMs / 60000)} minutes Stale, on a Fallback Source or with GRAM deviation`);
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
