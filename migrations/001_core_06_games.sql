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
