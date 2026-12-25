# Phase 01 – Existing game testing and bug fixes

Base commit: `50a356df6ad5c88ab6399617e559f25172a5535c`.

## Fixes

- Capture the authentication generation for authenticated requests and mutations. A request from a retired guest session cannot retry under a replacement identity or publish a stale successful room mutation result. An earlier logout cannot clear the replacement session.
- Preserve the idempotency key when retrying an uncertain room mutation in the same session.
- Keep card button hit areas stationary and apply the fan transform to the card artwork. This prevents hover-driven target movement and rotated button corners interfering with clicks in overlapping hands. The keyboard-focus and selected-card presentations remain.
- Update the real four-client browser test for the current lobby text, offline status, trump confirmation and visible card hit area.

## Verification in the workspace

| Check | Result |
| --- | --- |
| Frontend baseline | 35 tests passed before fixes |
| Frontend regression suite | 39 tests passed |
| Seeded local practice gameplay | 100 complete matches across both targets and both tie rules |
| ESLint and TypeScript | Passed |
| Production frontend build | Passed (existing dependency bundler warnings) |
| Go module verification, server build, vet | Passed with Go 1.26.0 |
| Go unit suite | 56 test and subtest passes, 8 MySQL tests skipped |
| Go race detector | Passed for configured checks |
| Chromium production build browser suite | 26/26 practice and fixture tests passed using Chromium 160.0.8195.19 |
| MySQL 8.0.46 local server | Initialized; startup blocked by workspace Unix socket permissions |
| Real four-player browser match and rematch | Awaiting MySQL-capable CI verification |
| Workflow YAML and Bash syntax | Passed |

Two session races were reproduced by failing regression tests before the changes. An actual browser run reproduced unstable and intercepted card clicks; after the fix, eight successive legal card plays removed eight cards. The full production browser suite passed, including mobile layouts, long-press preview, fixture-based duo creation, network handover, silent socket recovery and profile editing. The fixture-based scenarios simulate server responses and do not establish database or live network correctness.

The CI verification job now installs Chromium, runs the existing MySQL integration suite, creates a separate disposable browser schema, migrates and starts the built application, then runs all Playwright scenarios. The app and database container are cleaned up on exit. The deployment stage is unchanged. Do not merge until real MySQL and integrated browser checks are reviewed.

Physical Android/iOS installation and live WebRTC media over different networks remain unverified.

## Initial GitHub CI run

The first CI run passed all eight MySQL integration tests, including 12 concurrent rooms (2,145 accepted actions in 18.66 seconds), transaction rollback, lock timeout recovery, browser guest upgrade, duo bots and profile persistence. The integrated browser run passed 26 practice/fixture scenarios. Its four-client test failed at the outsider authorization assertion: the test reused the guest access token from before a reload that rotated the session, so the server correctly returned 401. The test now captures the fresh access token from the refresh response before checking that a valid outsider is denied access with 404. A new CI run is required to verify the entire match and rematch.
