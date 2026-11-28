CREATE TABLE portable_word_occurrences (
    id TEXT PRIMARY KEY,
    word_id TEXT NOT NULL REFERENCES words(id),
    paper_id TEXT NOT NULL,
    page INTEGER NOT NULL CHECK(page > 0),
    quote TEXT NOT NULL,
    excerpt_kind TEXT NOT NULL DEFAULT 'legacy' CHECK(excerpt_kind IN ('sentence','selection','legacy')),
    supplied_context TEXT NOT NULL DEFAULT '',
    explanation TEXT NOT NULL DEFAULT '',
    explanation_model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    context_before TEXT NOT NULL DEFAULT '',
    context_after TEXT NOT NULL DEFAULT '',
    source_title TEXT NOT NULL DEFAULT '',
    UNIQUE(word_id,paper_id,page,quote)
) STRICT;
INSERT INTO portable_word_occurrences
SELECT o.id,o.word_id,o.paper_id,o.page,o.quote,o.excerpt_kind,o.supplied_context,o.explanation,o.explanation_model,
    o.created_at,o.revision,o.context_before,o.context_after,coalesce(p.title,'')
FROM word_occurrences o LEFT JOIN papers p ON p.id=o.paper_id;
DROP TABLE word_occurrences;
ALTER TABLE portable_word_occurrences RENAME TO word_occurrences;
PRAGMA user_version=18;
