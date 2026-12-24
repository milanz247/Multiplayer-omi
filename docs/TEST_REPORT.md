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
