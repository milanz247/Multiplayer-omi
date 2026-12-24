# MySQL schema

MySQL 8 uses UTF-8 via `utf8mb4_0900_ai_ci`; persisted dates use UTC and microsecond resolution. `database/sql` manages a bounded connection pool and uses parameterized queries. The runtime DB user only needs DML on the app database. A separate user applies numbered embedded migrations.

```mermaid
erDiagram
  players ||--o{ sessions : owns
  sessions ||--o{ ws_tickets : authorizes
  players ||--o{ rooms : hosts
  rooms ||--o{ room_members : includes
  players ||--o| room_members : occupies
  rooms ||--o{ games : retains
  games ||--|{ game_players : records
  players ||--o{ game_players : participated
  games ||--|| game_snapshots : recovers_from
  games ||--o{ game_events : logs
  players ||--o{ action_receipts : deduplicates
```

| Table | Contents and invariants |
| --- | --- |
| players / sessions | Guest identity and independently hashed access and refresh secrets, expiry and revocation |
| ws_tickets | Hashed, single-use socket credentials bound to a session |
| rooms | Active partial uniqueness through generated `active_code`, host, status, settings, due time and current game pointer |
| room_members | One active room per player; unique seat per room; team derived from seat; presence, readiness and rematch vote |
| games / game_players | Immutable game ID and starting seats, rules version, status and final result |
| game_snapshots | Latest internal engine state, deck, hands, game version and timer deadlines |
| game_events | Ordered public event ledger, indexed by game, version and event order |
| action_receipts | Unique request ID per authenticated player, command fingerprint and committed action result |
| schema_migrations | Applied SQL migrations and UTC application time |

The event ledger supplies hand, trick and card history through public typed payloads. It stores the completed trick’s seats, cards and winner, including explicit hand and trick numbers. The snapshot contains private material for recovery and stays behind the service’s per-player DTO. Restrict production database and backup access accordingly. Completed and abandoned matches remain available by ID after a lobby expires.

The migration process holds a connection-scoped migration lock and records applied files after their statements finish. MySQL commits DDL independently, so new migrations must be retryable. The initial migration uses repeatable DDL. Tickets and expired sessions are swept periodically, and unneeded action receipts age out after seven days while unfinished game receipts are retained.
