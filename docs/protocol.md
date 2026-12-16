# Hasfiyat REST and WebSocket Protocol Report

Verification date: `2026-12-16` (UTC)
Target service: Hasfiyat Gold and FX price service (`api.hasfiyat.com`, `altinapi.hasfiyat.com`, and sister jeweler app `hasfiyat.com` / `panel.hasfiyat.com` / `fiyat-api.hasfiyat.com`), including its Harem Altin source.

## Epistemic Labels

Every finding in this document is explicitly labeled:

- `[observed]` - directly confirmed in live REST/WebSocket probes, browser/CDP/REA captures, or fetched primary specifications (`openapi.json`, `api-catalog`, `llms.txt`, `auth.md`, `/docs`).
- `[inferred]` - logical conclusion drawn from observed traffic and shipped JavaScript bundles without direct live confirmation.
- `[unverified]` - documented on the website, in OpenAPI, or present as a static candidate in shipped JS bundles, but not directly executed in live traffic.

---

## 1. Executive Summary

- `[observed]` **Two separate Hasfiyat API surfaces exist, plus an unrelated Socket.IO chat channel**:
  1. **Commercial API (`https://api.hasfiyat.com`, portal `https://altinapi.hasfiyat.com`)**: Express backend behind Cloudflare serving authenticated REST endpoints (`/api/prices`, `/api/prices/{symbol}`, `/api/prices/history`, alias `/api/prices/gecmis`), a raw RFC 6455 WebSocket stream (`wss://api.hasfiyat.com/stream`), and public endpoints (`GET /`, `GET /api/health`, `GET /api/billing/plans-public`).
  2. **Jeweler / Consumer App (`https://hasfiyat.com`)**: Talks to `https://panel.hasfiyat.com/api/*` (Laravel/nginx) for metadata, account state, and panel history (`/api/kur-history`). Static bundle analysis `[unverified]` shows it obtains a short-lived socket token from `GET https://panel.hasfiyat.com/api/get-socket-token` and streams prices over a raw WebSocket at `wss://fiyat-api.hasfiyat.com/stream?source=<source>&token=<token>` (with a 4-second fallback to `GET https://api.hasfiyat.com/<source>`).
  3. **Support Chat Only (`wss://api.hasfiyat.com/socket.io/?EIO=4&transport=websocket`)**: `[observed]` Opened automatically on public `hasfiyat.com` pages using Engine.IO/Socket.IO v4 with a guest UUID (`guestUserId`) and emits zero price frames across 24-38s captures. `[inferred]` Static bundle analysis shows it binds only support chat events (`join-conversation`, `user-message`, `new-message`), so it carries no price feed. Do not use Socket.IO for price streaming.
- `[observed]` **Live verification confirmed core REST and WebSocket contracts and uncovered 12 concrete documentation discrepancies**:
  - `numeric=1` works live on both `/api/prices` and `/api/prices/{symbol}`, returning JSON numbers `buyNum` and `sellNum` alongside Turkish strings, despite being absent from `openapi.json`. Its Turkish alias `sayi=1` was observed live on `/api/prices` and is `[inferred]` to behave the same on `/api/prices/{symbol}`.
  - Source keys drift across OpenAPI, `/docs`, REST, and WebSocket: REST accepts aliases (`akche`/`myakche`, `fikri`/`fikrisahin`, `anlik`/`anlik-altin`) and exposes internal cache keys in `X-Source` (e.g. `prices:harem_v1`, `prices:akche`, `prices:fikri`, `prices:anlik`), while WebSocket strictly rejects `anlik` and `fikri` with `{"error":"Invalid source: ..."}` and requires `anlik-altin` and `fikri-sahin`.
  - Coin/ziynet items on Harem (all 12 `ÇEYREK`, `YARIM`, `TAM`, `ATA`, `ATA5`, `GREMSE` symbols) arrive without decimals (`"9.779"` = `9779` TRY), contradicting the `",00"` example in `openapi.json`.
  - `wss://api.hasfiyat.com/stream?source=harem&token=...` sends an immediate 36-item JSON array snapshot on connect, pushes full 36-item arrays on a ~1,500 ms cadence during active market hours, sends RFC 6455 server `ping` frames (`opcode 0x9`), requires `?token=` (rejects `?apikey=`), and on auth/source error sends `{"error":"..."}` followed ~1,050 ms later by RFC 6455 close `1008` (`Policy Violation`).

---

## 2. Tooling, Versions, and Traffic Accounting

### 2.1 Tooling and Environment Versions

All entries below are `[observed]` from this verification run and the upstream website-capture and bundle-analysis reports:

| Component | Exact Version / Reference | Isolation & Usage Notes |
| --- | --- | --- |
| REA CLI (`rea-agents`) | `rea-agents@7.1.0` (`morluto/rea` `main` `4a2c157145dbd5377f5662262ebef8e30846cdf7`, tag `rea-agents-7.1.0`) | Installed in a disposable local prefix outside Git (`npm install --prefix`). `rea setup` was never run; shared agent configs (`~/.claude`, `~/.codex`, `~/.config/agents`, `~/.gemini`) were untouched. Used for `list-browser-targets`, `inspect-web-page`, `observe-web-session`, `discover-webmcp-tools`, `inspect-api-contract`, and `analyze-javascript-application`. |
| Browser (Capture Phase) | `Chrome/159.0.8154.58` (V8 `15.9.128.52`, CDP `1.3`) | Dedicated `scraper-chromium` loopback endpoint (`127.0.0.1:9223`) controlled via `chrome-devtools-axi` `0.1.36`. |
| Node.js | `v26.14.0` | Used for passive CDP tap (capture phase) and direct REST/RFC 6455 WebSocket verification probes (this phase). |
| `curl` | `8.23.0` (`libcurl/8.23.0 OpenSSL/4.1.1`) | Used for static asset/spec fetches and documented reproduction commands. |
| `js-beautify` (Bundle Phase) | `2.0.3` | Used offline to format downloaded JS bundles outside Git. |
| Saved OpenAPI Spec | OpenAPI `3.1.0`, API `info.version: 1.2.0` (`27,815` bytes) | Fetched from `https://altinapi.hasfiyat.com/openapi.json` (`Last-Modified: Sun, 25 Oct 2026 22:29:16 GMT`, SHA-256 `16ff192f54174efce153109758a0473b94002ff5a0e19b6f2a6b107d95590c2d`). |

