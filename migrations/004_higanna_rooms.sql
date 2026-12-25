CREATE TABLE IF NOT EXISTS higanna_rooms (
 room_code CHAR(6) PRIMARY KEY,
 voice_id CHAR(36) NOT NULL UNIQUE,
 game_json JSON NOT NULL,
 seats_json JSON NOT NULL,
 expires_at DATETIME(6) NOT NULL,
 bot_at DATETIME(6) NOT NULL,
 INDEX higanna_expiration (expires_at)
);
