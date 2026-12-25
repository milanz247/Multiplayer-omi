-- Additional tables deliberately leave the original schema and four-player rooms intact.
CREATE TABLE IF NOT EXISTS room_modes (
 room_id CHAR(36) PRIMARY KEY,
 room_mode ENUM('duo') NOT NULL,
 FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bot_players (
 player_id CHAR(36) PRIMARY KEY,
 FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);