### 2.2 Live Traffic Budget Accounting

`[observed]` Investigation limits: at most 100 REST requests across the project (at most 40 in this verification step), at most 1 concurrent WebSocket at any time, and at most 5 minutes per WebSocket session.

| Phase | REST Calls to `api.hasfiyat.com` | WebSocket Activity | Max Single WS Duration |
| --- | --- | --- | --- |
| Website capture (`hasfiyat-capture`) | `<= 20` (18 directly captured + up to 2 uncaptured 8s ticker polls) | Sequential `wss://api.hasfiyat.com/socket.io/` (chat only, <= 1 concurrent) | `38s` |
| Static bundle analysis (`hasfiyat-bundles`) | `0` | `0` | `0s` |
| Protocol verification (this task) | **`28` / 40** (`24` initial probes + `4` targeted follow-ups) | **`9` sequential** `wss://api.hasfiyat.com/stream` probes (<= 1 concurrent; all closed cleanly) | `38.3s` (`ws_01_harem_live`) |
| **Project Total** | **`<= 48` / 100** | **<= 1 concurrent at all times** | **`38.3s` / 300s** |

---

## 3. Surfaces and Endpoints

### 3.1 Commercial Price API (`https://api.hasfiyat.com` and `https://altinapi.hasfiyat.com`)

| Method | Endpoint | Auth | Status / Verification | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `https://api.hasfiyat.com/api/prices` | API key | `[observed]` live `200`, `401` | Returns current prices for `source` (default `harem`). Declared in OpenAPI (`getPrices`). |
| `GET` | `https://api.hasfiyat.com/api/prices/{symbol}` | API key | `[observed]` live `200`, `404` | Single symbol lookup; URL-encode spaces (`%20`), slashes (`%2F`), and UTF-8 Turkish chars. Declared in OpenAPI (`getPrice`). |
| `GET` | `https://api.hasfiyat.com/api/prices/history` | API key | `[observed]` live `200`, `400` | Daily (`1d`) or hourly (`1h`) OHLC bars for `harem` only. Declared in OpenAPI (`getHistory`). |
| `GET` | `https://api.hasfiyat.com/api/prices/gecmis` | API key | `[observed]` live `200` | Exact path alias for `/api/prices/history`. Mentioned in OpenAPI description text only, not declared in `paths`. |
| `WS` | `wss://api.hasfiyat.com/stream` | `?token=` | `[observed]` live `101`, frames, `1008` | Raw RFC 6455 WebSocket price stream. Not declared in OpenAPI. |
| `GET` | `https://api.hasfiyat.com/` | None | `[observed]` live `200` (capture) | Unauthenticated 36-item Harem JSON array `[{title, buy, sell}]` polled every ~8s by `altinapi.hasfiyat.com/` homepage ticker. Not in OpenAPI. |
| `GET` | `https://api.hasfiyat.com/api/health` | None | `[observed]` live `200` (capture) | Returns overall health, `marketOpen`, ISO timestamp, and status/itemCount/age/staleness of 12 collector bots. Not in OpenAPI. |
| `GET` | `https://api.hasfiyat.com/api/billing/plans-public` | None | `[observed]` live `200` (capture) | Returns public Starter, Pro, and Enterprise plan definitions, limits, and capabilities. Not in OpenAPI. |
| `GET` | `https://api.hasfiyat.com/api/docs` | Portal JWT | `[observed]` live `401` (capture) | Requested by `altinapi.hasfiyat.com/docs`; returns `401 {"error":"Not authorized, no token"}` without dashboard login. |
| `GET` | `https://api.hasfiyat.com/{source}` | None | `[unverified]` (static candidate) | Used as a 4-second cold-load HTTP fallback in `hasfiyat.com` (`prices` bundle), default `harem-altin`. |
| `POST` | `https://altinapi.hasfiyat.com/mcp` | Bearer API key | `[unverified]` (documented in `llms.txt`) | Streamable HTTP MCP server exposing `list_sources`, `get_prices`, `get_price_history`, `calculate_value`. Counts as 1 REST request per price tool call. |
| `GET` | `https://altinapi.hasfiyat.com/.well-known/api-catalog` | None | `[observed]` live `200` (capture) | RFC 9727 `application/linkset+json` advertising `openapi.json`, `/docs`, `/llms.txt`, `/index.md`. |
| `GET` | `https://altinapi.hasfiyat.com/openapi.json` | None | `[observed]` live `200` (capture) | Canonical OpenAPI 3.1.0 definition (`info.version: 1.2.0`). |
| `GET/POST/PATCH/PUT/DELETE` | `https://api.hasfiyat.com/api/{auth,user,sources,ip-whitelist,dashboard,webhooks,billing,tickets,marketplaces}/*` | Portal JWT | `[unverified]` (static candidates) | Dashboard control-plane API used by `altinapi.hasfiyat.com` after email+password login. |

### 3.2 Jeweler / Consumer App Surface (`https://hasfiyat.com` -> `panel.hasfiyat.com` & `fiyat-api.hasfiyat.com`)

| Method | Endpoint | Auth | Status / Verification | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `https://panel.hasfiyat.com/api/emtialar` | Guest / Session | `[observed]` live `200` (capture) | Returns 41 commodity definitions (`{basarili, veri}`). |
| `GET` | `https://panel.hasfiyat.com/api/user-bilgiler` | Session cookie / Bearer | `[observed]` live `200` (capture) | Returns HTTP `200` `{success: false, message: "Unauthenticated", error_code: "AUTH_REQUIRED"}` when unauthenticated. |
| `GET` | `https://panel.hasfiyat.com/api/getUserDetails/{userId}` | Guest / Session | `[observed]` live `200` (capture) | Public jeweler profile metadata, `sunucu_zamani`, active `kaynak` (`harem-canli`), and stored closing snapshots (`kapanislar`). |
| `GET` | `https://panel.hasfiyat.com/api/{genel-ayarlar,hakkimizda,sozlesmeler,chat/conversations,getUsersList,haberler,abonelik-planlari}` | Guest (`X-Guest-User-ID`) | `[observed]` live `200` (capture) | Public CMS, directory, subscription plans, and chat conversation list for `hasfiyat.com`. |
| `GET` | `https://panel.hasfiyat.com/api/get-socket-token` | None / Session | `[unverified]` (static candidate) | Called via `fetch()` in `hasfiyat.com` bundles to obtain a short-lived `{token}` for `fiyat-api.hasfiyat.com`. |
| `WS` | `wss://fiyat-api.hasfiyat.com/stream?source={source}&token={socketToken}` | Panel socket token | `[unverified]` (static candidate) | Raw WebSocket price stream for `hasfiyat.com` jeweler screens (default source `harem-altin`). Bundles expect `{title, buy, sell, trend, change}` and remap `EUR`->`EUR/KG`, `USD`->`USD/KG`. |
| `GET` | `https://panel.hasfiyat.com/api/kur-history`, `/kur-history/options`, `/kur-history/export` | Session | `[unverified]` (static candidate) | Separate panel history API keyed by numeric `emtia_id` (`granularity=hourly\|daily\|monthly`). |
| `GET/POST` | `https://panel.hasfiyat.com/api/kaynaklar`, `/kaynak-sec`, `/emtia-getir`, `/kapanislar` | Session | `[unverified]` (static candidate) | Jeweler source switching, custom commodity formulas, and closing prices. |

