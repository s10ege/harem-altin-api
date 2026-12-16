# Reproducing Hasfiyat Protocol Verification

This guide reproduces the REST, WebSocket, and offline contract checks documented in [docs/protocol.md](./protocol.md) without exposing credentials or exceeding conservative traffic limits.

## Safety and Budget Guidelines

- Never hardcode or commit an API key. Export `HASFIYAT_API_KEY` in your shell session only.
- Prefer header authentication (`Authorization: Bearer` or `x-api-key`) over `?apikey=` so the key does not appear in proxy or server URL logs.
- Keep investigation traffic bounded (for example, well under 100 REST requests and at most one concurrent WebSocket connection, closing streams within five minutes).
- Keep raw captures, downloaded site bundles, and temporary REA installations outside the Git working tree.

## Prerequisites

- `curl` (verified with `curl 8.23.0`)
- `node` (verified with Node.js `v26.14.0`, used for raw WebSocket verification)
- Optional: `jq` for pretty-printing JSON output

Set your API key in the current shell (replace the placeholder with your own key):

```bash
export HASFIYAT_API_KEY="sk_live_YOUR_KEY_HERE"
```

Verify the variable is set without printing its value:

```bash
test -n "$HASFIYAT_API_KEY" && echo "HASFIYAT_API_KEY is set"
```

---

## 1. Public Discovery and Unauthenticated Endpoints

Fetch the machine-readable discovery documents from `altinapi.hasfiyat.com` (zero calls to `api.hasfiyat.com`):

```bash
# RFC 9727 API catalog
curl -sS -D - https://altinapi.hasfiyat.com/.well-known/api-catalog

# OpenAPI 3.1.0 definition (save outside the repo, e.g. /tmp/hasfiyat-verify/)
mkdir -p /tmp/hasfiyat-verify
curl -sS https://altinapi.hasfiyat.com/openapi.json -o /tmp/hasfiyat-verify/openapi.json
```

Inspect the public status and landing-page feed on `api.hasfiyat.com`:

```bash
# Collector bot health (12 upstream feeds)
curl -sS https://api.hasfiyat.com/api/health

# Public Harem array used by the altinapi.hasfiyat.com homepage ticker
curl -sS https://api.hasfiyat.com/
```

---

## 2. Offline Contract Inventory with REA CLI

To inspect the saved OpenAPI specification offline with REA without modifying shared agent configuration (`~/.claude`, `~/.codex`, `~/.config/agents`, `~/.gemini`), install `rea-agents` into a temporary prefix outside the repository and do not run `rea setup`:

```bash
npm install --prefix /tmp/hasfiyat-verify/rea-tools rea-agents@7.1.0
/tmp/hasfiyat-verify/rea-tools/node_modules/.bin/rea inspect-api-contract \
  /tmp/hasfiyat-verify/openapi.json --json --no-retain
```

---

## 3. Authenticated REST Price Endpoints

Include `-i` (or `-D -`) to inspect freshness and routing headers (`X-Source`, `X-Fallback`, `X-Data-Age-Ms`, `X-Data-Stale`, `X-Data-Last-Update`, `X-Symbol-Alias`, `X-Derived`, `X-Api-Auth`).

### 3.1 Authentication Transports

```bash
# 1. Recommended: Authorization Bearer header (full Harem list, 36 items)
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem"

# 2. Alternative header: x-api-key
curl -sS -i \
  -H "x-api-key: $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=HAS%20ALTIN"

# 3. Query parameter fallback (avoid in production logs)
curl -sS -i \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=HAS%20ALTIN&apikey=$HASFIYAT_API_KEY"
```

### 3.2 Single-Symbol Lookup and URL Encoding

```bash
# Space-encoded symbol
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/HAS%20ALTIN?source=harem"

# Slash-encoded symbol
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/USD%2FTL?source=harem"

# Turkish UTF-8 no-decimal ziynet symbol with numeric=1
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/YEN%C4%B0%20%C3%87EYREK?source=harem&numeric=1"
```

### 3.3 Numeric Formatting, Derived Items, Aliases, and Optional Flags

```bash
# numeric=1 returns JSON numbers buyNum / sellNum alongside Turkish strings
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=HAS%20ALTIN,YEN%C4%B0%20%C3%87EYREK,USD%2FTL,USD%2FKG&numeric=1"

# Turkish alias sayi=1 behaves identically to numeric=1
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=HAS%20ALTIN,YEN%C4%B0%20%C3%87EYREK&sayi=1"

# birim=1 (unit/currency), ham=1 (unadjusted prices if configured), stats=1 (daily stats + statsInfo)
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=gram-altin,ALTIN%2FG%C3%9CM%C3%9C%C5%9E,HAS%20ALTIN&birim=1&ham=1&stats=1"

# turetilmis=1 appends GRAM ALTIN and ALTIN/GUMUS when no symbols filter is sent
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&turetilmis=1"

# Alias resolution (observe X-Symbol-Alias: 3 header)
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem&symbols=HAS,CEYREK,USD"
```

### 3.4 Source-Key Aliases and Unknown Source Behavior

