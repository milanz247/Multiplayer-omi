# Testing Omi and President

Run from the repository root with the versions in go.mod and frontend/package.json.

```sh
npm --prefix frontend ci
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend test
go vet ./...
go test -race ./...
```

The frontend build creates the offline engine and assets used by Go embed. See [the CI workflow](../.github/workflows/omi-cicd.yml) for the two isolated schemas, test server and Chromium setup.

## Run real integration on a MySQL-capable host

Create a dedicated disposable UTF-8 database, for example `omi_integration`, and use a test account allowed to create and modify tables and test triggers in that database. Configure the driver with `parseTime=true`. The suite creates persistent rows, so use a fresh disposable database for repeatable load measurement.

```sh
export OMI_TEST_MYSQL_DSN='testuser:testpass@tcp(127.0.0.1:3306)/omi_integration?parseTime=true'
make integration
```

The concurrent-room test starts 12 independent rooms through the same server and logs elapsed time per room, overall elapsed time and accepted gameplay action count, allocation delta, final heap allocation and final goroutine count. Per-player test input is paced below the production message limit.

Use `bash scripts/stability-load.sh 50` for a 50-room run against a disposable local database. The other supported sizes are 100, 250 and 500. Use `bash scripts/profile.sh` to profile per-seat President delivery without a public debug listener.

## Run the four-browser suite

Use a disposable database and an integrated server with the matching browser origin allowed. This suite creates guest sessions and persisted matches; give it its own database. Start the server with `make run` after migrating that database. Allow `http://127.0.0.1:8080` in `ALLOWED_ORIGINS`.

```sh
cd frontend
npm ci
npx playwright install chromium
OMI_E2E_URL=http://127.0.0.1:8080 OMI_E2E_DISPOSABLE=1 npm run test:e2e
```

The suite uses four separate browser contexts and a fifth rejected guest. It exercises room admission, host seat assignment, ready/start, four- and eight-card deals, temporary network loss, private hands, a full match and rematch. It checks table and card layout at 360 × 800, 390 × 844, 412 × 915, 844 × 390, 915 × 412, 768 × 1024 and 1440 × 900. Complete the visual audit of the installed PWA separately on Android and Safari iOS.


The browser suite also covers guest profiles, offline delivery, President bot play and online rooms. For the browser origin regression, run the following with the disposable integration DSN exported.

```sh
go test ./internal/server -run '^TestMySQLBrowserGuestAndUpgrade$' -count=1 -v
```

See [the visual audit guide](Omi_UI.md) for screenshots.
