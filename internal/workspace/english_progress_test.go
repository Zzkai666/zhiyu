package workspace

import (
	"reflect"
	"testing"
	"time"
)

func TestEnglishProgressTracksActivitiesOnceAndRetractsUndoneReviews(t *testing.T) {
	w, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.Close)
	h := w.Handler(testHost, testToken)
	word := readEnglishTestResult[Word](t, englishTestRequest(t, h, "POST", "/words", map[string]string{
		"term": "constraint", "meaning": "约束",
	}, 201))
	englishTestRequest(t, h, "POST", "/words", map[string]string{"term": "Constraint"}, 200)
	practice := map[string]any{"id": "029955f4-79ea-41a2-b192-494a7e5d92ff", "kind": "drill", "correct": true}
	englishTestRequest(t, h, "POST", "/words/progress", practice, 204)
	englishTestRequest(t, h, "POST", "/words/progress", practice, 204)
	englishTestRequest(t, h, "POST", "/words/progress", map[string]any{"id": newID(), "kind": "drill", "correct": false}, 204)
	englishTestRequest(t, h, "POST", "/words/progress", map[string]string{"id": newID(), "kind": "reading"}, 204)
	englishTestRequest(t, h, "POST", "/words/progress", map[string]string{"id": newID(), "kind": "drill"}, 400)
	path := "/words/" + word.ID
	review := readEnglishTestResult[struct{ ReviewID string }](t, englishTestRequest(t, h, "PATCH", path,
		map[string]any{"revision": word.Revision, "rating": "known"}, 200))
	daily := func(rangeDays int, path string) []englishProgressDay {
		t.Helper()
		result := readEnglishTestResult[struct {
			Days []englishProgressDay `json:"days"`
		}](t, englishTestRequest(t, h, "GET", path, nil, 200))
		if len(result.Days) != rangeDays {
			t.Fatalf("window %s returned %d days", path, len(result.Days))
		}
		return result.Days
	}
	days := daily(7, "/words/progress?days=7&offset=480")
	var totals englishProgressDay
	for _, day := range days {
		totals.Collected += day.Collected
		totals.Reviewed += day.Reviewed
		totals.Known += day.Known
		totals.Drills += day.Drills
		totals.Correct += day.Correct
		totals.Reading += day.Reading
	}
	if want := (englishProgressDay{Collected: 1, Reviewed: 1, Known: 1, Drills: 2, Correct: 1, Reading: 1}); totals != want {
		t.Fatalf("totals: got %+v want %+v", totals, want)
	}
	englishTestRequest(t, h, "POST", path+"/review/undo", map[string]string{"reviewId": review.ReviewID}, 200)
	for _, day := range daily(30, "/words/progress?days=30&offset=480") {
		if day.Reviewed != 0 || day.Known != 0 {
			t.Fatalf("undo did not retract review: %+v", day)
		}
	}
	englishTestRequest(t, h, "GET", "/words/progress?days=31&offset=480", nil, 400)
	englishTestRequest(t, h, "GET", "/words/progress?days=7&offset=999", nil, 400)
}

func TestEnglishProgressUsesLocalMidnightForEventsAndImportedRatings(t *testing.T) {
	w, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.Close)
	ctx := t.Context()
	_, err = w.db.ExecContext(ctx, `
		INSERT INTO words(id,term,meaning,due_at) VALUES('fixture','sample','示例','');
		INSERT INTO english_learning_events(id,kind,occurred_at) VALUES
			('one','writing','2026-11-24T15:59:59.999Z'),
			('two','context','2026-11-24T16:00:00.000Z'),
			('three','reading','2026-11-25T16:00:00.000Z');
		INSERT INTO word_review_history(id,word_id,rating,reviewed_at,old_due,old_interval,new_due,new_interval,word_revision,undone_at) VALUES
			('first','fixture','known','2026-11-24T11:59:59.999-04:00','',0,'',0,1,NULL),
			('second','fixture','again','2026-11-24T12:00:00-04:00','',0,'',0,2,NULL),
			('third','fixture','known','2026-11-24T16:00:55Z','',0,'',0,3,'2026-11-24T16:01:00Z');`)
	if err != nil {
		t.Fatal(err)
	}
	clock := time.Date(2026, 11, 24, 19, 0, 0, 0, time.UTC)
	days, err := w.readEnglishProgress(ctx, clock, 7, 480)
	if err != nil {
		t.Fatal(err)
	}
	want := []englishProgressDay{
		{Date: "2026-11-19"},
		{Date: "2026-11-20"},
		{Date: "2026-11-21"},
		{Date: "2026-11-22"},
		{Date: "2026-11-23"},
		{Date: "2026-11-24", Writing: 1, Reviewed: 1, Known: 1},
		{Date: "2026-11-25", Context: 1, Reviewed: 1},
	}
	if !reflect.DeepEqual(days, want) {
		t.Fatalf("local-day buckets: got %+v want %+v", days, want)
	}
}
