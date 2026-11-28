package workspace

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

type WordOccurrence struct {
	ID          string `json:"id"`
	WordID      string `json:"wordId"`
	PaperID     string `json:"paperId"`
	PaperTitle  string `json:"paperTitle"`
	Available   bool   `json:"available"`
	Page        int    `json:"page"`
	Quote       string `json:"quote"`
	Before      string `json:"before,omitempty"`
	After       string `json:"after,omitempty"`
	ExcerptKind string `json:"excerptKind"`
	Context     string `json:"context"`
	Explanation string `json:"explanation"`
	Model       string `json:"model"`
	Revision    int    `json:"revision"`
	CreatedAt   string `json:"createdAt,omitempty"`
}

type wordProblem struct {
	status  int
	message string
}

func (e wordProblem) Error() string { return e.message }

func wordError(rw http.ResponseWriter, err error) {
	var problem wordProblem
	switch {
	case errors.As(err, &problem):
		fail(rw, problem.status, problem.message)
	case errors.Is(err, sql.ErrNoRows):
		fail(rw, 404, "词条或出处不可用")
	default:
		databaseError(rw, err)
	}
}

func (w *Workspace) wordWrite(ctx context.Context, write func(*sql.Tx) error) error {
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := write(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func normalizedWord(term string) string {
	return norm.NFC.String(cases.Fold().String(strings.Join(strings.Fields(norm.NFC.String(term)), " ")))
}

func normalizeLegacyWords(tx *sql.Tx) error {
	rows, err := tx.Query("SELECT id,term FROM words")
	if err != nil {
		return err
	}
	var terms [][2]string
	for rows.Next() {
		var item [2]string
		if err := rows.Scan(&item[0], &item[1]); err != nil {
			rows.Close()
			return err
		}
		terms = append(terms, item)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, item := range terms {
		if _, err := tx.Exec("UPDATE words SET normalized_term=? WHERE id=?", normalizedWord(item[1]), item[0]); err != nil {
			return err
		}
	}
	return nil
}

const occurrenceSelect = `SELECT o.id,o.word_id,o.paper_id,coalesce(p.title,o.source_title),p.id IS NOT NULL AND p.deleted_at IS NULL,
	o.page,o.quote,o.context_before,o.context_after,o.excerpt_kind,o.supplied_context,o.explanation,o.explanation_model,o.revision,o.created_at
	FROM word_occurrences o LEFT JOIN papers p ON p.id=o.paper_id JOIN words w ON w.id=o.word_id`

func (w *Workspace) readOccurrences(ctx context.Context, id string) ([]WordOccurrence, error) {
	query := occurrenceSelect + " WHERE w.merged_into IS NULL"
	var args []any
	if id != "" {
		query += " AND o.word_id=?"
		args = append(args, id)
	}
	rows, err := w.db.QueryContext(ctx, query+" ORDER BY o.created_at,o.id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanOccurrences(rows)
}

func scanOccurrences(rows *sql.Rows) ([]WordOccurrence, error) {
	items := []WordOccurrence{}
	for rows.Next() {
		var o WordOccurrence
		if err := rows.Scan(&o.ID, &o.WordID, &o.PaperID, &o.PaperTitle, &o.Available, &o.Page, &o.Quote, &o.Before, &o.After, &o.ExcerptKind, &o.Context, &o.Explanation, &o.Model, &o.Revision, &o.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, o)
	}
	return items, rows.Err()
}

func (w *Workspace) wordOccurrences(rw http.ResponseWriter, r *http.Request) {
	items, err := w.readOccurrences(r.Context(), r.PathValue("id"))
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, items)
}

func (w *Workspace) wordSnapshot(ctx context.Context, id string) (Word, error) {
	word, err := scanWord(w.db.QueryRowContext(ctx, wordSelect+" WHERE id=? AND merged_into IS NULL", id))
	if err != nil {
		return word, err
	}
	word.Occurrences, err = w.readOccurrences(ctx, id)
	return word, err
}

func (w *Workspace) respondWord(rw http.ResponseWriter, r *http.Request, status int, id string) {
	word, err := w.wordSnapshot(r.Context(), id)
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, status, word)
}

type wordCaptureInput struct {
	ID           string       `json:"id"`
	DueAt        string       `json:"dueAt"`
	Interval     int          `json:"interval"`
	Revision     int          `json:"revision"`
	Term         string       `json:"term"`
	Meaning      string       `json:"meaning"`
	MeaningModel string       `json:"meaningModel"`
	WordID       string       `json:"wordId"`
	PaperID      string       `json:"paperId"`
	Page         int          `json:"page"`
	Quote        string       `json:"quote"`
	Before       string       `json:"before"`
	After        string       `json:"after"`
	ExcerptKind  string       `json:"excerptKind"`
	Profile      *WordProfile `json:"profile"`
}

type wordCandidate struct {
	ID      string `json:"id"`
	Term    string `json:"term"`
	Meaning string `json:"meaning"`
	DueAt   string `json:"dueAt"`
}

func (w *Workspace) createWord(rw http.ResponseWriter, r *http.Request)  { w.storeWord(rw, r, false) }
func (w *Workspace) captureWord(rw http.ResponseWriter, r *http.Request) { w.storeWord(rw, r, true) }

func (w *Workspace) storeWord(rw http.ResponseWriter, r *http.Request, capture bool) {
	var input wordCaptureInput
	if !readJSON(rw, r, 64<<10, &input) {
		return
	}
	input.Term = strings.TrimSpace(input.Term)
	input.Quote = strings.TrimSpace(input.Quote)
	input.Before = strings.TrimSpace(input.Before)
	input.After = strings.TrimSpace(input.After)
	input.Meaning = strings.TrimSpace(input.Meaning)
	if input.ExcerptKind == "" {
		input.ExcerptKind = "legacy"
	}
	folded := normalizedWord(input.Term)
	if folded == "" || len(input.Term) > 500 || len(input.Meaning) > 16000 || len(input.MeaningModel) > 260 || len(input.Quote) > 6000 ||
		len(input.Before) > 4000 || len(input.After) > 4000 ||
		((input.Before != "" || input.After != "") && (input.ExcerptKind != "sentence" || input.Quote == "" || input.PaperID == "")) ||
		(input.ExcerptKind != "selection" && input.ExcerptKind != "sentence" && input.ExcerptKind != "legacy") ||
		(input.PaperID == "" && (capture || input.Page != 0 || input.Quote != "")) ||
		(input.PaperID != "" && (!validID(input.PaperID, 64) || input.Page < 1 || input.Page > 100000 || capture && input.Quote == "")) {
		fail(rw, 400, "收词内容或来源无效")
		return
	}
	if input.Profile != nil && !input.Profile.valid() {
		fail(rw, 400, "待收录的词条格式不正确")
		return
	}
	ctx := r.Context()
	var id string
	var candidates []wordCandidate
	var existing, sourceAdded bool
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		if input.PaperID != "" {
			var found bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM papers WHERE id=? AND deleted_at IS NULL)", input.PaperID).Scan(&found); err != nil {
				return err
			}
			if !found {
				return wordProblem{404, "论文来源不可用"}
			}
		}
		rows, err := tx.QueryContext(ctx, "SELECT id,term,meaning,due_at FROM words WHERE normalized_term=? AND merged_into IS NULL ORDER BY id", folded)
		if err != nil {
			return err
		}
		for rows.Next() {
			var item wordCandidate
			if err := rows.Scan(&item.ID, &item.Term, &item.Meaning, &item.DueAt); err != nil {
				rows.Close()
				return err
			}
			candidates = append(candidates, item)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if input.WordID != "" {
			for _, candidate := range candidates {
				if candidate.ID == input.WordID {
					id = candidate.ID
					break
				}
			}
			if id == "" {
				return wordProblem{409, "所选词条已变化，请重新选择"}
			}
		} else if len(candidates) == 1 {
			id = candidates[0].ID
		} else if len(candidates) > 1 {
			return wordProblem{409, "发现多个历史词条，请选择此次收录的目标"}
		}
		existing = id != ""
		if !existing {
			id = newID()
			collectedAt := now()
			_, err := tx.ExecContext(ctx, "INSERT INTO words(id,term,normalized_term,meaning,meaning_model,due_at) VALUES(?,?,?,?,?,?)", id, input.Term, folded, input.Meaning, input.MeaningModel, collectedAt)
			if err != nil {
				return err
			}
			if err := recordCollectedWord(ctx, tx, id, collectedAt); err != nil {
				return err
			}
		}
		if existing {
			if _, err := tx.ExecContext(ctx, "UPDATE words SET archived=0,revision=revision+1 WHERE id=? AND archived=1", id); err != nil {
				return err
			}
		}
		if input.Profile != nil {
			current, err := scanWord(tx.QueryRowContext(ctx, wordSelect+" WHERE id=? AND merged_into IS NULL", id))
			if err != nil {
				return err
			}
			if current.Profile == nil {
				if err := saveNewWordProfile(ctx, tx, id, input.Profile, current); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, "UPDATE words SET revision=revision+1 WHERE id=?", id); err != nil {
					return err
				}
			}
		}
		if input.PaperID == "" {
			return nil
		}
		result, err := tx.ExecContext(ctx, `INSERT INTO word_occurrences(id,word_id,paper_id,page,quote,excerpt_kind,created_at,context_before,context_after,source_title)
		VALUES(?,?,?,?,?,?,?,?,?,(SELECT title FROM papers WHERE id=?)) ON CONFLICT(word_id,paper_id,page,quote) DO NOTHING`,
			newID(), id, input.PaperID, input.Page, input.Quote, input.ExcerptKind, now(), input.Before, input.After, input.PaperID)
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return err
		}
		sourceAdded = n > 0
		if !sourceAdded {
			return fillAdjacentSentences(ctx, tx, id, input)
		}
		return syncWordSource(ctx, tx, id)
	})
	if err != nil {
		if input.WordID == "" && len(candidates) > 1 {
			respond(rw, 409, map[string]any{"error": err.Error(), "candidates": candidates})
		} else {
			wordError(rw, err)
		}
		return
	}
	status := 201
	if existing && !sourceAdded {
		status = 200
	}
	if !capture {
		w.respondWord(rw, r, status, id)
		return
	}
	word, err := w.wordSnapshot(ctx, id)
	if err != nil {
		wordError(rw, err)
		return
	}
	var occurrenceID string
	for _, o := range word.Occurrences {
		if o.PaperID == input.PaperID && o.Page == input.Page && o.Quote == input.Quote {
			occurrenceID = o.ID
			break
		}
	}
	respond(rw, status, map[string]any{"word": word, "existing": existing && !sourceAdded, "occurrenceId": occurrenceID})
}

