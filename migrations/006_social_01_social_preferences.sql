CREATE TABLE IF NOT EXISTS social_preferences (
 owner_id CHAR(36) NOT NULL, peer_id CHAR(36) NOT NULL,
 muted BOOLEAN DEFAULT FALSE, blocked BOOLEAN DEFAULT FALSE,
 PRIMARY KEY(owner_id,peer_id)
);