### 3.3 Socket.IO Channel (`wss://api.hasfiyat.com/socket.io/?EIO=4&transport=websocket`)

- `[observed]` Every visited public page on `hasfiyat.com` opens a Socket.IO v4 / Engine.IO v4 WebSocket to `wss://api.hasfiyat.com/socket.io/?EIO=4&transport=websocket` (`HTTP 101`, `upgrades: []`, `pingInterval: 25000`, `pingTimeout: 20000`).
- `[observed]` The client authenticates the default namespace with `40{"guestUserId":"<uuid>"}` (matching `localStorage.chat_guest_user_id` and the `X-Guest-User-ID` header sent to `panel.hasfiyat.com/api/chat/conversations`).
- `[observed]` Zero price or event frames arrived across 24-38s captures; only Engine.IO heartbeat frames (`2` / `3`) occurred at `+25.19s`.
- `[inferred]` Static inspection of `hasfiyat.com`'s main bundle shows this Socket.IO client binds strictly to support-chat events (`join-conversation`, `leave-conversation`, `user-message`, `message-read`, `new-message`, `messages-read`, `new-conversation`, `operatorChanged`, `joined`). It is **support chat only** and carries no price feed.

---

## 4. Parameters Reference (Commercial REST and WebSocket)

### 4.1 `GET /api/prices`

| Parameter | In | Values / Type | Default | Verification | Observed / Documented Behavior |
| --- | --- | --- | --- | --- | --- |
| `source` | query | string | `harem` | `[observed]` | Selects upstream feed (accepts primary keys and aliases). Omitting `source` returns `harem` (`X-Source: prices:harem_v1`). An unrecognized `source` returns HTTP `200` with `count: 0`, `data: []`, `dataAgeMs: null`, `stale: false`, `lastUpdate: null` (no error). |
| `symbols` | query | comma-separated string | all items | `[observed]` | Filters returned items. Exact match is tried first, then normalized match, then alias resolution (alias matches increment `X-Symbol-Alias`). Derived items (`GRAM ALTIN`, `ALTIN/GÜMÜŞ`) are generated when requested here. |
| `numeric` | query | `0` \| `1` | `0` | `[observed]` | **Missing from `openapi.json`.** When `numeric=1`, adds JSON numbers `buyNum` and `sellNum` alongside Turkish string `buy` and `sell`. |
| `sayi` | query | `0` \| `1` | `0` | `[observed]` | **Missing from `openapi.json`.** Turkish alias for `numeric=1`; observed returning identical `buyNum` and `sellNum` fields. |
| `birim` | query | `0` \| `1` | `0` | `[observed]` | Adds `unit` (`gram`, `ons`, `kg`, `adet`, `birim`, `oran`, or `null`) and `currency` (`TRY`, `USD`, `EUR`, or `null`) to each item. Confirmed `currency: null` on `ALTIN/GÜMÜŞ` (`unit: "oran"`). |
| `ham` | query | `0` \| `1` | `0` | `[observed]` (no-op when unadjusted) / `[unverified]` (when adjusted) | Adds `rawBuy` / `rawSell` when dashboard Price Adjustments are active on the account. On an unadjusted account (`adjusted: false`), `ham=1` adds no extra fields. |
| `turetilmis` | query | `0` \| `1` | `0` | `[observed]` | When `symbols` is omitted, appends derived items (`GRAM ALTIN` copied from `KÜLÇE ALTIN`, and `ALTIN/GÜMÜŞ` computed from `ONS` / `GÜMÜŞ ONS`). Observed increasing Harem count from `36` to `38` with `X-Derived: 2`. |
| `stats` | query | `0` \| `1` | `0` | `[observed]` | Adds per-item daily `stats` object on Harem base items (`null` on derived items and documented `null` on non-Harem sources) plus a top-level `statsInfo` metadata object (both omitted from `openapi.json` schemas). |
| `apikey` | query | string | none | `[observed]` | Alternative API key transport when headers cannot be sent. |

### 4.2 `GET /api/prices/{symbol}`

| Parameter | In | Values / Type | Default | Verification | Observed / Documented Behavior |
| --- | --- | --- | --- | --- | --- |
| `symbol` | path | URL-encoded string | required | `[observed]` | Symbol name or alias. Verified live with spaces (`HAS%20ALTIN`), encoded slashes (`USD%2FTL`), and UTF-8 Turkish characters (`YEN%C4%B0%20%C3%87EYREK`). Unknown symbols return HTTP `404` `{"error":"Symbol not found"}`. |
| `source` | query | string | `harem` | `[observed]` | Feed selector. |
| `numeric` / `sayi` | query | `0` \| `1` | `0` | `[observed]` (`numeric=1`) / `[inferred]` (`sayi=1`) | Verified live: `GET /api/prices/YEN%C4%B0%20%C3%87EYREK?source=harem&numeric=1` returns `buyNum: 9779`, `sellNum: 9914`. Omitted from `openapi.json`. |
| `birim`, `ham`, `stats` | query | `0` \| `1` | `0` | `[unverified]` | Not declared in `openapi.json` for `/api/prices/{symbol}`; not probed on single-symbol endpoint. |

### 4.3 `GET /api/prices/history` (Alias `GET /api/prices/gecmis`)

