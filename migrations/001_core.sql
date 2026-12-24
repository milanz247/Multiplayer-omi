CREATE TABLE IF NOT EXISTS players (
 id CHAR(36) PRIMARY KEY,
 display_name VARCHAR(40) NOT NULL,
 created_at DATETIME(6) NOT NULL,
 updated_at DATETIME(6) NOT NULL,
 last_seen_at DATETIME(6) NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
 id CHAR(36) PRIMARY KEY,
 player_id CHAR(36) NOT NULL,
 access_hash BINARY(32) NOT NULL UNIQUE,
 refresh_hash BINARY(32) NOT NULL UNIQUE,
 access_expires DATETIME(6) NOT NULL,
 expires_at DATETIME(6) NOT NULL,
 revoked_at DATETIME(6),
 created_at DATETIME(6) NOT NULL,
 INDEX (expires_at),
 CONSTRAINT session_player_fk FOREIGN KEY (player_id) REFERENCES players(id)
);

CREATE TABLE IF NOT EXISTS ws_tickets (
 token_hash BINARY(32) PRIMARY KEY,
 session_id CHAR(36) NOT NULL,
 expires_at DATETIME(6) NOT NULL,
 INDEX (expires_at),
 FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rooms (
 id CHAR(36) PRIMARY KEY,
 room_code CHAR(6) NOT NULL,
 host_player_id CHAR(36) NOT NULL,
 status ENUM('WAITING','READY','IN_PROGRESS','COMPLETED','CLOSED','EXPIRED') NOT NULL,
 active_code CHAR(6) GENERATED ALWAYS AS (IF(status IN ('CLOSED','EXPIRED'),NULL,room_code)) STORED UNIQUE,
 settings_json JSON NOT NULL,
 version BIGINT NOT NULL,
 game_id CHAR(36),
 next_due DATETIME(6),
 created_at DATETIME(6) NOT NULL,
 updated_at DATETIME(6) NOT NULL,
 expires_at DATETIME(6) NOT NULL,
 INDEX (next_due),
 INDEX (status),
 FOREIGN KEY (host_player_id) REFERENCES players(id)
);

CREATE TABLE IF NOT EXISTS room_members (
 room_id CHAR(36) NOT NULL,
 player_id CHAR(36) NOT NULL,
 seat_number TINYINT NOT NULL CHECK (seat_number BETWEEN 0 AND 3),
 team_number TINYINT GENERATED ALWAYS AS (MOD(seat_number,2)) STORED,
 is_ready BOOLEAN NOT NULL,
 connection_id CHAR(36),
 reconnect_by DATETIME(6),
 rematch BOOLEAN NOT NULL,
 joined_at DATETIME(6) NOT NULL,
 PRIMARY KEY (room_id,player_id),
 UNIQUE (room_id,seat_number),
 UNIQUE (player_id),
 FOREIGN KEY (room_id) REFERENCES rooms(id),
 FOREIGN KEY (player_id) REFERENCES players(id)
);

CREATE TABLE IF NOT EXISTS games (
 id CHAR(36) PRIMARY KEY,
 room_id CHAR(36) NOT NULL,
 status VARCHAR(24) NOT NULL,
 rules_version VARCHAR(24) NOT NULL,
 state_version BIGINT NOT NULL,
 winning_team TINYINT CHECK (winning_team IN (0,1)),
 started_at DATETIME(6) NOT NULL,
 completed_at DATETIME(6),
 FOREIGN KEY (room_id) REFERENCES rooms(id),
 INDEX (room_id,started_at),
 INDEX (status)
);

CREATE TABLE IF NOT EXISTS game_players (
 game_id CHAR(36) NOT NULL,
 player_id CHAR(36) NOT NULL,
 display_name VARCHAR(40) NOT NULL,
 seat_number TINYINT NOT NULL CHECK (seat_number BETWEEN 0 AND 3),
 team_number TINYINT GENERATED ALWAYS AS (MOD(seat_number,2)) STORED,
 PRIMARY KEY (game_id,player_id),
 UNIQUE (game_id,seat_number),
 FOREIGN KEY (game_id) REFERENCES games(id),
 FOREIGN KEY (player_id) REFERENCES players(id)
);

CREATE TABLE IF NOT EXISTS game_snapshots (
 game_id CHAR(36) PRIMARY KEY,
 state_version BIGINT NOT NULL,
 state_json JSON NOT NULL,
 turn_deadline DATETIME(6),
 recovery_deadline DATETIME(6),
 updated_at DATETIME(6) NOT NULL,
 FOREIGN KEY (game_id) REFERENCES games(id)
);

CREATE TABLE IF NOT EXISTS game_events (
 id CHAR(36) PRIMARY KEY,
 game_id CHAR(36) NOT NULL,
 state_version BIGINT NOT NULL,
 event_order SMALLINT NOT NULL,
 event_type VARCHAR(40) NOT NULL,
 event_payload JSON NOT NULL,
 created_at DATETIME(6) NOT NULL,
 UNIQUE (game_id,state_version,event_order),
 FOREIGN KEY (game_id) REFERENCES games(id)
);

CREATE TABLE IF NOT EXISTS action_receipts (
 player_id CHAR(36) NOT NULL,
 request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 room_id CHAR(36),
 game_id CHAR(36),
 fingerprint BINARY(32) NOT NULL,
 result_json JSON NOT NULL,
 created_at DATETIME(6) NOT NULL,
 PRIMARY KEY (player_id,request_id),
 INDEX (created_at),
 FOREIGN KEY (player_id) REFERENCES players(id)
);
