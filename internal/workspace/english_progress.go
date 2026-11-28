package workspace

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// This table is independent of the vocabulary schema. Older builds can still
// open the same workspace and use the vocabulary tables.
const englishLearningEventsSchema = `
CREATE TABLE IF NOT EXISTS english_learning_events (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('collected','drill','reading','writing','context')),
    occurred_at TEXT NOT NULL,
    correct INTEGER,
    CHECK((kind = 'drill' AND correct IS NOT NULL AND correct IN (0,1)) OR
          (kind <> 'drill' AND correct IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS english_learning_events_date ON english_learning_events(occurred_at);
`

type englishProgressDay struct {
	Date      string `json:"date"`
	Collected int    `json:"collected"`
	Reviewed  int    `json:"reviewed"`
	Known     int    `json:"known"`
	Drills    int    `json:"drills"`
	Correct   int    `json:"correct"`
	Reading   int    `json:"reading"`
	Writing   int    `json:"writing"`
	Context   int    `json:"context"`
}

func recordCollectedWord(ctx context.Context, tx *sql.Tx, id, occurredAt string) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO english_learning_events(id,kind,occurred_at) VALUES(?,'collected',?)", id, occurredAt)
	return err
}

func (w *Workspace) recordEnglishPractice(rw http.ResponseWriter, r *http.Request) {
	var event struct {
		ID      string `json:"id"`
		Kind    string `json:"kind"`
		Correct *bool  `json:"correct"`
	}
	if !readJSON(rw, r, 2048, &event) {
		return
	}
	switch event.Kind {
	case "drill", "reading", "writing", "context":
	default:
		fail(rw, 400, "学习记录类型无效")
		return
	}
	// The renderer provides a UUID so retrying the same activity is safe.
	id := strings.ReplaceAll(event.ID, "-", "")
	if !validID(id, 32) || len(event.ID) > 36 || (event.Kind == "drill") != (event.Correct != nil) {
		fail(rw, 400, "学习记录内容无效")
		return
	}
	// Keep renderer-supplied IDs separate from word IDs.
	_, err := w.db.ExecContext(r.Context(), `INSERT INTO english_learning_events(id,kind,occurred_at,correct)
		VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING`, "practice/"+id, event.Kind, now(), event.Correct)
	if err != nil {
		databaseError(rw, err)
		return
	}
	rw.WriteHeader(http.StatusNoContent)
}

func (w *Workspace) englishProgress(rw http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	days, dayErr := strconv.Atoi(params.Get("days"))
	offset, offsetErr := strconv.Atoi(params.Get("offset"))
	if dayErr != nil || (days != 7 && days != 30) || offsetErr != nil || offset < -14*60 || offset > 14*60 {
		fail(rw, 400, "学习记录日期范围无效")
		return
	}
	progress, err := w.readEnglishProgress(r.Context(), time.Now(), days, offset)
	if err != nil {
		databaseError(rw, err)
		return
	}
	respond(rw, 200, map[string]any{"days": progress})
}

func (w *Workspace) readEnglishProgress(ctx context.Context, clock time.Time, days, offset int) ([]englishProgressDay, error) {
	local := clock.In(time.FixedZone("", offset*60))
	tomorrow := time.Date(local.Year(), local.Month(), local.Day()+1, 0, 0, 0, 0, local.Location())
	first := tomorrow.AddDate(0, 0, -days)
	progress := make([]englishProgressDay, days)
	byDay := make(map[string]int, days)
	for i := range days {
		day := first.AddDate(0, 0, i).Format(time.DateOnly)
		progress[i].Date = day
		byDay[day] = i
	}
	modifier := fmt.Sprintf("%+d minutes", offset)
	// Imported ratings can carry a UTC offset. The wider indexed date filter
	// finds those rows. SQLite computes the real local day before aggregation.
	rows, err := w.db.QueryContext(ctx, `WITH activity AS (
		SELECT date(occurred_at,?) AS day, kind, coalesce(correct,0) AS correct
		  FROM english_learning_events WHERE occurred_at>=? AND occurred_at<?
		UNION ALL
		SELECT date(reviewed_at,?), 'review', rating='known'
		  FROM word_review_history WHERE reviewed_at>=? AND reviewed_at<? AND undone_at IS NULL
	)
	SELECT day,sum(kind='collected'),sum(kind='review'),sum(kind='review' AND correct),
		sum(kind='drill'),sum(kind='drill' AND correct),sum(kind='reading'),sum(kind='writing'),sum(kind='context')
	FROM activity WHERE day IS NOT NULL GROUP BY day`,
		modifier, first.UTC().Format("2006-01-02T15:04:05.000Z"), tomorrow.UTC().Format("2006-01-02T15:04:05.000Z"),
		modifier, first.UTC().AddDate(0, 0, -1).Format(time.DateOnly), tomorrow.UTC().AddDate(0, 0, 2).Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var day englishProgressDay
		if err := rows.Scan(&day.Date, &day.Collected, &day.Reviewed, &day.Known, &day.Drills, &day.Correct,
			&day.Reading, &day.Writing, &day.Context); err != nil {
			return nil, err
		}
		if i, found := byDay[day.Date]; found {
			progress[i] = day
		}
	}
	return progress, rows.Err()
}
