# Verification report

The checks below used Go 1.26.12 on Linux amd64.

| Check | Result |
| --- | --- |
| `go fmt ./...` | Applied, then clean on the verification pass |
| `go mod verify` | All modules verified |
| `go build ./...` | Passed |
| `go vet ./...` | Passed |
| `go test -count=1 ./...` | Engine and server unit tests passed; MySQL tests skipped by default |
| `go test -race -count=1 ./...` | Engine and server unit tests passed under the race detector; MySQL tests skipped by default |
| OpenAPI and Compose YAML parsing | Passed; internal OpenAPI schema references resolved |
| Shell script syntax | Passed |
| MySQL integration suite with explicit DSN | Blocked before any test scenario; the sandbox denied MySQL 8.0.46’s Unix socket bind and the test client’s socket connection |
| Docker Compose startup | Unverified; Docker was unavailable |

The unit tests exercise deterministic full matches at 5 and 10 tokens, card ownership, turn and dealer order, follow-suit, trick winners, scoring and consecutive ties, rejected transition immutability, disconnect and timeout transitions, permissions, and private projections. The MySQL harness has real HTTP and WebSocket clients and covers admission, persistence, rollback, session rotation/revocation, malformed client messages, competing actions, stale and repeated actions, private views, restart recovery, rematches and concurrent rooms.

## Run real integration on a MySQL-capable host

Create a dedicated disposable UTF-8 database, for example `omi_integration`, and use a test account allowed to create and modify tables and test triggers in that database. Configure the driver with `parseTime=true`. The suite creates persistent rows, so use a fresh disposable database for repeatable load measurement.

```sh
export OMI_TEST_MYSQL_DSN='testuser:testpass@tcp(127.0.0.1:3306)/omi_integration?parseTime=true'
make integration
```

The concurrent-room test starts 12 independent rooms through the same server and logs elapsed time per room, overall elapsed time and accepted gameplay action count, allocation delta, final heap allocation and final goroutine count. Per-player test input is paced below the production message limit. No concurrent-room or MySQL latency measurement was collected in this sandbox.

## Concurrent-room investigation

The reported CI failure was HTTP 500 `internal_error` on `POST /rooms/join` in room 11 of 12. That response does not identify the underlying MySQL error. The original CI lock failure could not be reproduced here. Docker was unavailable and a freshly initialized MySQL 8 data directory could not start a listener. No deadlock or timeout is attributed to the CI failure without a MySQL error number and statement stage.

The inspected join path locks its target room row with `SELECT … FOR UPDATE` under Read Committed. Previously, each join then deleted and inserted every membership in that room, even where the player, seat and connection had not changed. This expanded the index and foreign-key work across the room, seat and global player uniqueness constraints. The update now inserts just the joining member. It updates readiness and connectivity in place, deletes exact rows on departure, and releases only vacated seats first for seat swaps. The lock scope, constraints and production pool settings are unchanged.

Room transactions allow up to three attempts for MySQL error 1213 or 1205 returned before commit, after explicit rollback. Each attempt reloads the current room and reruns validation and persistence. The backoff grows exponentially with jitter and waits on the request context. Errors from commit or rollback are returned without replay. The server logs MySQL error number, SQLSTATE, statement stage and request context without SQL parameters, raw driver messages, response bodies or credentials. The HTTP test harness preserves the response error code and request ID for correlation.

| Verification in this workspace | Result |
| --- | --- |
| `go fmt ./...`, `go vet ./...`, `go test -race -count=1 ./...` | Passed with Go 1.26.0 for the configured checks |
| Transaction unit regressions | Passed for deadlock replay, bounded lock-timeout replay, cancellation, rollback failure, commit failure and sanitized logging |
| Frontend lint, typecheck, tests and production build | Passed in the workspace |
| `make build` | Passed for the integrated Go binary |
| `make integration` with a disposable DSN | Failed during MySQL connection setup with `operation not permitted` |
| `TestMySQLConcurrentRooms` with `-count=10 -parallel=12` and a disposable DSN | All ten stopped at MySQL connection setup. Zero rooms ran |
| Docker image build | Blocked because the Docker CLI is unavailable |

The 12-room test still exercises the same complete matches. Two additional MySQL regressions guard existing members against rewrites during a join and force an actual InnoDB lock wait timeout to verify that exactly one join and one action receipt survive the retry.

### Repeat against MySQL 8

Run on a Docker-capable test host. This starts an isolated container and uses a separate schema for each repeat.

```bash
set -euo pipefail
db="omi-concurrency-$$"
root_password=$(openssl rand -hex 18)
test_password=$(openssl rand -hex 18)
trap 'docker rm -f "$db" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$db" -p 127.0.0.1::3306 \
  -e MYSQL_ROOT_PASSWORD="$root_password" -e MYSQL_DATABASE=omi_integration \
  -e MYSQL_USER=omi_test -e MYSQL_PASSWORD="$test_password" \
  mysql:8.0 --log-bin-trust-function-creators=1
for attempt in $(seq 1 90); do
  if docker exec -e MYSQL_PWD="$test_password" "$db" \
    mysql --protocol=tcp -h 127.0.0.1 -u omi_test omi_integration \
    -e 'SELECT 1' >/dev/null 2>&1; then break; fi
  test "$attempt" -lt 90
  sleep 2
done
mapping=$(docker port "$db" 3306/tcp | head -n1)
port=${mapping##*:}
dsn="omi_test:$test_password@tcp(127.0.0.1:$port)"
OMI_TEST_MYSQL_DSN="$dsn/omi_integration?parseTime=true" make integration
for run in $(seq 1 10); do
  schema="omi_rooms_$run"
  docker exec -e MYSQL_PWD="$root_password" "$db" mysql -uroot \
    -e "CREATE DATABASE $schema; GRANT ALL ON $schema.* TO 'omi_test'@'%';"
  OMI_TEST_MYSQL_DSN="$dsn/$schema?parseTime=true" \
    go test -race -v -count=1 -parallel=12 ./internal/server -run '^TestMySQLConcurrentRooms$'
done
docker build -t omi-concurrency-verified .
```
