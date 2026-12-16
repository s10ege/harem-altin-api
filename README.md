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

The first version is a personal-use research tool, with no UI or hosted service. It will reproduce observable client behavior, not Hasfiyat’s private collectors or server implementation. Rotating the committed key remains a user action; Git history will not be rewritten.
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

The first version is a personal-use research tool, with no UI or hosted service. It will reproduce observable client behavior, not Hasfiyat’s private collectors or server implementation. Rotating the committed key remains a user action; Git history will not be rewritten.

## Client usage

Requires Node.js 22 or newer. Install the single dependency with `npm ci`.
Run `npm test` for offline parsing and local HTTP/WebSocket tests; no credentials
or external requests are used by the tests.

Set `HASFIYAT_API_KEY` in your environment, or create a local `.env` using the
shape in `.env.example`:

```dotenv
HASFIYAT_API_KEY=your-key-here
```

Convert the old local `.env` curl command to this `KEY=value` shape before using
the client. Pulling this change into a checkout that still tracks `.env` deletes
that file, so copy the key out of it first, or use the rotated key. The client does not execute or parse curl commands. A nonempty
environment value takes precedence over the file in the current directory.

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
fails if the response contains a title that was not requested exactly. Turkish `buy` and `sell` strings
are preserved, including thousands separators and decimal precision. History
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
with no account identifiers or credentials. Live integration on 2026-12-16 used four REST
requests: the Harem list (36 items), an exact `HAS ALTIN,USD/TL` filter (2 items),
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
