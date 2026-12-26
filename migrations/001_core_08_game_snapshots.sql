CREATE TABLE IF NOT EXISTS game_snapshots (
 game_id CHAR(36) PRIMARY KEY,
 state_version BIGINT NOT NULL,
 state_json JSON NOT NULL,
 turn_deadline DATETIME(6),
 recovery_deadline DATETIME(6),
 updated_at DATETIME(6) NOT NULL,
 FOREIGN KEY (game_id) REFERENCES games(id)
);
