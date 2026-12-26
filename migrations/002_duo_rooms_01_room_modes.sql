CREATE TABLE IF NOT EXISTS room_modes (
 room_id CHAR(36) PRIMARY KEY,
 room_mode ENUM('duo') NOT NULL,
 FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
