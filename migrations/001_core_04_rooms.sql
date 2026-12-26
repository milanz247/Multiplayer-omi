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
