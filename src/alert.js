export const ALERT_AFTER_MS = 10 * 60 * 1000;
export const ALERT_CHECK_INTERVAL_MS = 30 * 1000;
export const ALERT_TITLE = 'Harem Altin API: Quote Alert';
const LEGACY_TITLE = 'Harem Altin API: Quotes are Stale or on a Fallback Source';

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
  if (reasons.has('fallback')) {
    parts.push(`Serving Quotes from Fallback Source \`${health.source}\`; primary Source problem: ${health.primaryError ?? 'unknown'}.`);
  }
  if (reasons.has('stale')) {
    parts.push(`Quotes are Stale (last fetch ${health.fetchedAt ?? 'never'}, last error: ${health.lastError ?? 'none'}).`);
  }
  if (reasons.has('deviation')) {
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
      ? '[alert] Disabled: both GITHUB_TOKEN and GITHUB_REPO are required'
      : '[alert] Disabled: set GITHUB_TOKEN and GITHUB_REPO to open a GitHub issue when Quotes stay Stale or on a Fallback Source');
    return { enabled, start() {}, stop() {}, tick: async () => {} };
  }
  validateRepo(repo);

  const reasons = new Map();
  let reportedReasons = '';
  let openIssue = null;
  let staleIssue = false;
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
    if (adopted) return;
    const issues = await github('GET', '/issues?state=open&per_page=100');
    const issue = issues.find(issue => !issue.pull_request
      && [ALERT_TITLE, LEGACY_TITLE].includes(issue.title));
    openIssue = issue?.number ?? null;
    staleIssue = Boolean(issue && (/^stale: since /m.test(issue.body ?? '')
      || (issue.title === LEGACY_TITLE && /Quotes are Stale/.test(issue.body ?? ''))));
    adopted = true;
  }

  async function evaluate() {
    const health = collector.getHealth();
    const nowMs = now();
    await adoptExistingIssue();
    const opinion = health.secondOpinion;
    if (opinion?.deviating === true) deviationEvidence = opinion;
    const active = {
      fallback: health.fallback,
      stale: health.stale && (!opinion?.marketClosed || staleIssue),
      // Losing the comparison cannot open an issue, but an existing deviation
      // issue waits for agreement rather than treating an unreadable page as recovery.
      deviation: opinion?.deviating === true || (opinion?.deviating === null
        && openIssue !== null && reasons.has('deviation')),
    };
    for (const [reason, present] of Object.entries(active)) {
      if (!present) reasons.delete(reason);
      else if (!reasons.has(reason)) reasons.set(reason, nowMs);
    }

    if (reasons.size > 0) {
      if (![...reasons.values()].some(since => nowMs - since > alertAfterMs)) return;
      const signature = [...reasons.keys()].join(',');
      const body = `Quote alert reasons:\n\n${[...reasons].map(([reason, since]) => `${reason}: since ${new Date(since).toISOString()}`).join('\n')}\n\n${describeProblem(health, reasons, deviationEvidence)}\n\nThis issue closes automatically when no alert reason remains.`;
      if (openIssue !== null) {
        if (reportedReasons !== signature) {
          await github('PATCH', `/issues/${openIssue}`, { title: ALERT_TITLE, body });
          reportedReasons = signature;
          staleIssue = reasons.has('stale');
        }
        return;
      }
      const issue = await github('POST', '/issues', {
        title: ALERT_TITLE,
        body,
      });
      openIssue = issue.number;
      reportedReasons = signature;
      staleIssue = reasons.has('stale');
      log(`[alert] Opened issue #${openIssue}`);
      return;
    }

    if (openIssue === null) return;
    const number = openIssue;
    await github('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' });
    openIssue = null;
    staleIssue = false;
    reportedReasons = '';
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