func fillAdjacentSentences(ctx context.Context, tx *sql.Tx, id string, input wordCaptureInput) error {
	if input.Before == "" && input.After == "" {
		return nil
	}
	result, err := tx.ExecContext(ctx, `UPDATE word_occurrences SET
		context_before=coalesce(nullif(context_before,''),?),context_after=coalesce(nullif(context_after,''),?),
		excerpt_kind='sentence',revision=revision+1
		WHERE word_id=? AND paper_id=? AND page=? AND quote=?
		AND ((context_before='' AND ?<>'') OR (context_after='' AND ?<>''))`,
		input.Before, input.After, id, input.PaperID, input.Page, input.Quote, input.Before, input.After)
	if err != nil {
		return err
	}
	updated, err := result.RowsAffected()
	if err != nil || updated == 0 {
		return err
	}
	_, err = tx.ExecContext(ctx, "UPDATE words SET revision=revision+1 WHERE id=?", id)
	return err
}

// Maintain the original single-source projection for the existing callers.
func syncWordSource(ctx context.Context, tx *sql.Tx, id string) error {
	var paper sql.NullString
	var page int
	var quote string
	err := tx.QueryRowContext(ctx, `SELECT o.paper_id,o.page,o.quote FROM word_occurrences o JOIN papers p ON p.id=o.paper_id
		WHERE o.word_id=? ORDER BY o.created_at,o.id LIMIT 1`, id).Scan(&paper, &page, &quote)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	_, err = tx.ExecContext(ctx, "UPDATE words SET paper_id=?,page=?,quote=?,revision=revision+1 WHERE id=?", paper, page, quote, id)
	return err
}