| Parameter | In | Values / Type | Default | Verification | Observed / Documented Behavior |
| --- | --- | --- | --- | --- | --- |
| `symbol` | query | string or `*` | none | `[observed]` | Single symbol (e.g. `HAS ALTIN`) returning `data` as a bar array, or `*` for all Harem symbols. One of `symbol` or `symbols` is required; omitting both returns HTTP `400`. |
| `symbols` | query | comma-separated string (max 100) | none | `[observed]` | Multi-symbol request returning `symbols: [...]` and `data` as a map `{ "<symbol>": Bar[] }`, with `count` equal to total bars across all returned symbols. |
| `period` | query | `1d` \| `1h` | `1d` | `[observed]` | Bar interval. `1d` available from `2026-10-04` (max 366 days/request); `1h` retained for 45 days (max 31 days/request). |
| `from` | query | `YYYY-MM-DD` | 30d (`1d`) / 2d (`1h`) | `[observed]` | Inclusive start date in `Europe/Istanbul`. |
| `to` | query | `YYYY-MM-DD` | today (`Europe/Istanbul`) | `[observed]` | Inclusive end date in `Europe/Istanbul`. When `to` includes today, `partialLastBar` is `true`. |
| `source` | query | `harem` | `harem` | `[observed]` | Currently `harem` only; passing `source=anlik` returns HTTP `400` `{"error":"history is currently available for source=harem only"}`. |

### 4.4 `wss://api.hasfiyat.com/stream`

| Parameter | In | Values / Type | Default | Verification | Observed / Documented Behavior |
| --- | --- | --- | --- | --- | --- |
| `source` | query | WS source key | required | `[observed]` | Must use the **WebSocket source key** (e.g. `harem`, `anlik-altin`, `fikri-sahin`). Passing REST aliases `anlik` or `fikri` fails with `{"error":"Invalid source: ..."}` and close `1008`. |
| `token` | query | API key (`sk_live_...`) | required | `[observed]` | Required authentication parameter. Passing `?apikey=` instead of `?token=` fails with `{"error":"Missing token parameter for authentication"}` and close `1008`. |

---

## 5. Authentication

### 5.1 Commercial API (`api.hasfiyat.com`)

- `[observed]` **No OAuth / OIDC**: `auth.md` explicitly states OAuth 2.0, OpenID Connect, and dynamic client registration are not supported (`/.well-known/openid-configuration` and OAuth discovery endpoints are intentionally absent).
- `[observed]` **Three REST API-key transports verified live** (all returned HTTP `200` on `GET /api/prices`):
  1. `Authorization: Bearer sk_live_…REDACTED` (recommended; avoids URL logging).
  2. `x-api-key: sk_live_…REDACTED` (case-insensitive HTTP header; also written `X-API-Key` in `auth.md`).
  3. `?apikey=sk_live_…REDACTED` (query parameter fallback; avoid when headers are supported).
- `[observed]` **WebSocket API-key transport verified live**:
  - `wss://api.hasfiyat.com/stream?source=<ws_source>&token=sk_live_…REDACTED`.
  - No token-exchange call is required for commercial API keys.
  - `?apikey=` is **not** accepted on `wss://api.hasfiyat.com/stream` (live probe returned `{"error":"Missing token parameter for authentication"}`), resolving the static candidate from `hasfiyat.com`'s dormant env-hook wrapper.
- `[unverified]` **IP binding / whitelist**: Documented in `auth.md`, `openapi.json`, and `ApiAccess` bundle as optional; the first connecting IP is auto-recorded in the dashboard, and IP binding rejections return HTTP `403`.
- `[unverified]` **Portal dashboard session auth (`altinapi.hasfiyat.com`)**: Static bundles store a login JWT in `localStorage["hasfiyat_auth_token"]` and attach `Authorization: Bearer <jwt>` to `/api/*` control-plane calls (including `/api/docs`).

### 5.2 Jeweler App (`hasfiyat.com` / `panel.hasfiyat.com` / `fiyat-api.hasfiyat.com`)

- `[observed]` Public `hasfiyat.com` XHR calls to `panel.hasfiyat.com/api/*` send `withCredentials: true` and `X-Guest-User-ID: <uuid>` (from `localStorage.chat_guest_user_id`).
- `[unverified]` Authenticated jeweler sessions send `Authorization: Bearer <user_token>` and `X-Session-ID` to `panel.hasfiyat.com/api/*`, and exchange `GET https://panel.hasfiyat.com/api/get-socket-token` for a `{token}` passed to `wss://fiyat-api.hasfiyat.com/stream?source=<source>&token=<token>`.

---

## 6. Source Catalog and Key Drift

Comparing OpenAPI `1.2.0`, `/docs` (JS bundle `se`), `/api/health` (`bots`), and live REST/WS probes reveals four distinct naming layers:

| Provider | OpenAPI `source` Enum | `/docs` REST `source=` | Live REST `X-Source` Header | `/docs` WS `source=` | `/api/health` Bot Key(s) | Live Verification Status |
| --- | --- | --- | --- | --- | --- | --- |
| Harem Altin | `harem` | `harem` | `prices:harem_v1` | `harem` | `harem-altin` (36), `harem-v3` (43) | `[observed]` REST (36) + WS (36) |
| Anlik Altin | `anlik` | `anlik` | `prices:anlik` | **`anlik-altin`** | `anlik-altin` (36) | `[observed]` REST accepts `anlik` & `anlik-altin`; WS **rejects** `anlik`, accepts `anlik-altin` (36) |
| Akche Altin | **`myakche`** | **`akche`** | `prices:akche` | `akche` | `akche` (30) | `[observed]` REST accepts both `akche` & `myakche` (30); WS `[unverified]` |
| Fikri Sahin | **`fikrisahin`** | **`fikri`** | `prices:fikri` | **`fikri-sahin`** | `fikri-sahin` (28) | `[observed]` REST accepts both `fikri` & `fikrisahin` (28); WS **rejects** `fikri`, accepts `fikri-sahin` (28) |
| Nadir Doviz | `nadir` | `nadir` | `[unverified]` | `nadir` | `nadir` (36) | `[observed]` health only; REST/WS `[unverified]` |
| Metal Altin | `metal` | `metal` | `[unverified]` | `metal` | `metal` (39) | `[observed]` health only; REST/WS `[unverified]` |
| Saglamoglu | `saglamoglu` | `saglamoglu` | `[unverified]` | `saglamoglu` | `saglamoglu` (75) | `[observed]` health only; REST/WS `[unverified]` |
| Mayda Gold | `mayda` | `mayda` | `[unverified]` | `mayda` | `mayda` (9) | `[observed]` health only; REST/WS `[unverified]` |
| Sahap Altin | `sahap` | `sahap` | `[unverified]` | `sahap` | `sahap` (17) | `[observed]` health only; REST/WS `[unverified]` |
| Hakan Altin | `hakan` | `hakan` | `[unverified]` | `hakan` | `hakan-altin` (7) | `[observed]` health only; REST/WS `[unverified]` |
| Hasfiyat Doviz | `doviz` | `doviz` | `[unverified]` | `doviz` | `doviz` (81) | `[observed]` health only; REST/WS `[unverified]` |

