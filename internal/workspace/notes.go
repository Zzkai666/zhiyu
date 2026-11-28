package workspace

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

type Note struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	PaperID   string `json:"paperId"`
	Page      int    `json:"page"`
	Quote     string `json:"quote"`
	UpdatedAt string `json:"updatedAt"`
	Revision  int    `json:"revision"`
	Deleted   bool   `json:"deleted"`
}

func (w *Workspace) listNotes(rw http.ResponseWriter, r *http.Request) {
	rows, err := w.db.QueryContext(r.Context(), `SELECT id,title,body,coalesce(paper_id,''),page,quote,updated_at,revision,deleted_at IS NOT NULL FROM notes ORDER BY updated_at DESC,id`)
	if err != nil {
		databaseError(rw, err)
		return
	}
	defer rows.Close()
	notes := []Note{}
	for rows.Next() {
		var n Note
		if err := rows.Scan(&n.ID, &n.Title, &n.Body, &n.PaperID, &n.Page, &n.Quote, &n.UpdatedAt, &n.Revision, &n.Deleted); err != nil {
			databaseError(rw, err)
			return
		}
		notes = append(notes, n)
	}
	if err := rows.Err(); err != nil {
		databaseError(rw, err)
		return
	}
	respond(rw, 200, notes)
}

func readNote(rw http.ResponseWriter, r *http.Request, n *Note) bool {
	if !readJSON(rw, r, 1<<20, n) {
		return false
	}
	n.Title = strings.TrimSpace(n.Title)
	if n.Title == "" || len(n.Title) > 1000 || len(n.Quote) > 32000 {
		fail(rw, 400, "请填写有效笔记标题")
		return false
	}
	return true
}

func (w *Workspace) createNote(rw http.ResponseWriter, r *http.Request) {
	var n Note
	if !readNote(rw, r, &n) {
		return
	}
	var source any
	if n.PaperID != "" {
		if !validID(n.PaperID, 64) || n.Page < 1 || n.Page > 100000 {
			fail(rw, 400, "笔记来源无效")
			return
		}
		source = n.PaperID
	} else if n.Page != 0 || n.Quote != "" {
		fail(rw, 400, "笔记来源无效")
		return
	}
	n.ID, n.UpdatedAt, n.Revision, n.Deleted = newID(), now(), 1, false
	res, err := w.db.ExecContext(r.Context(), `INSERT INTO notes(id,title,body,paper_id,page,quote,updated_at)
        SELECT ?,?,?,?,?,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM papers WHERE id=? AND deleted_at IS NULL)`,
		n.ID, n.Title, n.Body, source, n.Page, n.Quote, n.UpdatedAt, source, source)
	if err != nil {
		databaseError(rw, err)
		return
	}
	if count, _ := res.RowsAffected(); count != 1 {
		fail(rw, 404, "笔记来源不可用")
		return
	}
	respond(rw, 201, n)
}

func (w *Workspace) editNote(rw http.ResponseWriter, r *http.Request) {
	var n Note
	if !readNote(rw, r, &n) {
		return
	}
	n.ID = r.PathValue("id")
	tx, err := w.db.BeginTx(r.Context(), nil)
	if err != nil {
		databaseError(rw, err)
		return
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(r.Context(), `INSERT INTO note_history(note_id,revision,title,body,updated_at)
        SELECT id,revision,title,body,updated_at FROM notes WHERE id=? AND revision=?
        RETURNING revision`, n.ID, n.Revision).Scan(&n.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		fail(rw, 409, "笔记已更新，请刷新后重试")
		return
	}
	if err != nil {
		databaseError(rw, err)
		return
	}
	n.UpdatedAt = now()
	var deleted any
	if n.Deleted {
		deleted = n.UpdatedAt
	}
	err = tx.QueryRowContext(r.Context(), `UPDATE notes SET title=?,body=?,updated_at=?,deleted_at=?,revision=revision+1 WHERE id=?
        RETURNING revision,coalesce(paper_id,''),page,quote`, n.Title, n.Body, n.UpdatedAt, deleted, n.ID).Scan(&n.Revision, &n.PaperID, &n.Page, &n.Quote)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		databaseError(rw, err)
		return
	}
	respond(rw, 200, n)
}

