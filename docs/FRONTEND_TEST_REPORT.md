# Frontend verification

The checks used Node.js 26.15.0, npm 11.21.3 and Go 1.26.0 on Linux/WSL2.

| Verification | Result |
| --- | --- |
| `npm ci` | Passed using the local package cache in offline mode |
| `npm run lint`, `npm run typecheck` | Passed |
| `npm run test` | 15 tests passed across protocol/state, coordinated refresh, rendered table controls and Vite proxy middleware |
| `npm run build`, `make build` | Passed; Vite emitted the worker, manifest, hashed bundles and icons before Go embedded them |
| `go vet ./...`, `go test ./...`, `go test -race ./...` | Passed for configured tests, including HTTP-handler checks against the actual embedded shell. MySQL tests require a running test database |
| Playwright discovery | The real four-browser match test was discovered |
| Browser end-to-end run | Blocked before the first browser launched. Chromium was absent, and its download failed because Playwright’s CDN could not resolve |
| MySQL and integrated startup | Blocked. MySQL initialization succeeded in a disposable directory, but starting MySQL failed because the sandbox denied Unix socket bind. The sandbox also denied local TCP bind |
| Docker and device installation | Unverified. Docker was unavailable, and a browser/device runtime was unavailable |

The production build reported roughly 140 kB gzip for the entry JavaScript, 5.8 kB gzip for the lazy table chunk and 6.8 kB gzip for CSS. The local hero asset is about 235 KiB. These are build output sizes. Browser paint timing, FPS and multiplayer latency were not measured.

## Run the four-browser suite

Use a disposable database and an integrated server with the matching browser origin allowed. This suite creates guest sessions and persisted matches; give it its own database. Start the server with `make run` after migrating that database. Allow `http://127.0.0.1:8080` in `ALLOWED_ORIGINS`.

```sh
cd frontend
npm ci
npx playwright install chromium
OMI_E2E_URL=http://127.0.0.1:8080 OMI_E2E_DISPOSABLE=1 npm run test:e2e
```

The suite uses four separate browser contexts and a fifth rejected guest. It exercises room admission, host seat assignment, ready/start, four- and eight-card deals, temporary network loss, private hands, a full match and rematch. It checks table and card layout at 360 × 800, 390 × 844, 412 × 915, 844 × 390, 915 × 412, 768 × 1024 and 1440 × 900. Complete the visual audit of the installed PWA separately on Android and Safari iOS.

## Guest origin regression

The regression reproduced HTTP 403 from the previous Go handler with browser-origin headers and a matching Vite Host. Vite’s default middleware added the loopback CORS response header before forwarding. The corrected handler reaches guest validation for a matching loopback authority and rejects untrusted or ambiguous origins without an allow-origin header. The Vite middleware test confirms that preflight reaches the proxy and that only Go controls its response headers.

The development and integrated listeners were unreachable from the sandbox at both `localhost` and `127.0.0.1`. The disposable MySQL guest and WebSocket upgrade test was attempted and stopped before migration when the Unix socket connection was denied. The regular Go test run skips this database suite unless `OMI_TEST_MYSQL_DSN` is set. To exercise successful guest creation, ticket creation, rejection of an untrusted upgrade, and ticket consumption and replay, use a disposable database and run:

```sh
go test ./internal/server -run '^TestMySQLBrowserGuestAndUpgrade$' -count=1 -v
```

## Table and card redesign

- Frontend lint, TypeScript, production build and all 18 unit tests passed. The new checks cover the 32 original card faces, pip counts, court assets, face-down rendering and sound preferences.
- `go vet ./...`, `go test ./...`, `go test -race ./...` and `make build` passed. The Go tests exercised the embedded production shell. The only MySQL attempt used a disposable database name and stopped at a sandbox-denied socket connection.
- The build reported 105.82 kB gzip for the main bundle, 53.63 kB gzip for its React chunk, 7.11 kB gzip for the lazy table, and 8.01 kB gzip for CSS. Three court WebP files total 93.84 kB. These are build sizes. Browser timing and FPS remain unmeasured.
- Playwright discovered 16 visual scenarios. The attempted 360 × 800 screenshot and the separate real multiplayer test stopped before launching because Chromium was missing. Vite failed with `listen EPERM`; the integrated server could not connect to MySQL. Windows browser execution was also blocked at the WSL interop socket. No browser screenshots, mobile device results, or live-match results were collected.
- The court art sheet was inspected before cropping. The source repository contained no screenshots to compare against. The sound manager is available but the generated foley could not be materialized, so all 11 optional cues remain silent.

See the [table and visual audit guide](Omi_UI.md) for screenshot and multiplayer test commands.