- `[observed]` On REST, body `source` echoes the exact string sent by the caller (e.g. `"source": "myakche"`, `"source": "fikrisahin"`, `"source": "anlik-altin"`), while `X-Source` reveals the canonical Redis/cache feed key (`prices:akche`, `prices:fikri`, `prices:anlik`, `prices:harem_v1`).

---

## 7. Response Schemas and Numeric Formatting

### 7.1 Commercial REST Price List (`GET /api/prices`) - `[observed]`

Matches `docs/fixtures/prices-harem.json` and `docs/fixtures/prices-harem-numeric.json`:

```json
{
  "source": "harem",
  "count": 36,
  "data": [
    {
      "title": "HAS ALTIN",
      "buy": "6.037,02",
      "sell": "6.064,91"
    }
  ],
  "dataAgeMs": 48,
  "stale": false,
  "lastUpdate": "2026-12-16T13:39:32.760Z"
}
```

Optional per-item fields (verified live unless noted):
- `numeric=1` or `sayi=1` `[observed]`: `"buyNum": 6036.53, "sellNum": 6064.41` (JSON numbers).
- `birim=1` `[observed]`: `"unit": "gram" | "ons" | "kg" | "adet" | "birim" | "oran" | null`, `"currency": "TRY" | "USD" | "EUR" | null`.
- `ham=1` `[unverified]`: `"rawBuy": string, "rawSell": string` (only present when dashboard Price Adjustments are configured).
- `stats=1` `[observed]`: adds per-item `"stats"` object (or `null` for derived items / non-Harem sources) AND top-level `"statsInfo"` object:
  - Per-item `stats`: `{ previousClose, open, high, low, last, change, changePercent }`, where each property is `{ buy: number, sell: number }`.
  - Top-level `statsInfo`: `{ supported: boolean, day: "YYYY-MM-DD", timezone: "Europe/Istanbul", dayResetsAt: "00:00 Europe/Istanbul", reference: string, formula: string, sampling: string, adjusted: boolean, updatedAt: string (ISO-8601 UTC), stale: boolean }`.

### 7.2 Commercial REST Single Symbol (`GET /api/prices/{symbol}`) - `[observed]`

Matches `docs/fixtures/price-single-has-altin.json` (`count` is omitted; `data` is a single object rather than an array):

```json
{
  "source": "harem",
  "data": {
    "title": "HAS ALTIN",
    "buy": "6.036,68",
    "sell": "6.064,56"
  },
  "dataAgeMs": 334,
  "stale": false,
  "lastUpdate": "2026-12-16T13:39:33.776Z"
}
```

### 7.3 Commercial REST History (`GET /api/prices/history` and `/api/prices/gecmis`) - `[observed]`

Matches `docs/fixtures/history-has-altin-1d.json`:
- Top-level fields (single `symbol=`): `source`, `symbol`, `period` (`"1d"` | `"1h"`), `timezone` (`"Europe/Istanbul"`), `from`, `to`, `basis` (`"sell (buy side under \"buy\")"`), `partialLastBar` (boolean), `count` (integer), `data` (`GecmisBar[]`), `utcOffset` (`"+03:00"`), `limits` (`{ maxRangeDays, maxRangeDays1d, maxRangeDays1h, hourlyRetentionDays, dailyAvailableFrom, symbolsPerRequest, pagination }`).
- Top-level fields (multi `symbols=`): replaces `symbol` with `symbols: string[]`, sets `data: Record<string, GecmisBar[]>`, and `count` is the sum of bars across all symbols.
- `GecmisBar`: `{ time: string ("YYYY-MM-DD" or "YYYY-MM-DDTHH:00"), open: number, high: number, low: number, close: number, buy: { open: number, high: number, low: number, close: number }, timestamp: string ("...+03:00"), ts: integer (UTC ms) }`. All OHLC values are JSON numbers, not Turkish strings.
- `[observed]` **Data quality note**: The `2026-12-14` daily bar for `HAS ALTIN` contained an anomalous low (`low: 60.98`, `buy.low: 46.46` alongside open/high/close ~`6093-6236`), indicating upstream outlier ticks are not filtered out of stored OHLC lows.

### 7.4 Turkish Numeric Formatting and the No-Decimal Ziynet Trap - `[observed]`

- Price strings (`buy` and `sell`) use Turkish locale formatting: `.` is ALWAYS the thousands separator, and `,` is the decimal separator.
- Fractional precision varies by symbol and source:
  - `0` decimals (no comma): all 12 Harem coin/ziynet items (`YENİ ÇEYREK: "9.779"`, `YENİ ATA5: "201.033"`, `YENİ GREMSE: "97.196"`), and `fikri` KG items (`USD/KG: "117.150"`).
  - `1` decimal: `ONS: "3.626,9"`.
  - `2` decimals: `HAS ALTIN: "6.037,02"`, `22 AYAR: "5.491,69"`, `anlik` `ÇEYREK: "9.779,00"`.
  - `3` decimals: `USD/TL: "51,263"`, Harem `USD/KG: "117.160,000"`, `EUR/KG: "109.480,000"`.
  - `4` decimals: `JPY/TL: "0,3125"`, `EUR/USD: "1,0686"`.
- **Critical parsing rule**: Always strip all `.` characters unconditionally BEFORE replacing `,` with `.`:
  ```js
  const parseTurkishNumber = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
  ```
- `[observed]` Verified against `numeric=1`: `"9.779"` -> `buyNum: 9779`, `"6.036,53"` -> `buyNum: 6036.53`, `"51,263"` -> `buyNum: 51.263`, `"117.150,000"` -> `buyNum: 117150`.
- `[inferred]` Static analysis showed `hasfiyat.com`'s own exported `parseTurkishNumber` helper (`index-d-lAVF6R-tvp724.js:3487`) only strips `.` when `,` is present, which would misparse `"10.467"` as `10.467` (1000x too small). Clients must NOT copy that conditional logic.

