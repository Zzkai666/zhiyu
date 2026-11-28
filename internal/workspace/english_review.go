package workspace

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"
)

func reviewInterval(rating string, interval int) int {
	interval = min(365, max(0, interval))
	switch rating {
	case "known":
		return min(365, max(1, 2*interval))
	case "hard":
		return min(365, max(1, (6*interval+4)/5))
	default:
		return 0
	}
}

func (w *Workspace) reviewWord(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		Known    *bool
		Rating   string
		Revision int
	}
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	legacy := input.Rating == "" && input.Known != nil
	if legacy {
		input.Rating = "again"
		if *input.Known {
			input.Rating = "known"
		}
	}
	if input.Rating != "again" && input.Rating != "hard" && input.Rating != "known" {
		fail(rw, 400, "复习评分无效")
		return
	}
	ctx, id := r.Context(), r.PathValue("id")
	historyID := newID()
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		word, err := scanWord(tx.QueryRowContext(ctx, wordSelect+" WHERE id=? AND merged_into IS NULL", id))
		if err != nil {
			return err
		}
		if word.Archived {
			return wordProblem{409, "请先恢复归档词条"}
		}
		if strings.TrimSpace(word.Meaning) == "" {
			var hasExplanation bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM word_occurrences WHERE word_id=? AND trim(explanation)<>'')", id).Scan(&hasExplanation); err != nil {
				return err
			}
			if !hasExplanation {
				return wordProblem{400, "请先补充释义"}
			}
		}
		clock := time.Now().UTC()
		delay := reviewInterval(input.Rating, word.Interval)
		due := clock.AddDate(0, 0, delay).Format("2006-01-02T15:04:05.000Z")
		if err := requireWordChange(tx.ExecContext(ctx, "UPDATE words SET due_at=?,interval_days=?,revision=revision+1 WHERE id=? AND revision=?",
			due, delay, id, input.Revision)); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO word_review_history(id,word_id,rating,reviewed_at,old_due,old_interval,new_due,new_interval,word_revision)
			VALUES(?,?,?,?,?,?,?,?,?)`, historyID, id, input.Rating, clock.Format("2006-01-02T15:04:05.000Z"), word.DueAt, word.Interval, due, delay, word.Revision+1)
		return err
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	if legacy {
		w.respondWord(rw, r, 200, id)
		return
	}
	word, err := w.wordSnapshot(ctx, id)
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]any{"word": word, "reviewId": historyID})
}

func (w *Workspace) undoWordReview(rw http.ResponseWriter, r *http.Request) {
	var input struct{ ReviewID string }
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	ctx, id := r.Context(), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		var latest, due, newDue string
		var delay, newDelay int
		err := tx.QueryRowContext(ctx, `SELECT id,old_due,old_interval,new_due,new_interval FROM word_review_history
			WHERE word_id=? AND undone_at IS NULL ORDER BY word_revision DESC LIMIT 1`, id).Scan(&latest, &due, &delay, &newDue, &newDelay)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if latest == "" || latest != input.ReviewID {
			return wordProblem{409, "这次评分已撤销或已有新的评分"}
		}
		if err := requireWordChange(tx.ExecContext(ctx, `UPDATE words SET due_at=?,interval_days=?,revision=revision+1
			WHERE id=? AND due_at=? AND interval_days=? AND merged_into IS NULL`, due, delay, id, newDue, newDelay)); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, "UPDATE word_review_history SET undone_at=? WHERE id=?", now(), latest)
		return err
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}

func (w *Workspace) wordReviews(rw http.ResponseWriter, r *http.Request) {
	start, err := time.Parse(time.RFC3339Nano, r.URL.Query().Get("from"))
	if err != nil {
		fail(rw, 400, "复习统计日期无效")
		return
	}
	end, err := time.Parse(time.RFC3339Nano, r.URL.Query().Get("until"))
	if err != nil || !end.After(start) || end.Sub(start) > 26*time.Hour {
		fail(rw, 400, "复习统计日期无效")
		return
	}
	const layout = "2006-01-02T15:04:05.000Z"
	var known, hard, again, total int
	err = w.db.QueryRowContext(r.Context(), `SELECT coalesce(sum(rating='known'),0),coalesce(sum(rating='hard'),0),
		coalesce(sum(rating='again'),0),count(DISTINCT word_id) FROM word_review_history
		WHERE reviewed_at>=? AND reviewed_at<? AND undone_at IS NULL`,
		start.UTC().Format(layout), end.UTC().Format(layout)).Scan(&known, &hard, &again, &total)
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]int{"known": known, "hard": hard, "again": again, "total": total})
}
