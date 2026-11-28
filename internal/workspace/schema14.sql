ALTER TABLE words ADD COLUMN normalized_term TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN merged_into TEXT REFERENCES words(id);
ALTER TABLE words ADD COLUMN part_of_speech TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN collocations TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN meaning_model TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN part_of_speech_model TEXT NOT NULL DEFAULT '';
ALTER TABLE words ADD COLUMN collocations_model TEXT NOT NULL DEFAULT '';
CREATE INDEX words_normalized ON words(normalized_term) WHERE merged_into IS NULL;

CREATE TABLE word_occurrences (
    id TEXT PRIMARY KEY,
    word_id TEXT NOT NULL REFERENCES words(id),
    paper_id TEXT NOT NULL REFERENCES papers(id),
    page INTEGER NOT NULL CHECK(page > 0),
    quote TEXT NOT NULL,
    excerpt_kind TEXT NOT NULL DEFAULT 'legacy' CHECK(excerpt_kind IN ('sentence','selection','legacy')),
    supplied_context TEXT NOT NULL DEFAULT '',
    explanation TEXT NOT NULL DEFAULT '',
    explanation_model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    UNIQUE(word_id,paper_id,page,quote)
) STRICT;
INSERT INTO word_occurrences(id,word_id,paper_id,page,quote,created_at)
SELECT id,id,paper_id,page,quote,'' FROM words WHERE paper_id IS NOT NULL AND page > 0;

CREATE TABLE word_review_history (
    id TEXT PRIMARY KEY,
    word_id TEXT NOT NULL REFERENCES words(id),
    rating TEXT NOT NULL CHECK(rating IN ('again','hard','known')),
    reviewed_at TEXT NOT NULL,
    old_due TEXT NOT NULL,
    old_interval INTEGER NOT NULL,
    new_due TEXT NOT NULL,
    new_interval INTEGER NOT NULL,
    word_revision INTEGER NOT NULL,
    undone_at TEXT
) STRICT;
CREATE INDEX word_reviews_date ON word_review_history(reviewed_at);
CREATE INDEX word_reviews_revision ON word_review_history(word_id,word_revision);
PRAGMA user_version=14;