### 7.5 Other Commercial Endpoints & Webhooks

- `GET https://api.hasfiyat.com/` `[observed]` (capture): Bare JSON array of 36 objects `Array<{ title: string, buy: string, sell: string }>` matching the `harem-altin` feed; no freshness wrapper.
- `GET https://api.hasfiyat.com/api/health` `[observed]` (capture): `{ healthy, marketOpen, timestamp, bots: Record<botKey, { status, marketOpen, marketClosed, lastError, lastUpdate, fileStatus, itemCount, ageSeconds, stale }> }` covering 12 bots.
- `GET https://api.hasfiyat.com/api/billing/plans-public` `[observed]` (capture): Array of 3 plan documents (`STARTER`, `PRO`, `ENTERPRISE`) with `pricing`, `limits` (`monthlyRestRequests`, `socketConnectionLimit`, `sourceLimit`, etc.), and `capabilities`.
- Webhooks `price.update`, `price.threshold`, `webhook.test` `[unverified]` (OpenAPI + `/docs`): HTTPS POST `application/json` signed via `X-Hasfiyat-Signature: sha256=HMAC_SHA256(secret, X-Hasfiyat-Timestamp + "." + rawBody)` with `X-Hasfiyat-Event`, `X-Hasfiyat-Delivery`, `User-Agent: Hasfiyat-Webhook/1.0`, 300s replay window, and 8s timeout / 3 retries (15s, 1m, 5m).

---

## 8. Freshness Fields and Response Headers

### 8.1 REST Freshness Fields and Headers

| Signal | Location | Live Observation | Notes |
| --- | --- | --- | --- |
| `dataAgeMs` | JSON body (`/api/prices`, `/api/prices/{symbol}`) | `[observed]` integer ms (e.g. `48`, `334`); `null` on unknown source | Age of cached feed data since last upstream update. |
| `stale` | JSON body | `[observed]` `false` (even on unknown source where `dataAgeMs: null`) | Documented as `true` when data age exceeds 15 minutes (`900,000 ms`). |
| `lastUpdate` | JSON body | `[observed]` ISO-8601 UTC string (e.g. `"2026-12-16T13:39:32.760Z"`); `null` on unknown source | Cache write timestamp. |
| `X-Source` | HTTP response header | `[observed]` `"prices:harem_v1"`, `"prices:akche"`, `"prices:fikri"`, `"prices:anlik"` | Actual internal cache/feed key that served the request; omitted on unknown source and on `/api/prices/history`. |
| `X-Fallback` | HTTP response header | `[unverified]` (not triggered during healthy probes) | Documented as `"1"` only when failover feed served the request. |
| `X-Data-Age-Ms` | HTTP response header | `[observed]` stringified integer matching body `dataAgeMs` | Omitted on unknown source and `/api/prices/history`. |
| `X-Data-Stale` | HTTP response header | `[observed]` `"0"` (documented `"1"` if > 15 min) | Omitted on unknown source and `/api/prices/history`. |
| `X-Data-Last-Update` | HTTP response header | `[observed]` ISO-8601 UTC matching body `lastUpdate` | Omitted on unknown source and `/api/prices/history`. |
| `X-Symbol-Alias` | HTTP response header | `[observed]` `"3"` when requesting `symbols=HAS,CEYREK,USD` | Present only when >= 1 symbol resolved via alias table (not set for derived items like `gram-altin`). |
| `X-Derived` | HTTP response header | `[observed]` `"2"` when `GRAM ALTIN` and `ALTIN/GÜMÜŞ` returned | Present only when >= 1 derived item is included in `data`. |
| `X-Api-Auth` | HTTP response header | `[observed]` `"denied"` on HTTP `401` (`no_key` and `invalid_key`) | **Undocumented** in both `openapi.json` and `/docs`. |
| `X-Api-Quota` | HTTP response header | `[unverified]` (budget not exhausted) | Documented as `"exceeded"` on HTTP `429`. |
| `ETag`, `CF-Cache-Status`, `X-Robots-Tag`, `X-Powered-By` | HTTP response headers | `[observed]` weak `ETag`, `CF-Cache-Status: DYNAMIC`, `X-Robots-Tag: noindex, nofollow`, `X-Powered-By: Express` | Standard Cloudflare + Express runtime headers across `/api/*`. |

### 8.2 History and WebSocket Freshness

- `[observed]` `/api/prices/history` and `/api/prices/gecmis` do **not** return `X-Source`, `X-Data-Age-Ms`, `X-Data-Stale`, or `X-Data-Last-Update`. Instead, they communicate open-bar freshness via body fields `timezone`, `utcOffset`, and `partialLastBar`.
- `[observed]` `wss://api.hasfiyat.com/stream` price frames are bare JSON arrays (`[{title, buy, sell}, ...]`) with **no** `lastUpdate`, `dataAgeMs`, or `stale` metadata. Clients must record local receipt timestamps (`Date.now()`) to detect stale streams.

---

## 9. Errors and Edge Cases

### 9.1 Commercial REST Errors

| HTTP Status | `reason` | Observed / Documented Body | Headers | Verification |
| --- | --- | --- | --- | --- |
| `401` | `no_key` | `{"error":"API anahtarı gönderilmedi. İsteğe Authorization: Bearer <anahtar> veya x-api-key başlığı ekleyin.","reason":"no_key","clientIp":"203.0.113.10","domain":null}` | `X-Api-Auth: denied` | `[observed]` (`docs/fixtures/error-auth-no-key.json`) |
| `401` | `invalid_key` | `{"error":"API anahtarı geçersiz veya pasif. Panel > API Erişimi ekranından anahtarınızı kontrol edin.","reason":"invalid_key","clientIp":"203.0.113.10","domain":null}` | `X-Api-Auth: denied` | `[observed]` (`docs/fixtures/error-auth-invalid-key.json`) |
| `401` | `no_active_subscription` | `{error, reason, clientIp, domain}` | `[unverified]` | `[unverified]` (OpenAPI + `/docs`) |
| `403` | (IP binding) | `{error, reason?, clientIp?, domain?}` | `[unverified]` | `[unverified]` (OpenAPI; IP whitelist inactive by default) |
| `400` | none | `{"error":"symbol is required (e.g. symbol=HAS ALTIN, symbols=HAS ALTIN,USD/TL or symbol=*)"}` or `{"error":"history is currently available for source=harem only"}` | standard | `[observed]` (no `reason`/`clientIp`/`domain` fields) |
| `404` | none | `{"error":"Symbol not found"}` | standard | `[observed]` (single-symbol endpoint; no `reason` field) |
| `410` | `source_retired` | `{error, reason}` | `[unverified]` | `[unverified]` (OpenAPI + `/docs`) |
| `429` | `quota_exceeded` | `{error, reason}` | `X-Api-Quota: exceeded` | `[unverified]` (OpenAPI + `/docs`; rejected calls do not increment quota) |
| `500` | none | `{error}` | `[unverified]` | `[unverified]` (`/docs`) |
| `200` (edge case) | none | `{"source":"doesnotexist","count":0,"data":[],"dataAgeMs":null,"stale":false,"lastUpdate":null}` | no `X-Source` / `X-Data-*` | `[observed]` (unknown `source` on `/api/prices` does not error) |

