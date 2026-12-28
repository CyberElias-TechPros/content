-- FTS5 full-text index for posts.
--
-- Why this shape:
--
--  1. **External content (`content='posts'`).** The index stores terms, not a copy of the text, so it cannot drift
--     from the source or double our storage. D1's 500 MB database cap is the constraint that matters here.
--  2. **`content_rowid='rowid'`.** `posts` uses TEXT ids but every ordinary SQLite table still has an implicit
--     integer rowid — verified before relying on it. Using it avoids storing a second mapping table.
--  3. **Porter stemming.** "run" matches "running" and "runners", which is what a member actually expects from a
--     search box. `unicode61` keeps accented characters searchable.
--
-- The real hazard with an external-content FTS table is staleness: **without triggers the index silently stops
-- matching new posts**, and nothing in the app looks broken — search just quietly returns less. That is why all
-- three triggers exist below, and why the rebuild runs once here to cover everything written before today.
--
-- Note the `'delete'` command in the update and delete triggers: for external content FTS5 needs the *old*
-- values to remove the correct terms. Passing the new ones corrupts the index in a way that only shows up later.

CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
  title,
  body,
  content='posts',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

-- Backfill: index every post that already exists.
INSERT INTO posts_fts(posts_fts) VALUES('rebuild');

CREATE TRIGGER IF NOT EXISTS posts_fts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;

CREATE TRIGGER IF NOT EXISTS posts_fts_ad AFTER DELETE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
END;

CREATE TRIGGER IF NOT EXISTS posts_fts_au AFTER UPDATE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
  INSERT INTO posts_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;