func (w *Workspace) noteHistory(rw http.ResponseWriter, r *http.Request) {
	rows, err := w.db.QueryContext(r.Context(), `SELECT revision,title,body,updated_at FROM note_history WHERE note_id=? ORDER BY revision DESC`, r.PathValue("id"))
	if err != nil {
		databaseError(rw, err)
		return
	}
	defer rows.Close()
	notes := []Note{}
	for rows.Next() {
		var n Note
		if err := rows.Scan(&n.Revision, &n.Title, &n.Body, &n.UpdatedAt); err != nil {
			databaseError(rw, err)
			return
		}
		notes = append(notes, n)
	}
	if err := rows.Err(); err != nil {
		databaseError(rw, err)
		return
	}
	respond(rw, 200, notes)
}

type Word struct {
	ID                string           `json:"id"`
	Term              string           `json:"term"`
	NormalizedTerm    string           `json:"normalizedTerm"`
	Meaning           string           `json:"meaning"`
	PaperID           string           `json:"paperId"`
	Page              int              `json:"page"`
	Quote             string           `json:"quote"`
	DueAt             string           `json:"dueAt"`
	Interval          int              `json:"interval"`
	Revision          int              `json:"revision"`
	PartOfSpeech      string           `json:"partOfSpeech"`
	Collocations      string           `json:"collocations"`
	MeaningModel      string           `json:"meaningModel"`
	PartOfSpeechModel string           `json:"partOfSpeechModel"`
	CollocationsModel string           `json:"collocationsModel"`
	Occurrences       []WordOccurrence `json:"occurrences"`
	Profile           *WordProfile     `json:"profile,omitempty"`
	Favorite          bool             `json:"favorite"`
	PersonalNote      string           `json:"personalNote"`
	Archived          bool             `json:"archived"`
	LastRating        string           `json:"lastRating"`
	FirstReviewedAt   string           `json:"firstReviewedAt,omitempty"`
}

const wordSelect = `SELECT id,term,meaning,coalesce(paper_id,''),page,quote,due_at,interval_days,revision,
	part_of_speech,collocations,meaning_model,part_of_speech_model,collocations_model,normalized_term,ai_profile,
	favorite,personal_note,archived,coalesce((SELECT rating FROM word_review_history
	WHERE word_id=words.id AND undone_at IS NULL ORDER BY word_revision DESC LIMIT 1),''),
	coalesce((SELECT reviewed_at FROM word_review_history WHERE word_id=words.id AND undone_at IS NULL
	ORDER BY word_revision LIMIT 1),'') FROM words`

func scanWord(row interface{ Scan(...any) error }) (Word, error) {
	var v Word
	var profile string
	err := row.Scan(&v.ID, &v.Term, &v.Meaning, &v.PaperID, &v.Page, &v.Quote, &v.DueAt, &v.Interval, &v.Revision, &v.PartOfSpeech, &v.Collocations, &v.MeaningModel, &v.PartOfSpeechModel, &v.CollocationsModel, &v.NormalizedTerm, &profile, &v.Favorite, &v.PersonalNote, &v.Archived, &v.LastRating, &v.FirstReviewedAt)
	if err == nil && profile != "" {
		err = json.Unmarshal([]byte(profile), &v.Profile)
	}
	return v, err
}
func (w *Workspace) listWords(rw http.ResponseWriter, r *http.Request) {
	rows, err := w.db.QueryContext(r.Context(), wordSelect+" WHERE merged_into IS NULL ORDER BY due_at,id")
	if err != nil {
		databaseError(rw, err)
		return
	}
	defer rows.Close()
	words := []Word{}
	for rows.Next() {
		v, err := scanWord(rows)
		if err != nil {
			databaseError(rw, err)
			return
		}
		words = append(words, v)
	}
	if err := rows.Err(); err != nil {
		databaseError(rw, err)
		return
	}
	rows.Close()
	occurrences, err := w.readOccurrences(r.Context(), "")
	if err != nil {
		databaseError(rw, err)
		return
	}
	byWord := make(map[string][]WordOccurrence)
	for _, occurrence := range occurrences {
		byWord[occurrence.WordID] = append(byWord[occurrence.WordID], occurrence)
	}
	for index := range words {
		words[index].Occurrences = byWord[words[index].ID]
	}
	respond(rw, 200, words)
}
