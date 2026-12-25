CREATE TABLE IF NOT EXISTS quick_tables (
 room_id CHAR(36) PRIMARY KEY,
 queue_name VARCHAR(16) NOT NULL,
 FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS club_contacts (
 owner_id CHAR(36) NOT NULL,
 friend_id CHAR(36) NOT NULL,
 PRIMARY KEY(owner_id,friend_id),
 FOREIGN KEY (owner_id) REFERENCES players(id),
 FOREIGN KEY (friend_id) REFERENCES players(id)
);
