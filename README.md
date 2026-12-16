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
- `GET /health` - Lightweight liveness/readiness status (`200` once a snapshot is loaded, `503` before initial snapshot).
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

Systemd unit (see `deploy/harem-gold-api.service`). The unit runs `/usr/bin/node`, which must be Node `>= 22.13` (for `node:sqlite`); a Node installed under a home directory (e.g. via mise) is not usable because the unit sets `ProtectHome=true`.

```sh
sudo git clone https://github.com/s10ege/harem-altin-api-REA.git /opt/harem-altin-api-REA
cd /opt/harem-altin-api-REA && sudo npm ci --omit=dev
sudo useradd --system --no-create-home --shell /usr/sbin/nologin harem-api
sudo mkdir -p /etc/harem-gold-api /var/lib/harem-gold-api
sudo cp config.example.json /etc/harem-gold-api/config.json
# Edit /etc/harem-gold-api/config.json (set host to Tailscale IP, tune multipliers, optional apiKey)
sudo chown -R harem-api:harem-api /etc/harem-gold-api /var/lib/harem-gold-api
sudo chmod 640 /etc/harem-gold-api/config.json
sudo cp deploy/harem-gold-api.service /etc/systemd/system/harem-gold-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now harem-gold-api
sudo systemctl status harem-gold-api
```

## Fair use

This collector reads publicly broadcast market prices (`robots.txt` allows `/`) for personal use with a single-flight polite polling loop (default 3s, enforced minimum 1s matching the upstream `cache-control: max-age=1`), exponential backoff on errors, no login, and no parallel request floods.
