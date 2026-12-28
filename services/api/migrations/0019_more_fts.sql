-- Full-text indexes for resources, courses and communities.
--
-- Same shape as posts_fts (migration 0018) and for the same reasons: external content so the index stores terms
-- rather than a second copy of the text, porter stemming so "teach" finds "teaching", and all three triggers
-- because an external-content index without triggers goes stale silently.
--
-- One difference worth knowing: these tables have far fewer rows than posts, so the substring search they replace
-- was not slow — it was *unranked*. What changes here is quality: a course called "Passkeys: the basics" now
-- outranks a resource that merely mentions the word in passing.

CREATE VIRTUAL TABLE IF NOT EXISTS resources_fts USING fts5(
  title, description, content='resources', content_rowid='rowid', tokenize='porter unicode61'
);
INSERT INTO resources_fts(resources_fts) VALUES('rebuild');
CREATE TRIGGER IF NOT EXISTS resources_fts_ai AFTER INSERT ON resources BEGIN
  INSERT INTO resources_fts(rowid, title, description) VALUES (new.rowid, new.title, new.description);
END;
CREATE TRIGGER IF NOT EXISTS resources_fts_ad AFTER DELETE ON resources BEGIN
  INSERT INTO resources_fts(resources_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, old.description);
END;
CREATE TRIGGER IF NOT EXISTS resources_fts_au AFTER UPDATE ON resources BEGIN
  INSERT INTO resources_fts(resources_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, old.description);
  INSERT INTO resources_fts(rowid, title, description) VALUES (new.rowid, new.title, new.description);
END;

CREATE VIRTUAL TABLE IF NOT EXISTS courses_fts USING fts5(
  title, description, content='courses', content_rowid='rowid', tokenize='porter unicode61'
);
INSERT INTO courses_fts(courses_fts) VALUES('rebuild');
CREATE TRIGGER IF NOT EXISTS courses_fts_ai AFTER INSERT ON courses BEGIN
  INSERT INTO courses_fts(rowid, title, description) VALUES (new.rowid, new.title, new.description);
END;
CREATE TRIGGER IF NOT EXISTS courses_fts_ad AFTER DELETE ON courses BEGIN
  INSERT INTO courses_fts(courses_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, old.description);
END;
CREATE TRIGGER IF NOT EXISTS courses_fts_au AFTER UPDATE ON courses BEGIN
  INSERT INTO courses_fts(courses_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, old.description);
  INSERT INTO courses_fts(rowid, title, description) VALUES (new.rowid, new.title, new.description);
END;

-- Communities index name and description only. Their posts are a separate index, so a search matches a community
-- by what it says about itself, not by everything anyone ever wrote in it.
CREATE VIRTUAL TABLE IF NOT EXISTS communities_fts USING fts5(
  name, description, content='communities', content_rowid='rowid', tokenize='porter unicode61'
);
INSERT INTO communities_fts(communities_fts) VALUES('rebuild');
CREATE TRIGGER IF NOT EXISTS communities_fts_ai AFTER INSERT ON communities BEGIN
  INSERT INTO communities_fts(rowid, name, description) VALUES (new.rowid, new.name, new.description);
END;
CREATE TRIGGER IF NOT EXISTS communities_fts_ad AFTER DELETE ON communities BEGIN
  INSERT INTO communities_fts(communities_fts, rowid, name, description) VALUES ('delete', old.rowid, old.name, old.description);
END;
CREATE TRIGGER IF NOT EXISTS communities_fts_au AFTER UPDATE ON communities BEGIN
  INSERT INTO communities_fts(communities_fts, rowid, name, description) VALUES ('delete', old.rowid, old.name, old.description);
  INSERT INTO communities_fts(rowid, name, description) VALUES (new.rowid, new.name, new.description);
END;