### 9.2 Commercial WebSocket Errors

- `[observed]` On error, `wss://api.hasfiyat.com/stream` still completes the HTTP `101 Switching Protocols` upgrade, immediately pushes a single JSON text frame `{"error":"<message>"}`, waits **~1,050 ms**, and then sends an RFC 6455 close frame with code **`1008`** (`Policy Violation`) and `reason` equal to `<message>` (`wasClean: true`).
- Live-verified error messages:
  - `[observed]` `{"error":"Invalid or expired token"}` + close `1008` reason `"Invalid or expired token"` (`docs/fixtures/ws-error-invalid-token.json`).
  - `[observed]` `{"error":"Missing token parameter for authentication"}` (both when `token` is omitted and when `?apikey=` is passed instead of `?token=`).
  - `[observed]` `{"error":"Invalid source: anlik"}` and `{"error":"Invalid source: fikri"}`.
  - `[unverified]` Documented additional messages: `"Missing source parameter"`, `"Aktif abonelik gerekli."`.

### 9.3 Jeweler Panel Error Pattern

- `[observed]` (capture) `GET https://panel.hasfiyat.com/api/user-bilgiler` returns HTTP `200` with `{"success":false,"message":"Unauthenticated","error_code":"AUTH_REQUIRED"}` rather than HTTP `401`.
- `[observed]` (capture) `GET https://panel.hasfiyat.com/api/getUserDetails/{userId}` returned occasional malformed closing price strings such as `"1.823null"` inside stored `kapanislar` snapshots.

---

## 10. Streaming Behavior

### 10.1 Commercial Stream (`wss://api.hasfiyat.com/stream`) - `[observed]`

Verified via a 38.3-second raw TLS RFC 6455 capture (`ws_01_harem_live`) plus 8 short sequential probes:

- **Handshake**: Standard RFC 6455 WebSocket over TLS (`HTTP/1.1 101 Switching Protocols`, `Server: cloudflare`, `CF-Cache-Status: DYNAMIC`, `X-Robots-Tag: noindex, nofollow`). No client subscribe message is sent or expected.
- **Initial snapshot**: Arrives immediately after upgrade (`+253ms` from TLS start) as a single UTF-8 JSON text frame (`opcode 0x1`, ~1.9 KB) containing the full array of all items for the source (36 items for `harem`, 36 for `anlik-altin`, 28 for `fikri-sahin`). Item schema is strictly `{ title: string, buy: string, sell: string }` (no `trend`, `change`, `buyNum`, or freshness wrapper).
- **Update cadence and snapshot-vs-delta**:
  - Every frame is a **complete snapshot array** (never deltas). Clients filter symbols locally.
  - Across 38.3 seconds on `harem`, 26 text frames arrived: frame #1 immediately on connect, frame #2 at `+598ms` (0 changed items vs initial snapshot), and frames #3-#26 on a steady **~1,500 ms** schedule (observed inter-frame deltas: `1457 ms` to `1552 ms`, median `1500 ms`, with 13-27 items changing per tick).
- **Heartbeat (Ping / Pong)**:
  - Observed server-initiated RFC 6455 `ping` control frame (`opcode 0x9`, 0-byte payload) at `+23.735s` after connect; client responded immediately with masked `pong` (`opcode 0xA`, 0-byte payload). Consistent with the documented 30-second server heartbeat interval running on a shared server timer.
- **Clean close & reconnection guidance**:
  - Sending client RFC 6455 close `1000` receives an immediate server close `1000` echo (`~65 ms` RTT).
  - Server does not auto-reconnect. Clients should implement exponential backoff (`1s` -> `30s` cap, reset on `open`) with jitter, and **stop retrying immediately** on any non-array JSON frame containing `error` or on close code `1008` (auth, subscription, or invalid source error).
  - `[unverified]` Plan concurrency limits documented in `llms.txt` and `plans-public`: Starter `1` concurrent socket, Pro `4`, Enterprise configurable; WebSocket traffic does not consume monthly REST quota.

### 10.2 Jeweler Stream (`wss://fiyat-api.hasfiyat.com/stream`) - `[unverified]` (Static Candidate)

From offline analysis of `hasfiyat.com`'s deobfuscated bundles (not executed live):
- Raw RFC 6455 WebSocket authenticated via `?token=` obtained from `GET https://panel.hasfiyat.com/api/get-socket-token` (default `?source=harem-altin`).
- Bundles parse `title`, `buy`, `sell`, `trend` (`"up"`/`"down"`), and `change`, remapping `EUR` -> `EUR/KG` and `USD` -> `USD/KG`.
- Client reconnects with linear backoff + jitter (`min(3000 * attempt, 30000) + random(0..999) ms`), a 20s health watchdog (reconnecting if silent > 3 min during Mon-Sat 06:00-21:00), and a proactive 8-12 min refresh cycle. Unlike the commercial docs example, `hasfiyat.com` ignores non-array frames and does not stop retrying on close `1008`.

---

## 11. Documentation Discrepancies Summary

All discrepancies below compare `openapi.json` (`1.2.0`, 25 Oct 2026), `altinapi.hasfiyat.com/docs` & shipped JS bundles (7 Dec 2026), and live server traffic (16 Dec 2026):

