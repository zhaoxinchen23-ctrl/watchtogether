CREATE TABLE rooms(id TEXT PRIMARY KEY, host TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', position REAL NOT NULL DEFAULT 0, playing INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE members(room TEXT NOT NULL, token TEXT NOT NULL, name TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(room,token));
--> statement-breakpoint
CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, sender TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX events_room ON events(room,id);
