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