| # | Area | OpenAPI 3.1.0 | `/docs` / Shipped JS | Live Server Behavior | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `numeric=1` / `sayi=1` | Omitted from `/api/prices` and `/api/prices/{symbol}` params and `FiyatKalemi` schema. | Documented as adding `buyNum` / `sellNum` on both endpoints. | Returns JSON numbers `buyNum` and `sellNum` on `/api/prices` (`numeric=1` & `sayi=1`) and `/api/prices/{symbol}` (`numeric=1`). | `[observed]` |
| 2 | Source key drift (`akche`/`myakche`, `fikri`/`fikrisahin`) | Enum uses `myakche`, `fikrisahin`. | JS catalog uses `akche` (alias `myakche`) and `fikri` (alias `fikrisahin`). | REST accepts all four keys, echoes caller string in `body.source`, and returns `X-Source: prices:akche` / `prices:fikri`. | `[observed]` |
| 3 | REST vs WS source keys (`anlik`, `fikri`) | WebSocket not in OpenAPI; REST enum has `anlik`, `fikrisahin`. | `/docs` lists WS keys `anlik-altin` and `fikri-sahin` vs REST `anlik` and `fikri`. | WS **rejects** `source=anlik` and `source=fikri` (`{"error":"Invalid source: ..."}` + `1008`); accepts `anlik-altin` and `fikri-sahin`. | `[observed]` |
| 4 | No-decimal ziynet & KG formatting | Example for Harem `YENİ ÇEYREK` shows `"10.774,00"` / `"10.958,00"` (with `,00`). | Warns ziynet and KG items omit decimals (`"10.467"` = 10,467 TL). | Harem ziynet items omit decimals (`"9.779"`), contradicting OpenAPI example. Harem KG items (`USD/KG: "117.160,000"`) DO include 3 decimals, whereas `fikri` KG items (`"117.150"`) omit decimals. | `[observed]` |
| 5 | `stats=1` schema omission | Query param `stats` declared, but neither `FiyatKalemi.stats` nor `FiyatCevabi.statsInfo` exists in schemas. | Mentions daily stats fields in prose. | Returns rich per-item `stats` object (`null` on derived items) plus top-level `statsInfo` metadata object. | `[observed]` |
| 6 | `birim=1` nullable `currency` | `FiyatKalemi.currency` typed as non-nullable `"string"`. | Notes unknown symbols return `null`. | Dimensionless derived ratio `ALTIN/GÜMÜŞ` returns `"unit": "oran", "currency": null`. | `[observed]` |
| 7 | `/api/prices/gecmis` path alias | Mentioned only in `getHistory` description text; not in `paths`. | Listed as equivalent path. | Serves identical HTTP `200` OHLC response as `/api/prices/history`. | `[observed]` |
| 8 | Undocumented headers & `X-Source` format | No response headers declared in OpenAPI; `/docs` lists `X-Source` as feed name and omits `X-Api-Auth`. | `/docs` lists 8 `X-*` headers (no `X-Api-Auth`). | `X-Source` returns cache-prefixed keys (`prices:harem_v1`, `prices:akche`, etc.); `401` responses include undocumented `X-Api-Auth: denied`. | `[observed]` |
| 9 | Landing-page snippet response key | `FiyatCevabi` uses `data: [...]`. | Homepage marketing snippet (`index-rqhR4jlU.js:5210,5360`) reads `data.prices`; `/docs` uses `data`. | Live REST returns `data` (never `prices`). | `[observed]` (live `data`) / `[inferred]` (snippet reads `data.prices`) |
| 10 | Undeclared public & runtime endpoints | Declares only 3 REST paths + 2 webhooks. | Uses `GET /`, `GET /api/health`, `/api/billing/plans-public`, `/api/docs`, `wss://.../stream`, `POST /mcp`. | All public endpoints and `/stream` are live on `api.hasfiyat.com` (`GET /api/docs` returns `401` without portal JWT). | `[observed]` |
| 11 | WS `?apikey=` & error close timing | Not in OpenAPI. | `/docs` says `?token=` and error + close `1008`; dormant `hasfiyat.com` hook references `?apikey=`. | WS strictly requires `?token=` (`?apikey=` fails with `Missing token parameter...`). Server sends `{"error":"..."}` first, then closes with `1008` ~1,050 ms later. | `[observed]` |
| 12 | WS "no message when unchanged" vs tick repeat | Not in OpenAPI. | `/docs` says frames are only sent when prices change. | Initial snapshot on connect followed `+598ms` later by first ~1,500ms scheduled broadcast containing an identical 36-item array (`changedItems=0`). | `[observed]` |

---

## 12. Sanitized Fixtures Index

All sanitized JSON fixtures live in [docs/fixtures/](./fixtures/) and contain zero API keys, tokens, cookies, guest IDs, or real client IPs (`clientIp` is replaced with RFC 5737 documentation IP `203.0.113.10`):

- [docs/fixtures/prices-harem.json](./fixtures/prices-harem.json) - `GET /api/prices?source=harem` (36 items, showing Turkish decimal formats and no-decimal ziynet).
- [docs/fixtures/prices-harem-numeric.json](./fixtures/prices-harem-numeric.json) - `GET /api/prices?source=harem&symbols=...&numeric=1` (confirming `buyNum`/`sellNum`).
- [docs/fixtures/price-single-has-altin.json](./fixtures/price-single-has-altin.json) - `GET /api/prices/HAS%20ALTIN?source=harem`.
- [docs/fixtures/history-has-altin-1d.json](./fixtures/history-has-altin-1d.json) - `GET /api/prices/history?symbol=HAS%20ALTIN&period=1d&from=2026-12-10&to=2026-12-16`.
- [docs/fixtures/error-auth-invalid-key.json](./fixtures/error-auth-invalid-key.json) - HTTP `401` `invalid_key` error body.
- [docs/fixtures/error-auth-no-key.json](./fixtures/error-auth-no-key.json) - HTTP `401` `no_key` error body.
- [docs/fixtures/ws-snapshot-harem.json](./fixtures/ws-snapshot-harem.json) - Raw WebSocket Harem snapshot frame (`36` items).
- [docs/fixtures/ws-error-invalid-token.json](./fixtures/ws-error-invalid-token.json) - Raw WebSocket error frame emitted before close `1008`.

Reproduction steps using `curl` and `$HASFIYAT_API_KEY` are documented in [docs/reproduce.md](./reproduce.md).
