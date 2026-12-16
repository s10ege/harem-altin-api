# Self-Hosted Harem Gold-Price API

A lightweight, self-hosted Node.js service designed for `home-vps` (headless low-power Linux VM). One central collector polls the public Anlik Altin Fiyatlari feed (which mirrors Harem Altin prices without an API key or browser), applies an optional configurable price multiplier (default + per-symbol overrides), records price ticks into a local SQLite database, and serves clean REST and WebSocket endpoints for your own apps.

Requires Node.js 22.13 or newer (uses built-in `fetch` and `node:sqlite`, plus `ws` as the sole npm dependency).

## Quick start

```sh
npm ci
npm test
node server.js
```

By default the server binds to `127.0.0.1:8787`, polls Anlik every `3000` ms, stores history in `./data/prices.sqlite`, uses a `1.0` passthrough multiplier, and requires no authentication (private loopback bind).

## Configuration

Copy `config.example.json` to `config.json` (gitignored) and pass `--config config.json` or `CONFIG_PATH=config.json`. Environment variables override config file values.

| Env var | JSON key | Default | Notes |
| --- | --- | --- | --- |
| `CONFIG_PATH` | - | unset | Path to optional JSON config file (or pass `--config <path>`) |
| `HOST` | `host` | `127.0.0.1` | Bind address; set to loopback or your Tailscale IP on `home-vps` |
| `PORT` | `port` | `8787` | Listen port (`0` selects an ephemeral port) |
| `POLL_INTERVAL_MS` | `pollIntervalMs` | `3000` | Upstream poll interval in ms (minimum `1000` to respect the feed's 1s cache) |
| `DB_PATH` | `dbPath` | `./data/prices.sqlite` | SQLite database file path (parent directory is created automatically) |
| `API_KEY` | `apiKey` | `""` | Optional shared secret; when set, REST requires `Authorization: Bearer <key>`, and WS `/stream` also accepts `?token=<key>` (for clients that cannot set headers) |
| `PRICE_MULTIPLIER` | `multiplier` | `1.0` | Default multiplicative factor (`> 0`) applied to both `buy` and `sell` |
| `SYMBOL_MULTIPLIERS` | `symbolMultipliers` | `{}` | Optional per-symbol overrides (`> 0`), as a JSON object, e.g. `{"CEYREK":1.008,"GRAM":1.004}` |

### Calibration multiplier (bars vs coins)

Because gold products scale off the same underlying metal value, `PRICE_MULTIPLIER` applies multiplicatively to both `buy` and `sell` (for example, `1.004724` nudges a `6350` reading to `6380`). Coins often carry a slightly different premium than bars, so `SYMBOL_MULTIPLIERS` lets you override individual symbols (e.g. `CEYREK`, `CEYREK_ESKI`, `YARIM`, `ATA`).

Every response and history row always retains both the adjusted values (`buy`, `sell`) and the lossless raw upstream values (`rawBuy`, `rawSell`, `raw`), along with the effective `multiplier`, so you can compare and tune factors at any time.

## Endpoints

- `GET /prices` - Latest snapshot across all instruments, including per-symbol `buy`, `sell`, `rawBuy`, `rawSell`, `multiplier`, `percent`, lossless `raw`, `providerTimestamp` (resolved from Europe/Istanbul UTC+3), `providerTimestampRaw`, `ageMs`, and `stale` (no update for more than 60 s). Returns `503` only before the first upstream snapshot arrives; if upstream later fails, keeps serving the last-known snapshot with `stale: true`, `upstreamOk: false`, and `lastError`.
- `GET /prices/:symbol` - Single instrument view (case-insensitive symbol lookup) with top-level `stale` reflecting both symbol and feed freshness.
- `GET /history?symbol=&from=&to=&limit=` - Reads accumulated ticks from the local SQLite database. `symbol` is optional (omit for all symbols) and case-insensitive. `from` and `to` accept `YYYY-MM-DD` (UTC day bounds) or ISO-8601 timestamps with timezone. `limit` defaults to `1000` (max `10000`). Returns the most recent `limit` ticks in the range, ordered oldest to newest, with `truncated: true` when older ticks in the range were left out (narrow `from`/`to` to reach them). Ticks are appended whenever a symbol's quote or provider timestamp changes. History accumulates continuously with no pruning: at the default 3s polling, expect roughly 150-200 MB/day (live feed changes ~20 symbols per poll even in quiet hours; only weekends are much quieter). A retention/pruning cap is possible future configuration.
- `GET /health` - Lightweight liveness/readiness status (`200` once a snapshot is loaded, `503` before initial snapshot). When `API_KEY` is set, `/health` requires the key too (`401` without it), so health checkers must send it.
- `WS /stream` - Pushes `{ "type": "snapshot", ... }` JSON frames immediately on connect and on each collector update (including transitions to stale/degraded state).

## Architecture and source seam

- `src/sources/anlik.js` - Implements the upstream source contract (`{ name, fetchSnapshot(signal) }`), decimal-dot parsing (distinct from Turkish thousands-dot formatting), and Europe/Istanbul timestamp resolution (both `HH:MM:SS` with midnight rollover and `DD-MM-YYYY HH:MM:SS`). Future fallback sources (e.g. Altinkaynak or spot-derived estimates) plug into this same source interface.
- `src/multiplier.js` - Multiplier validation and math.
- `src/store.js` - Local SQLite history store (`node:sqlite`, WAL mode).
- `src/collector.js` - Single-flight polite polling loop with exponential backoff on upstream failures and dynamic staleness calculation.
- `src/app.js` & `server.js` - HTTP REST + WebSocket server and CLI entrypoint.

## Running on `home-vps`

Keep the service private by binding to `127.0.0.1` or your Tailscale IP (never `0.0.0.0` on a public interface). Expected memory footprint is roughly 50-80 MB RSS with no browser.

Direct run:

```sh
HOST=100.x.y.z PORT=8787 DB_PATH=/var/lib/harem-gold-api/prices.sqlite \
  PRICE_MULTIPLIER=1.0 SYMBOL_MULTIPLIERS='{"CEYREK":1.005}' \
  node server.js
```

### Systemd user unit (no root, e.g. `home-vps`)

Use `deploy/harem-gold-api.user.service` when you cannot install system-wide or Node comes from mise (no `/usr/bin/node`). It runs from `~/apps/harem-gold-api` and reads settings from `~/.config/harem-gold-api/env`. Node must be `>= 22.13` (for `node:sqlite`).

```sh
# 1. Put the code in place: clone on the host...
git clone https://github.com/s10ege/harem-altin-api-REA.git ~/apps/harem-gold-api
# ...or ship a ref from a laptop clone over ssh:
#   git archive --format=tar main | ssh home-vps 'mkdir -p ~/apps/harem-gold-api && tar -x -C ~/apps/harem-gold-api'

# 2. Install production dependencies with the Node the unit will run
( cd ~/apps/harem-gold-api && npm ci --omit=dev )

# 3. Create the mode-0600 env file (HOST is the host's Tailscale address)
mkdir -p -m 700 ~/.config/harem-gold-api
( umask 077 && cat > ~/.config/harem-gold-api/env <<EOF
HOST=100.x.y.z
PORT=8787
API_KEY=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
EOF
)

# 4. Install the user unit; edit ExecStart if `mise which node` gives another path
mkdir -p ~/.config/systemd/user
cp ~/apps/harem-gold-api/deploy/harem-gold-api.user.service ~/.config/systemd/user/harem-gold-api.service
systemctl --user daemon-reload

# 5. Keep it running after logout and start it at boot (needs root once)
sudo loginctl enable-linger "$USER"

systemctl --user enable --now harem-gold-api
systemctl --user status harem-gold-api
```

`DB_PATH` defaults to `./data/prices.sqlite`, under the unit's working directory.

### Systemd system unit (hosts with root)

`deploy/harem-gold-api.service` runs `/usr/bin/node`, which must be Node `>= 22.13` (for `node:sqlite`); a Node installed under a home directory (e.g. via mise) is not usable because the unit sets `ProtectHome=true`. It reads settings from `/etc/harem-gold-api/env`; to use a JSON config instead, follow the comment in the unit.

```sh
sudo git clone https://github.com/s10ege/harem-altin-api-REA.git /opt/harem-altin-api-REA
cd /opt/harem-altin-api-REA && sudo npm ci --omit=dev
sudo useradd --system --no-create-home --shell /usr/sbin/nologin harem-api
sudo mkdir -p /etc/harem-gold-api /var/lib/harem-gold-api
sudo install -m 600 /dev/null /etc/harem-gold-api/env
# Edit /etc/harem-gold-api/env: HOST=<Tailscale IP>, PORT=8787, API_KEY=<secret>, optional multipliers
sudo chown harem-api:harem-api /var/lib/harem-gold-api
sudo cp deploy/harem-gold-api.service /etc/systemd/system/harem-gold-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now harem-gold-api
sudo systemctl status harem-gold-api
```

## Fair use

This collector reads publicly broadcast market prices (`robots.txt` allows `/`) for personal use with a single-flight polite polling loop (default 3s, enforced minimum 1s matching the upstream `cache-control: max-age=1`), exponential backoff on errors, no login, and no parallel request floods.

---

> Historical scope: everything below documents the earlier Hasfiyat client research (`cli.js`). It is separate from the self-hosted gold-price API above, which does not use Hasfiyat.

# Hasfiyat API Investigation with REA

## Goal

This is a standalone personal project, unrelated to any other project. All code, findings, credentials, and dependencies will remain isolated in s10ege/harem-altin-api-REA.

Document Hasfiyat’s observable REST and WebSocket protocol, verify it against the deployed website, and produce a small working client. REST and WebSocket access already work with the trial key. The target is Hasfiyat’s service, including its Harem source.

## Investigation

1. Prepare credentials and tooling. Untrack .env, add ignore rules and a credential-free example, and document key rotation. Use REA’s CLI without changing shared agent configuration; record the exact version used.
2. Capture website behavior. Connect REA to the dedicated scraper browser on port 9223. Observe public pages and trial-accessible price screens, recording API requests, response shapes, WebSocket activity, and initiating scripts.
3. Analyze shipped JavaScript. Inspect captured bundles for endpoint candidates, authentication handling, source selection, parsing, and reconnection behavior. Distinguish static candidates from behavior confirmed by traffic.
4. Verify the protocol. Compare observed behavior with the OpenAPI definition. Check price lists, one exact symbol, a short history window, numeric formatting, authentication errors, and WebSocket snapshots. Analyze saved captures offline whenever possible.

## Deliverables

- A protocol report covering endpoints, parameters, authentication, schemas, freshness fields, errors, streaming behavior, and documentation discrepancies. Label findings as observed, inferred, or unverified.
- A minimal Node.js command-line client supporting prices, history, and stream. Load HASFIYAT_API_KEY from the environment or local .env; return JSON and never print credentials.
- Sanitized fixtures and reproduction instructions. Keep raw captures and downloaded website bundles outside Git.

## Verification and Limits

- Confirm REST responses match the documented fields and requested symbols.
- Confirm streaming uses complete price arrays, closes cleanly, and reconnects after a local interruption. Stop retrying authentication failures.
- Test parsing and failure handling with sanitized fixtures; use live requests only to verify integration.# Hasfiyat API Investigation with REA

## Goal

This is a standalone personal project, unrelated to any other project. All code, findings, credentials, and dependencies will remain isolated in s10ege/harem-altin-api-REA.

Document Hasfiyat’s observable REST and WebSocket protocol, verify it against the deployed website, and produce a small working client. REST and WebSocket access already work with the trial key. The target is Hasfiyat’s service, including its Harem source.

## Investigation

Prepare credentials and tooling. Untrack .env, add ignore rules and a credential-free example, and document key rotation. Use REA’s CLI without changing shared agent configuration; record the exact version used.

Capture website behavior. Connect REA to the dedicated scraper browser on port 9223. Observe public pages and trial-accessible price screens, recording API requests, response shapes, WebSocket activity, and initiating scripts.

Analyze shipped JavaScript. Inspect captured bundles for endpoint candidates, authentication handling, source selection, parsing, and reconnection behavior. Distinguish static candidates from behavior confirmed by traffic.

Verify the protocol. Compare observed behavior with the OpenAPI definition. Check price lists, one exact symbol, a short history window, numeric formatting, authentication errors, and WebSocket snapshots. Analyze saved captures offline whenever possible.

## Deliverables

A protocol report covering endpoints, parameters, authentication, schemas, freshness fields, errors, streaming behavior, and documentation discrepancies. Label findings as observed, inferred, or unverified.
A minimal Node.js command-line client supporting prices, history, and stream. Load HASFIYAT_API_KEY from the environment or local .env; return JSON and never print credentials.
Sanitized fixtures and reproduction instructions. Keep raw captures and downloaded website bundles outside Git.

## Verification and Limits

Confirm REST responses match the documented fields and requested symbols.
Confirm streaming uses complete price arrays, closes cleanly, and reconnects after a local interruption. Stop retrying authentication failures.
Test parsing and failure handling with sanitized fixtures; use live requests only to verify integration.
Cap investigation traffic at 100 REST requests and one concurrent WebSocket, with each capture limited to five minutes. Do not exhaust quotas or induce provider outages.
Deliver changes through a PR for review. No deployment or merge is included# Hasfiyat API Investigation with REA

## Goal and Project Boundary

This is a standalone personal project, unrelated to any other project. It will not modify, integrate with, or depend on other projects.

Document Hasfiyat’s observable REST and WebSocket protocol, verify it against the deployed website, and produce a small working client in s10ege/harem-altin-api-REA.

REST and WebSocket access already work with the trial key. The target is Hasfiyat’s service, including its Harem source.

## Investigation

Prepare credentials and tooling. Untrack .env, add ignore rules and a credential-free example, and document key rotation. Use REA’s CLI without changing shared agent configuration; record the exact version used.

Capture website behavior. Connect REA to the dedicated scraper browser on port 9223. Observe public pages and trial-accessible price screens, recording API requests, response shapes, WebSocket activity, and initiating scripts.

Analyze shipped JavaScript. Inspect captured bundles for endpoint candidates, authentication handling, source selection, parsing, and reconnection behavior. Distinguish static candidates from behavior confirmed by traffic.

Verify the protocol. Compare observed behavior with the OpenAPI definition. Check price lists, one exact symbol, a short history window, numeric formatting, authentication errors, and WebSocket snapshots. Analyze saved captures offline whenever possible.

## Deliverables

A protocol report covering endpoints, parameters, authentication, schemas, freshness fields, errors, streaming behavior, and documentation discrepancies. Label findings as observed, inferred, or unverified.
A minimal Node.js command-line client supporting prices, history, and stream. Load HASFIYAT_API_KEY from the environment or local .env; return JSON and never print credentials.
Sanitized fixtures and reproduction instructions. Keep raw captures and downloaded website bundles outside Git.

## Verification and Limits

Confirm REST responses match the documented fields and requested symbols.
Confirm streaming uses complete price arrays, closes cleanly, and reconnects after a local interruption. Stop retrying authentication failures.
Test parsing and failure handling with sanitized fixtures; use live requests only to verify integration.
Cap investigation traffic at 100 REST requests and one concurrent WebSocket, with each capture limited to five minutes. Do not exhaust quotas or induce provider outages.
Deliver changes through a PR for review. No deployment or merge is included.

## Assumptions

The first version of the Hasfiyat client research is a personal-use research tool, with no UI or hosted service (the self-hosted gold-price API above is a separate, later addition). It will reproduce observable client behavior, not Hasfiyat’s private collectors or server implementation. Rotating the committed key remains a user action; Git history will not be rewritten.
- Cap investigation traffic at 100 REST requests and one concurrent WebSocket, with each capture limited to five minutes. Do not exhaust quotas or induce provider outages.
- Deliver changes through a PR for review. No deployment or merge is included# Hasfiyat API Investigation with REA

## Goal and Project Boundary

This is a standalone personal project, unrelated to any other project. It will not modify, integrate with, or depend on other projects.

Document Hasfiyat’s observable REST and WebSocket protocol, verify it against the deployed website, and produce a small working client in s10ege/harem-altin-api-REA.

REST and WebSocket access already work with the trial key. The target is Hasfiyat’s service, including its Harem source.

## Investigation

1. Prepare credentials and tooling. Untrack .env, add ignore rules and a credential-free example, and document key rotation. Use REA’s CLI without changing shared agent configuration; record the exact version used.
2. Capture website behavior. Connect REA to the dedicated scraper browser on port 9223. Observe public pages and trial-accessible price screens, recording API requests, response shapes, WebSocket activity, and initiating scripts.
3. Analyze shipped JavaScript. Inspect captured bundles for endpoint candidates, authentication handling, source selection, parsing, and reconnection behavior. Distinguish static candidates from behavior confirmed by traffic.
4. Verify the protocol. Compare observed behavior with the OpenAPI definition. Check price lists, one exact symbol, a short history window, numeric formatting, authentication errors, and WebSocket snapshots. Analyze saved captures offline whenever possible.

## Deliverables

- A protocol report covering endpoints, parameters, authentication, schemas, freshness fields, errors, streaming behavior, and documentation discrepancies. Label findings as observed, inferred, or unverified.
- A minimal Node.js command-line client supporting prices, history, and stream. Load HASFIYAT_API_KEY from the environment or local .env; return JSON and never print credentials.
- Sanitized fixtures and reproduction instructions. Keep raw captures and downloaded website bundles outside Git.

## Verification and Limits

- Confirm REST responses match the documented fields and requested symbols.
- Confirm streaming uses complete price arrays, closes cleanly, and reconnects after a local interruption. Stop retrying authentication failures.
- Test parsing and failure handling with sanitized fixtures; use live requests only to verify integration.
- Cap investigation traffic at 100 REST requests and one concurrent WebSocket, with each capture limited to five minutes. Do not exhaust quotas or induce provider outages.
- Deliver changes through a PR for review. No deployment or merge is included.

## Assumptions

The first version of the Hasfiyat client research is a personal-use research tool, with no UI or hosted service (the self-hosted gold-price API above is a separate, later addition). It will reproduce observable client behavior, not Hasfiyat’s private collectors or server implementation. Rotating the committed key remains a user action; Git history will not be rewritten.

## Client usage

Requires Node.js 22.13 or newer. Install the single dependency with `npm ci`.
Run `npm test` for offline parsing and local HTTP/WebSocket tests; no credentials
or external requests are used by the tests.

Set `HASFIYAT_API_KEY` in your environment, or create a local `.env` using the
shape in `.env.example`:

```dotenv
HASFIYAT_API_KEY=your-key-here
```

Convert the old local `.env` curl command to this `KEY=value` shape before using
the client. Pulling this change into a checkout that still tracks `.env` deletes
that file, so copy the key out of it first, or use the rotated key. The client
does not execute or parse curl commands. A nonempty environment value takes
precedence over the file in the current directory.

```sh
node cli.js prices
node cli.js prices --source harem --symbols 'HAS ALTIN,USD/TL'
node cli.js history --symbol 'HAS ALTIN' --from 2026-12-14 --to 2026-12-15
node cli.js history --symbol 'HAS ALTIN' --from 2026-12-14 --to 2026-12-15 --period 1h
node cli.js history --symbol '*' --from 2026-11-01 --to 2026-12-15
node cli.js stream --source harem --duration 60
node cli.js stream --source harem
```

Prices defaults to the provider's Harem source. Symbol filters are applied by
the provider; the client returns its `data`, `count` and metadata unchanged and
fails if the response contains a title that was not requested exactly. Turkish
`buy` and `sell` strings are preserved, including thousands separators and
decimal precision. History
returns numeric OHLC bars for one Harem symbol, or for every item with
`--symbol '*'` as an object of bar arrays keyed by item name. It takes an
explicit `--from`/`--to` window (from not after to) and period `1d` (default)
or `1h`. The provider returns at most 366 daily or 31 hourly days per request,
keeping the latest days of a longer window.

REST commands print one JSON object. Stream prints each complete price array
as a JSON line, without accumulating deltas. `--duration` accepts seconds up to
300; omit it to run until Ctrl-C. Ctrl-C, SIGTERM and duration expiry close the
socket normally. Network drops reconnect after 1, 2, 4, ... seconds, capped at
30 seconds; a valid snapshot resets the delay. Stream error messages, auth or
policy close codes, and rejected HTTP handshakes terminate with an error.
REST failures are never retried. Errors go to stderr and exit nonzero; provider
error bodies and credential-bearing socket URLs are never printed.

The client uses built-in `fetch` for REST and `ws` for streaming. The latter
exposes HTTP handshake status codes, allowing authentication failures (401/403)
to stop immediately. The global WebSocket API does not expose those statuses.

The contract comes from the [published OpenAPI definition](https://altinapi.hasfiyat.com/openapi.json)
and [stream documentation](https://altinapi.hasfiyat.com/docs). Fixtures under
`test/fixtures/` use public documentation examples and representative prices,
with no account identifiers or credentials. Live integration on 2026-12-16 used
four REST requests: the Harem list (36 items), an exact `HAS ALTIN,USD/TL` filter (2 items),
daily `HAS ALTIN` history for December 14-15 (2 bars), and a direct, unfiltered
inspection of the provider's `HAS ALTIN,USD/TL` response. That raw body had
`count` 2, two `data` items titled exactly `HAS ALTIN` and `USD/TL`, and the
top-level fields `source`, `count`, `data`, `dataAgeMs`, `stale` and
`lastUpdate`, so the provider itself honors the filter. Responses matched the
documented price and history fields. Live requests are verification only;
do not poll in a loop or exceed the investigation limits above.

A single 12-second live stream session on the same date received nine complete
36-item arrays across two sequential connections. Forcibly terminating the
first local socket triggered one reconnect and a fresh full snapshot; duration
expiry then closed the final socket normally (code 1000). Authentication
failures and cancellation are covered offline with local servers.

## Key rotation

The previously committed key remains in Git history. Removing `.env` from
tracking does not revoke it. Rotate the key in Hasfiyat's API access panel,
revoke the old key, then update your local `.env` (and any environment value).
Rotation is a manual account-owner action; this project does not rewrite Git
history. `.env`, dependencies, captures and downloaded bundles are ignored.