func (w *Workspace) updateWordMeaning(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		Meaning  string
		Revision int
	}
	if !readJSON(rw, r, 32<<10, &input) {
		return
	}
	value := strings.TrimSpace(input.Meaning)
	if len(value) > 16000 {
		fail(rw, 400, "释义过长")
		return
	}
	id := r.PathValue("id")
	rv, err := w.db.ExecContext(r.Context(), `UPDATE words SET meaning=?,meaning_model='',revision=revision+1
		WHERE id=? AND revision=? AND merged_into IS NULL`, value, id, input.Revision)
	if err := requireWordChange(rv, err); err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func requireWordChange(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return wordProblem{409, "记录已更新，请刷新后重试"}
	}
	return err
}

func (w *Workspace) editWordField(rw http.ResponseWriter, r *http.Request) {
	var input struct{ Field, Value, Original, Model string }
	if !readJSON(rw, r, 48<<10, &input) {
		return
	}
	columns := map[string]string{"meaning": "meaning", "partOfSpeech": "part_of_speech", "collocations": "collocations"}
	column := columns[input.Field]
	if column == "" || len(input.Value) > 16000 || len(input.Original) > 16000 || len(input.Model) > 260 {
		fail(rw, 400, "词条字段无效")
		return
	}
	id := r.PathValue("id")
	result, err := w.db.ExecContext(r.Context(), "UPDATE words SET "+column+"=?,"+column+"_model=?,revision=revision+1 WHERE id=? AND "+column+"=? AND merged_into IS NULL",
		strings.TrimSpace(input.Value), input.Model, id, input.Original)
	if err := requireWordChange(result, err); err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func (w *Workspace) editWordOccurrence(rw http.ResponseWriter, r *http.Request) {
	var input struct{ Field, Value, Original, Model string }
	if !readJSON(rw, r, 48<<10, &input) {
		return
	}
	columns := map[string]string{"context": "supplied_context", "explanation": "explanation"}
	column := columns[input.Field]
	if column == "" || len(input.Value) > 6000 || len(input.Original) > 6000 || len(input.Model) > 260 {
		fail(rw, 400, "语境字段无效")
		return
	}
	ctx, id := r.Context(), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		query := "UPDATE word_occurrences SET " + column + "=?,revision=revision+1"
		args := []any{strings.TrimSpace(input.Value)}
		if input.Field == "explanation" {
			query += ",explanation_model=?"
			args = append(args, input.Model)
		}
		args = append(args, r.PathValue("occurrence"), id, input.Original)
		if err := requireWordChange(tx.ExecContext(ctx, query+" WHERE id=? AND word_id=? AND "+column+"=? AND word_id IN (SELECT id FROM words WHERE merged_into IS NULL)", args...)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "UPDATE words SET revision=revision+1 WHERE id=?", id)
		return err
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func (w *Workspace) deleteWordOccurrence(rw http.ResponseWriter, r *http.Request) {
	ctx, id := r.Context(), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		if err := requireWordChange(tx.ExecContext(ctx, "DELETE FROM word_occurrences WHERE id=? AND word_id=? AND word_id IN (SELECT id FROM words WHERE merged_into IS NULL)", r.PathValue("occurrence"), id)); err != nil {
			return err
		}
		return syncWordSource(ctx, tx, id)
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func (w *Workspace) mergeWords(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		OtherID                 string
		Revision, OtherRevision int
	}
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	ctx, id := r.Context(), r.PathValue("id")
	if id == input.OtherID || !validID(input.OtherID, 32) {
		fail(rw, 400, "请选择另一个同名词条")
		return
	}
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		var other string
		if err := tx.QueryRowContext(ctx, `SELECT b.id FROM words a JOIN words b ON a.normalized_term=b.normalized_term
			WHERE a.id=? AND a.revision=? AND b.id=? AND b.revision=? AND a.merged_into IS NULL AND b.merged_into IS NULL`,
			id, input.Revision, input.OtherID, input.OtherRevision).Scan(&other); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return wordProblem{409, "词条已变化，请重新预览后合并"}
			}
			return err
		}
		// Preserve the inactive row and its history, including overlapping occurrence edits.
		if _, err := tx.ExecContext(ctx, `UPDATE word_occurrences AS o SET word_id=? WHERE word_id=? AND NOT EXISTS
			(SELECT 1 FROM word_occurrences existing WHERE existing.word_id=? AND existing.paper_id=o.paper_id
			AND existing.page=o.page AND existing.quote=o.quote)`, id, other, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO wordbook_items(book_id,word_id)
			SELECT book_id,? FROM wordbook_items WHERE word_id=? ON CONFLICT DO NOTHING`, id, other); err != nil {
			return err
		}
		var keptNote, otherNote string
		var otherFavorite bool
		if err := tx.QueryRowContext(ctx, `SELECT a.personal_note,b.personal_note,b.favorite FROM words a,words b
			WHERE a.id=? AND b.id=?`, id, other).Scan(&keptNote, &otherNote, &otherFavorite); err != nil {
			return err
		}
		if otherNote != "" && otherNote != keptNote {
			if keptNote == "" {
				keptNote = otherNote
			} else {
				keptNote += "\n\n" + otherNote
			}
			if utf8.RuneCountInString(keptNote) > 4000 {
				return wordProblem{409, "合并后的个人笔记超过 4000 字，请先精简笔记"}
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE words SET personal_note=?,favorite=(favorite OR ?) WHERE id=?", keptNote, otherFavorite, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE words SET merged_into=?,revision=revision+1 WHERE id=?", id, other); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE words SET ai_profile=(SELECT ai_profile FROM words WHERE id=?) WHERE id=? AND ai_profile=''", other, id); err != nil {
			return err
		}
		return syncWordSource(ctx, tx, id)
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}
