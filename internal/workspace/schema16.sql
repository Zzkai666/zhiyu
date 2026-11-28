ALTER TABLE words ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1));
ALTER TABLE words ADD COLUMN personal_note TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));

CREATE TABLE wordbooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE wordbook_items (
    book_id TEXT NOT NULL REFERENCES wordbooks(id) ON DELETE CASCADE,
    word_id TEXT NOT NULL REFERENCES words(id),
    PRIMARY KEY(book_id,word_id)
) STRICT;
CREATE INDEX wordbook_items_word ON wordbook_items(word_id);
PRAGMA user_version=16;
