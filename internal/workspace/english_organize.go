package workspace

import (
	"database/sql"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"
)

type wordbook struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Revision int      `json:"revision"`
	WordIDs  []string `json:"wordIds"`
}

func (w *Workspace) getWord(rw http.ResponseWriter, r *http.Request) {
	w.respondWord(rw, r, 200, r.PathValue("id"))
}

func (w *Workspace) organizeWord(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		Favorite, Archived *bool
		PersonalNote       *string
		Revision           int
	}
	if !readJSON(rw, r, 64<<10, &input) {
		return
	}
	if input.Revision < 1 || (input.Favorite == nil && input.Archived == nil && input.PersonalNote == nil) ||
		(input.PersonalNote != nil && utf8.RuneCountInString(*input.PersonalNote) > 4000) {
		fail(rw, 400, "请检查词条管理内容，个人笔记最多 4000 字")
		return
	}
	ctx, id := r.Context(), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		return requireWordChange(tx.ExecContext(ctx, `UPDATE words SET favorite=coalesce(?,favorite),
			personal_note=coalesce(?,personal_note),archived=coalesce(?,archived),revision=revision+1
			WHERE id=? AND revision=? AND merged_into IS NULL`, input.Favorite, input.PersonalNote, input.Archived, id, input.Revision))
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func (w *Workspace) listWordbooks(rw http.ResponseWriter, r *http.Request) {
	rows, err := w.db.QueryContext(r.Context(), `SELECT b.id,b.name,b.revision,coalesce(item.word_id,'')
		FROM wordbooks b LEFT JOIN (wordbook_items item JOIN words ON item.word_id=words.id AND words.merged_into IS NULL)
		ON item.book_id=b.id ORDER BY b.name_key,b.id,item.rowid`)
	if err != nil {
		wordError(rw, err)
		return
	}
	defer rows.Close()
	books := []wordbook{}
	for rows.Next() {
		var book wordbook
		var member string
		if err = rows.Scan(&book.ID, &book.Name, &book.Revision, &member); err != nil {
			wordError(rw, err)
			return
		}
		if len(books) == 0 || books[len(books)-1].ID != book.ID {
			book.WordIDs = []string{}
			books = append(books, book)
		}
		if member != "" {
			last := &books[len(books)-1]
			last.WordIDs = append(last.WordIDs, member)
		}
	}
	if err = rows.Err(); err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, books)
}

func (w *Workspace) saveWordbook(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		Name     string
		Revision int
	}
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	name := strings.Join(strings.Fields(input.Name), " ")
	id := r.PathValue("book")
	if name == "" || utf8.RuneCountInString(name) > 60 || (id != "" && input.Revision < 1) {
		fail(rw, 400, "词集名称需要 1 至 60 个字符")
		return
	}
	ctx, nameKey := r.Context(), normalizedWord(name)
	status := 200
	if id == "" {
		id, status = newID(), 201
	}
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		var exists bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM wordbooks WHERE name_key=? AND id<>?)", nameKey, id).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return wordProblem{409, "已有同名词集"}
		}
		if status == 201 {
			_, err := tx.ExecContext(ctx, "INSERT INTO wordbooks(id,name,name_key) VALUES(?,?,?)", id, name, nameKey)
			return err
		}
		return requireWordChange(tx.ExecContext(ctx, "UPDATE wordbooks SET name=?,name_key=?,revision=revision+1 WHERE id=? AND revision=?", name, nameKey, id, input.Revision))
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, status, map[string]string{"id": id})
}

func (w *Workspace) deleteWordbook(rw http.ResponseWriter, r *http.Request) {
	revision, err := strconv.Atoi(r.URL.Query().Get("revision"))
	if err != nil || revision < 1 {
		fail(rw, 400, "请刷新词集后重试")
		return
	}
	err = w.wordWrite(r.Context(), func(tx *sql.Tx) error {
		return requireWordChange(tx.ExecContext(r.Context(), "DELETE FROM wordbooks WHERE id=? AND revision=?", r.PathValue("book"), revision))
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]bool{"ok": true})
}

func (w *Workspace) setWordbookItem(rw http.ResponseWriter, r *http.Request) {
	var input struct{ Included *bool }
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	if input.Included == nil {
		fail(rw, 400, "请选择添加或移除词条")
		return
	}
	ctx, book, id := r.Context(), r.PathValue("book"), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wordbooks WHERE id=?)
			AND EXISTS(SELECT 1 FROM words WHERE id=? AND merged_into IS NULL)`, book, id).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return wordProblem{404, "词集或词条已变更"}
		}
		if *input.Included {
			_, err := tx.ExecContext(ctx, "INSERT INTO wordbook_items(book_id,word_id) VALUES(?,?) ON CONFLICT DO NOTHING", book, id)
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM wordbook_items WHERE book_id=? AND word_id=?", book, id)
		return err
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]bool{"ok": true})
}

func (w *Workspace) wordReviewHistory(rw http.ResponseWriter, r *http.Request) {
	type entry struct {
		Rating      string `json:"rating"`
		ReviewedAt  string `json:"reviewedAt"`
		OldInterval int    `json:"oldInterval"`
		NewInterval int    `json:"newInterval"`
		DueAt       string `json:"dueAt"`
	}
	rows, err := w.db.QueryContext(r.Context(), `SELECT rating,reviewed_at,old_interval,new_interval,new_due
		FROM word_review_history WHERE word_id=? AND undone_at IS NULL ORDER BY word_revision DESC LIMIT 30`, r.PathValue("id"))
	if err != nil {
		wordError(rw, err)
		return
	}
	defer rows.Close()
	result := []entry{}
	for rows.Next() {
		var item entry
		if err = rows.Scan(&item.Rating, &item.ReviewedAt, &item.OldInterval, &item.NewInterval, &item.DueAt); err != nil {
			wordError(rw, err)
			return
		}
		result = append(result, item)
	}
	if err = rows.Err(); err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, result)
}
