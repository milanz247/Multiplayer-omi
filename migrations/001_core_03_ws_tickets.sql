CREATE TABLE IF NOT EXISTS ws_tickets (
 token_hash BINARY(32) PRIMARY KEY,
 session_id CHAR(36) NOT NULL,
 expires_at DATETIME(6) NOT NULL,
 INDEX (expires_at),
 FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
