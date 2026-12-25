CREATE TABLE IF NOT EXISTS player_avatars (
 player_id CHAR(36) PRIMARY KEY,
 avatar_id VARCHAR(16) NOT NULL,
 FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);
