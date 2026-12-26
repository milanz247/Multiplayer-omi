# OMI · Sri Lankan card room

An installable React PWA and Go/MySQL backend for Sri Lankan Omi and President / Scum. In Omi, four players form two teams. Seat numbers increase counterclockwise, teammates sit opposite, and the server validates every action and deals each hand privately.

## Local Test Play

Enter a guest name, then choose **Play games → Omi → Practice with bots**. Select a 5 or 10 token match. You play seat 0, with seat 2 as your bot partner and seats 1 and 3 as bot opponents. Practice uses the same two-stage deal, follow-suit, scoring and table components as the online rules; the local engine does not send game actions to the server or add records to match history. Opening settings pauses bot turns; leaving or refreshing keeps the latest unfinished practice on this device. Finish or leave any online room before starting practice. The traditional SVG deck is bundled locally under CC0 — see [asset source and license](frontend/src/assets/classic/SOURCE.md).

## Start locally

1. Copy `.env.example` to `.env`.
2. Give `MYSQL_PASSWORD`, `MYSQL_MIGRATOR_PASSWORD` and `MYSQL_ROOT_PASSWORD` separate random values. Run `openssl rand -hex 24` for each value.
3. Run `docker compose up --build -d`.
4. Open `http://localhost:8080` and check readiness with `curl -fsS http://127.0.0.1:8080/health/ready`.

For a Go-only launch against a provisioned MySQL 8 database, export database settings and run `go run ./cmd/server migrate` as the migration user. Run `go run ./cmd/server` with the application user. Go 1.26 or a newer compatible release is required.

## Repository map

| Path | Responsibility |
| --- | --- |
| `frontend` | React PWA source, Playwright suite and Go-embedded production shell |
| `frontend/src/styles`, `frontend/src/assets` | PWA styles, portraits, backgrounds and the shared SVG deck |
| `internal/president`, `cmd/president` | Shared President rules and offline WebAssembly entry point |
| `cmd/server` | Process, migrations, listener, ownership lock and graceful shutdown |
| `internal/game` | Deterministic Omi rules, scoring, shuffling, public and private projections |
| `internal/server` | Sessions, rooms, timers, transactions, HTTP and WebSockets |
| `internal/config`, `internal/store` | Validated environment and MySQL setup |
| `migrations` | Embedded versioned MySQL DDL |
| `docs`, `scripts` | Client contracts, deployment and operations |

- [REST API](docs/API.md) and [OpenAPI](docs/openapi.yaml)
- [WebSocket event catalogue](docs/WEBSOCKET_PROTOCOL.md) and [Flutter integration](docs/FLUTTER_INTEGRATION.md)
- [Rules](docs/GAME_RULES.md), [architecture](docs/ARCHITECTURE.md) and [database](docs/DATABASE.md)
- [Deployment](docs/DEPLOYMENT.md), [security](docs/SECURITY.md) and [testing guide](docs/TESTING.md)

Run `make fmt vet test race`. Use the dedicated MySQL integration target for protocol simulations and load measurements.

## Web development and production

Use Node.js 22.12 or later, npm, Go 1.26 and MySQL 8. Copy `.env.example` and configure MySQL credentials and browser origins. Export the variables in your shell for direct Go commands. Use the migration account when applying migrations and the runtime account to start the server.

- `make frontend-install` installs locked packages.
- `make backend-dev` starts the API on port 8080. Run `make dev` in a second terminal and open `http://localhost:5173` for hot reload.
- `make build` builds the PWA then embeds it in `bin/omi`. Run `make run` and open `http://localhost:8080`. Stop the dev backend first if it uses the same database.
- Open `http://127.0.0.1:5173` for Vite development or `http://127.0.0.1:8080` for the integrated build. Restart both processes after updating the origin fix. Matching loopback requests work without an allowlist entry. Set `ALLOWED_ORIGINS` for an explicitly cross-origin client or for the public HTTPS origin behind Caddy.
- `make frontend-test` runs frontend unit and component checks. See the testing guide for the dedicated, disposable MySQL setup used by four-browser multiplayer verification.

