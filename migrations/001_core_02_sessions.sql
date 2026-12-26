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
