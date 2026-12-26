CREATE TABLE IF NOT EXISTS club_contacts (
 owner_id CHAR(36) NOT NULL,
 friend_id CHAR(36) NOT NULL,
 PRIMARY KEY(owner_id,friend_id),
 FOREIGN KEY (owner_id) REFERENCES players(id),
 FOREIGN KEY (friend_id) REFERENCES players(id)
);