On Android, use your browser’s **Install app** or **Add to Home screen** command when available. On iPhone, open the app in Safari and choose **Share → Add to Home Screen**. Use HTTPS in production.

- [PWA setup and troubleshooting](docs/PWA_SETUP.md)
- [Frontend architecture](docs/FRONTEND_ARCHITECTURE.md)
- [CloudPanel deployment](docs/CLOUDPANEL_CICD.md)

See the [table, artwork, sound and visual audit guide](docs/Omi_UI.md) for the redesigned client, optional sound assets, and screenshot tests.

See [Voice chat](docs/VOICE_CHAT.md) for four-player voice and optional TURN deployment.

## President / Scum

Choose **Play games → President / Scum**. Set up 3–10 players, one or two 52-card decks and an online, mixed or offline table. The starred 3♣ opens the first round. The lobby shows the host’s rules and scoring settings. Online players join with a six-digit code. The same guest session can recover a seat.

The Go server and offline WebAssembly build use the same engine. Install Go before running the frontend build. Download offline games in Settings while connected.

## Room recovery and monitoring

Online President games use the existing migration 004 storage and one backend instance. Inactive rooms expire after an hour. A disconnected player's seat can be covered by a bot after the grace period.

Online Omi preserves the existing human turn timer and reconnect grace. After the reconnect grace expires, a disconnected human's seat can be played by a server-controlled substitute while another human remains online. Reconnecting restores the seat and its normal turn duration. The original player's identity is unchanged. Matches with no remaining connected humans still follow the abandonment policy.

Protected Prometheus metrics include `omi_higanna_request_seconds` and `omi_higanna_move_seconds` histograms, failure counts, and active rooms. President displays measured WebSocket ping and the latest play request elapsed time when online. Use histogram_quantile over bucket rates for p50/p95/p99; these are backend request timings, not network RTT.

Import docs/monitoring.json into Grafana with the default Prometheus datasource scraping the protected /metrics endpoint. Server command latency excludes network travel. The 32-room concurrent write regression uses blocked persistence callbacks. Run go test -race ./internal/server -run TestIndependentPresidentWrites -count=10 alongside the disposable MySQL suite.

## Operations

- Import docs/monitoring.json into Grafana, load docs/alerts.yml through Prometheus rule_files and connect Alertmanager to your operator channel. Rejection volume is a review signal only. Deployment attempts to register a 03:17 server-local cron dump. Check the deploy user's crontab and daily.log. Keep an independent offsite copy.

## Guest profiles and database upgrades

Guests must choose a display name before playing. A valid refresh session restores the existing player in the same browser. A display name is not proof of ownership. Signing out, clearing storage or expiry can make an unlinked profile inaccessible. Photos are visible to signed-in players. The React client crops JPG, PNG or WebP locally and sends only a 192 × 192 JPEG. The backend re-encodes it and replaces the single photo for that player. Choosing a preset removes the stored photo.

Use the same Compose project name and persistent mysql-data volume on every deployment. The release script backs up the database before running the migration job. Do not delete the volume or the migration ledger. Keep a separate off-host backup and test restoration.

Each new numbered SQL file targets one table and is applied once under a MySQL migration lock. The original 001, 002, 005 and 006 ledger entries cover their split baseline files. Never edit existing migrations to add a column. Use a new version containing only the necessary ALTER TABLE change, guarded by INFORMATION_SCHEMA.COLUMNS when retrying after a possible implicit DDL commit. Reference pattern for a future optional column (replace names before use)

```sql
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='players' AND column_name='example_field'), 'DO 0', 'ALTER TABLE players ADD COLUMN example_field VARCHAR(40) NULL');
PREPARE change_stmt FROM @ddl;
EXECUTE change_stmt;
DEALLOCATE PREPARE change_stmt;
```

The migration runner executes statements on one connection and splits on semicolons. Test both fresh creation and upgrades against disposable MySQL before release.
