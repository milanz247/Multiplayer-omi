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
