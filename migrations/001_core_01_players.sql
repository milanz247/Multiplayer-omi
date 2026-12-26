CREATE TABLE IF NOT EXISTS players (
 id CHAR(36) PRIMARY KEY,
 display_name VARCHAR(40) NOT NULL,
 created_at DATETIME(6) NOT NULL,
 updated_at DATETIME(6) NOT NULL,
 last_seen_at DATETIME(6) NOT NULL
);
