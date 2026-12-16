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
