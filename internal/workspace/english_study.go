package workspace

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/csv"
	"fmt"
	"net/http"
	"strings"
	"sync"
)

//go:embed lexicon/cet6.csv
var cet6CSV string

//go:embed lexicon/cet6-high-frequency.csv
var cet6FrequencyCSV string

//go:embed lexicon/cet6-common-phrases.csv
var cet6PhrasesCSV string

//go:embed lexicon/lemmas.tsv
var lemmaTSV string

const cet6BookID = "647444b43feb41c69174394c3160916e"
const cet6BookName = "六级备考词书"
const cet6FrequencyBookID = "5447e27861774f7c904634f79588d8ed"
const cet6PhrasesBookID = "bc6055ae760444acbf898824eab5cfa1"
const cet6PriorityScope = "cet6-priority"

type studyPreset struct {
	id, name, data string
}

var englishLemmas = sync.OnceValue(func() map[string]string {
	lemmas := make(map[string]string)
	for line := range strings.SplitSeq(lemmaTSV, "\n") {
		if term, base, ok := strings.Cut(line, "\t"); ok {
			lemmas[term] = base
		}
	}
	return lemmas
})

func (w *Workspace) englishLemma(rw http.ResponseWriter, r *http.Request) {
	term := strings.TrimSpace(r.URL.Query().Get("term"))
	if len(term) > 500 {
		fail(rw, 400, "词形过长")
		return
	}
	respond(rw, 200, map[string]string{"lemma": englishLemmas()[normalizedWord(term)]})
}

func (w *Workspace) addCET6Wordbook(rw http.ResponseWriter, r *http.Request) {
	w.installStudyPresets(rw, r, cet6BookID, []studyPreset{{cet6BookID, cet6BookName, cet6CSV}})
}

func (w *Workspace) addCET6Priority(rw http.ResponseWriter, r *http.Request) {
	w.installStudyPresets(rw, r, cet6PriorityScope, []studyPreset{
		{cet6FrequencyBookID, "六级高频词 500", cet6FrequencyCSV},
		{cet6PhrasesBookID, "六级常用短语", cet6PhrasesCSV},
	})
}

func (w *Workspace) installStudyPresets(rw http.ResponseWriter, r *http.Request, scope string, presets []studyPreset) {
	ctx := r.Context()
	total := 0
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		for _, preset := range presets {
			count, err := installStudyBook(ctx, tx, preset)
			if err != nil {
				return err
			}
			total += count
		}
		return nil
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]any{"id": scope, "size": total})
}

func installStudyBook(ctx context.Context, tx *sql.Tx, preset studyPreset) (int, error) {
	entries, err := csv.NewReader(strings.NewReader(preset.data)).ReadAll()
	if err != nil {
		return 0, err
	}
	var exists bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM wordbooks WHERE id=?)", preset.id).Scan(&exists); err != nil || exists {
		return len(entries), err
	}
	name := preset.name
	for number := 2; ; number++ {
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM wordbooks WHERE name_key=?)", normalizedWord(name)).Scan(&exists); err != nil {
			return 0, err
		}
		if !exists {
			break
		}
		name = fmt.Sprintf("%s（%d）", preset.name, number)
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO wordbooks(id,name,name_key) VALUES(?,?,?)", preset.id, name, normalizedWord(name)); err != nil {
		return 0, err
	}
	return len(entries), populateStudyWordbook(ctx, tx, preset.id, entries)
}

func populateStudyWordbook(ctx context.Context, tx *sql.Tx, bookID string, entries [][]string) error {
	rows, err := tx.QueryContext(ctx, `SELECT normalized_term,id FROM words WHERE merged_into IS NULL
		ORDER BY archived DESC, interval_days, id DESC`)
	if err != nil {
		return err
	}
	words := make(map[string]string)
	for rows.Next() {
		var term, id string
		if err := rows.Scan(&term, &id); err != nil {
			rows.Close()
			return err
		}
		words[term] = id
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	insert, err := tx.PrepareContext(ctx, "INSERT INTO words(id,term,normalized_term,meaning,due_at) VALUES(?,?,?,?,?)")
	if err != nil {
		return err
	}
	defer insert.Close()
	link, err := tx.PrepareContext(ctx, "INSERT INTO wordbook_items(book_id,word_id) VALUES(?,?) ON CONFLICT DO NOTHING")
	if err != nil {
		return err
	}
	defer link.Close()
	for _, entry := range entries {
		term, meaning := entry[0], entry[1]
		key := normalizedWord(term)
		id := words[key]
		if id == "" {
			id = newID()
			if _, err := insert.ExecContext(ctx, id, term, key, meaning, now()); err != nil {
				return err
			}
			words[key] = id
		}
		if _, err := link.ExecContext(ctx, bookID, id); err != nil {
			return err
		}
	}
	return nil
}
