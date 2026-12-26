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
