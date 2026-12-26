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
