ALTER TABLE word_occurrences ADD COLUMN context_before TEXT NOT NULL DEFAULT '';
ALTER TABLE word_occurrences ADD COLUMN context_after TEXT NOT NULL DEFAULT '';
PRAGMA user_version=17;