```bash
# Source aliases resolve to the same X-Source feed while echoing requested body.source
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=akche"
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=myakche"
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=fikri"
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=fikrisahin"
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=anlik"
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=anlik-altin"

# Unknown source returns HTTP 200 with count: 0 and data: [] (not 400/404)
curl -sS -i -H "Authorization: Bearer $HASFIYAT_API_KEY" "https://api.hasfiyat.com/api/prices?source=doesnotexist"
```

---

## 4. Historical OHLC Endpoints

```bash
# Daily OHLC (1d) for a short window
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/history?symbol=HAS%20ALTIN&period=1d&from=2026-12-10&to=2026-12-16"

# Hourly OHLC (1h) for a 2-day window
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/history?symbol=HAS%20ALTIN&period=1h&from=2026-12-15&to=2026-12-16"

# Multi-symbol OHLC (data is an object map keyed by symbol name)
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/history?symbols=HAS%20ALTIN,USD%2FTL&period=1d&from=2026-12-15&to=2026-12-16"

# Turkish path alias (/api/prices/gecmis)
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/gecmis?symbol=HAS%20ALTIN&period=1d&from=2026-12-14&to=2026-12-16"
```

---

## 5. REST Error Responses

```bash
# 401 no_key (missing credentials)
curl -sS -i "https://api.hasfiyat.com/api/prices?source=harem"

# 401 invalid_key (bad credentials; also returns X-Api-Auth: denied)
INVALID_KEY="invalid-key"
curl -sS -i \
  -H "Authorization: Bearer $INVALID_KEY" \
  "https://api.hasfiyat.com/api/prices?source=harem"

# 404 Symbol not found
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/NONEXISTENT_SYMBOL?source=harem"

# 400 Missing symbol on history
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/history?period=1d"

# 400 Non-harem source on history
curl -sS -i \
  -H "Authorization: Bearer $HASFIYAT_API_KEY" \
  "https://api.hasfiyat.com/api/prices/history?symbol=HAS%20ALTIN&source=anlik"
```

---

## 6. WebSocket Stream Verification

Run only one WebSocket connection at a time, and close it cleanly once verified (at most five minutes per capture). Never print the full URL containing `$HASFIYAT_API_KEY`.

### 6.1 Live Snapshot and Update Cadence (Node.js 22+)

```bash
node -e '
const key = process.env.HASFIYAT_API_KEY;
if (!key) throw new Error("Set HASFIYAT_API_KEY first");
const ws = new WebSocket(`wss://api.hasfiyat.com/stream?source=harem&token=${encodeURIComponent(key)}`);
const t0 = Date.now();
let count = 0;

ws.addEventListener("open", () => console.log(`[+${Date.now() - t0}ms] open`));
ws.addEventListener("message", (ev) => {
  count++;
  const data = JSON.parse(ev.data);
  if (Array.isArray(data)) {
    const has = data.find((x) => x.title === "HAS ALTIN");
    console.log(`[+${Date.now() - t0}ms] frame #${count}: Array(${data.length}) HAS=${has?.buy}/${has?.sell}`);
  } else {
    console.log(`[+${Date.now() - t0}ms] frame #${count}:`, JSON.stringify(data));
  }
});
ws.addEventListener("close", (ev) => console.log(`[+${Date.now() - t0}ms] close code=${ev.code} reason=${ev.reason}`));
ws.addEventListener("error", () => console.error("websocket error"));

setTimeout(() => ws.close(1000, "done"), 15000);
'
```

### 6.2 Invalid Token Auth Failure (Expected `{"error": ...}` + Close `1008`)

```bash
node -e '
const ws = new WebSocket("wss://api.hasfiyat.com/stream?source=harem&token=invalid-key");
ws.addEventListener("message", (ev) => console.log("message:", ev.data));
ws.addEventListener("close", (ev) => console.log("close:", ev.code, ev.reason));
'
```

---

## 7. Offline Verification Against Sanitized Fixtures

All sanitized JSON payloads are stored in [docs/fixtures/](./fixtures/):

- `prices-harem.json` - full 36-item Harem REST response
- `prices-harem-numeric.json` - filtered Harem REST response with `numeric=1` (`buyNum` / `sellNum`)
- `price-single-has-altin.json` - single-symbol REST response
- `history-has-altin-1d.json` - 7-day daily OHLC history response
- `error-auth-invalid-key.json` - 401 `invalid_key` error response (`clientIp` sanitized to `203.0.113.10`)
- `error-auth-no-key.json` - 401 `no_key` error response (`clientIp` sanitized to `203.0.113.10`)
- `ws-snapshot-harem.json` - raw WebSocket Harem snapshot array frame
- `ws-error-invalid-token.json` - raw WebSocket error frame sent before close `1008`

Validate all fixtures are valid JSON and verify Turkish number parsing on no-decimal ziynet symbols offline:

```bash
node -e '
const fs = require("fs");
const dir = "docs/fixtures";
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8"));
  console.log("OK:", f);
}
const num = JSON.parse(fs.readFileSync(`${dir}/prices-harem-numeric.json`, "utf8"));
const parseTr = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
for (const item of num.data) {
  if (parseTr(item.buy) !== item.buyNum || parseTr(item.sell) !== item.sellNum) {
    throw new Error(`Mismatch on ${item.title}`);
  }
}
console.log("Turkish number parser matches server buyNum/sellNum on all sample items.");
'
```
