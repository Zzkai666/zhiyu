package workspace

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func englishTestRequest(t *testing.T, h http.Handler, method, path string, body any, status int) *httptest.ResponseRecorder {
	t.Helper()
	payload := ""
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		payload = string(raw)
	}
	result := request(t, h, method, path, payload, nil)
	if result.Code != status {
		t.Fatalf("%s %s returned %d: %s", method, path, result.Code, result.Body)
	}
	return result
}

func readEnglishTestResult[T any](t *testing.T, result *httptest.ResponseRecorder) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(result.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestEnglishMigrationKeepsLegacyProgressAndExplicitMerge(t *testing.T) {
	root := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(root, "researchdesk-next.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	legacy := []string{schema, schema2, schema3, schema4, schema5, schema6, schema7, schema8, schema9, schema10, schema11, schema12, schema13}
	if _, err = db.Exec(strings.Join(legacy, "\n")); err != nil {
		t.Fatal(err)
	}
	p1, p2 := strings.Repeat("a", 64), strings.Repeat("b", 64)
	id1, id2 := strings.Repeat("a", 32), strings.Repeat("b", 32)
	if _, err = db.Exec("INSERT INTO papers(id,title,bytes,added_at) VALUES(?,'Paper A',20,?),(?,'Paper B',20,?)", p1, now(), p2, now()); err != nil {
		t.Fatal(err)
	}
	const due = "2041-05-04T10:00:00.000Z"
	_, err = db.Exec(`INSERT INTO words(id,term,meaning,paper_id,page,quote,due_at,interval_days,revision)
		VALUES(?,'Café','手写释义',?,2,'a café',?,8,9),(?,'Café','第二处释义',?,4,'a second café',?,2,5)`, id1, p1, due, id2, p2, now())
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	w, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	h := w.Handler(testHost, testToken)
	words := readEnglishTestResult[[]Word](t, englishTestRequest(t, h, "GET", "/words", nil, 200))
	if len(words) != 2 {
		t.Fatal(words)
	}
	first, second := words[0], words[1]
	if first.ID != id1 {
		first, second = second, first
	}
	if first.ID != id1 || second.ID != id2 || first.DueAt != due || first.Interval != 8 || first.Revision != 9 || first.Meaning != "手写释义" ||
		first.NormalizedTerm != second.NormalizedTerm || len(first.Occurrences) != 1 || first.Occurrences[0].Page != 2 {
		t.Fatal(words)
	}
	matches, _ := filepath.Glob(filepath.Join(root, "pre-schema*-*.sqlite"))
	if len(matches) != 1 {
		t.Fatal(matches)
	}
	backup, err := sql.Open("sqlite", matches[0])
	if err != nil {
		t.Fatal(err)
	}
	defer backup.Close()
	var version int
	if err := backup.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 13 {
		t.Fatal(version, err)
	}
	capture := map[string]any{"term": "CAFÉ", "paperId": p2, "page": 5, "quote": "a different café"}
	conflict := englishTestRequest(t, h, "POST", "/words/capture", capture, 409)
	if !strings.Contains(conflict.Body.String(), id1) || !strings.Contains(conflict.Body.String(), id2) {
		t.Fatal(conflict.Body)
	}
	capture["wordId"] = id1
	type captured struct{ Word Word }
	saved := readEnglishTestResult[captured](t, englishTestRequest(t, h, "POST", "/words/capture", capture, 201)).Word
	book := readEnglishTestResult[map[string]string](t, englishTestRequest(t, h, "POST", "/wordbooks", map[string]string{"name": "学术英语"}, 201))["id"]
	bookPath := "/wordbooks/" + book
	englishTestRequest(t, h, "PUT", bookPath+"/items/"+id2, map[string]bool{"included": true}, 200)
	englishTestRequest(t, h, "PUT", bookPath+"/items/"+id2, map[string]bool{"included": true}, 200)
	second = readEnglishTestResult[Word](t, englishTestRequest(t, h, "PATCH", "/words/"+id2+"/organize",
		map[string]any{"revision": second.Revision, "favorite": true, "personalNote": "另一篇论文的记法"}, 200))
	path := "/words/" + id1 + "/merge"
	englishTestRequest(t, h, "POST", path, map[string]any{"otherId": id2, "revision": saved.Revision, "otherRevision": 2}, 409)
	combined := readEnglishTestResult[Word](t, englishTestRequest(t, h, "POST", path, map[string]any{"otherId": id2, "revision": saved.Revision, "otherRevision": second.Revision}, 200))
	if combined.DueAt != due || combined.Interval != 8 || len(combined.Occurrences) != 3 || combined.Meaning != "手写释义" ||
		!combined.Favorite || combined.PersonalNote != second.PersonalNote {
		t.Fatal(combined)
	}
	books := readEnglishTestResult[[]wordbook](t, englishTestRequest(t, h, "GET", "/wordbooks", nil, 200))
	if len(books) != 1 || len(books[0].WordIDs) != 1 || books[0].WordIDs[0] != id1 {
		t.Fatal(books)
	}
	englishTestRequest(t, h, "PATCH", "/words/"+id1+"/organize", map[string]any{"revision": saved.Revision, "personalNote": "过期更新"}, 409)
	archived := readEnglishTestResult[Word](t, englishTestRequest(t, h, "PATCH", "/words/"+id1+"/organize",
		map[string]any{"revision": combined.Revision, "archived": true}, 200))
	if !archived.Archived || archived.DueAt != due {
		t.Fatal(archived)
	}
	englishTestRequest(t, h, "PATCH", "/words/"+id1, map[string]any{"revision": archived.Revision, "rating": "known"}, 409)
	englishTestRequest(t, h, "PATCH", bookPath, map[string]any{"revision": books[0].Revision, "name": "论文用词"}, 200)
	englishTestRequest(t, h, "DELETE", bookPath+"?revision="+strconv.Itoa(books[0].Revision), nil, 409)
	englishTestRequest(t, h, "DELETE", bookPath+"?revision="+strconv.Itoa(books[0].Revision+1), nil, 200)
	remaining := readEnglishTestResult[Word](t, englishTestRequest(t, h, "GET", "/words/"+id1, nil, 200))
	if remaining.PersonalNote != second.PersonalNote || !remaining.Archived {
		t.Fatal(remaining)
	}
	var archivedMeaning string
	if err := w.db.QueryRow("SELECT meaning FROM words WHERE id=? AND merged_into=?", id2, id1).Scan(&archivedMeaning); err != nil || archivedMeaning != "第二处释义" {
		t.Fatal(archivedMeaning, err)
	}
}

func TestEnglishCaptureFieldConflictsAndReviewUndo(t *testing.T) {
	w, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	h := w.Handler(testHost, testToken)
	p1, _, _ := importFixture(t, h, "%PDF-1.7 english A")
	p2, _, _ := importFixture(t, h, "%PDF-1.7 english B")
	raws := []string{
		`{"term":"Robust  To","page":1,"quote":"The model is robust to noise.","excerptKind":"sentence","paperId":"` + p1.ID + `"}`,
		`{"term":"robust to","page":3,"quote":"It is robust to perturbations.","excerptKind":"sentence","paperId":"` + p2.ID + `"}`,
	}
	statuses := make([]int, 2)
	var wait sync.WaitGroup
	for i, raw := range raws {
		wait.Go(func() { statuses[i] = request(t, h, "POST", "/words/capture", raw, nil).Code })
	}
	wait.Wait()
	if statuses[0] != 201 || statuses[1] != 201 {
		t.Fatal(statuses)
	}
	words := readEnglishTestResult[[]Word](t, englishTestRequest(t, h, "GET", "/words", nil, 200))
	if len(words) != 1 || len(words[0].Occurrences) != 2 {
		t.Fatal(words)
	}
	englishTestRequest(t, h, "POST", "/words/capture", json.RawMessage(raws[1]), 200)
	word := words[0]
	path := "/words/" + word.ID
	o := word.Occurrences[0]
	englishTestRequest(t, h, "PATCH", path+"/occurrences/"+o.ID, map[string]any{"field": "explanation", "original": "", "value": "能耐受", "model": "fixture"}, 200)
	englishTestRequest(t, h, "PATCH", path+"/occurrences/"+o.ID, map[string]any{"field": "explanation", "original": "", "value": "旧草稿"}, 409)
	edited := readEnglishTestResult[Word](t, englishTestRequest(t, h, "PATCH", path+"/fields", map[string]any{"field": "meaning", "original": "", "value": "鲁棒的"}, 200))
	type rated struct {
		Word     Word
		ReviewID string
	}
	reviewed := readEnglishTestResult[rated](t, englishTestRequest(t, h, "PATCH", path, map[string]any{"rating": "hard", "revision": edited.Revision}, 200))
	if reviewed.Word.Interval != 1 {
		t.Fatal(reviewed)
	}
	later := readEnglishTestResult[rated](t, englishTestRequest(t, h, "PATCH", path, map[string]any{"rating": "known", "revision": reviewed.Word.Revision}, 200))
	if later.Word.Interval != 2 {
		t.Fatal(later)
	}
	englishTestRequest(t, h, "POST", path+"/review/undo", map[string]any{"reviewId": reviewed.ReviewID}, 409)
	undone := readEnglishTestResult[Word](t, englishTestRequest(t, h, "POST", path+"/review/undo", map[string]any{"reviewId": later.ReviewID}, 200))
	if undone.Interval != reviewed.Word.Interval || undone.DueAt != reviewed.Word.DueAt {
		t.Fatal(undone)
	}
	left := readEnglishTestResult[Word](t, englishTestRequest(t, h, "DELETE", path+"/occurrences/"+o.ID, nil, 200))
	if len(left.Occurrences) != 1 || left.Meaning != "鲁棒的" {
		t.Fatal(left)
	}
	remaining := left.Occurrences[0]
	adjacent := map[string]any{"term": left.Term, "paperId": remaining.PaperID, "page": remaining.Page,
		"quote": remaining.Quote, "excerptKind": "sentence", "before": "Earlier evidence.", "after": "Later evidence."}
	type captured struct{ Word Word }
	updated := readEnglishTestResult[captured](t, englishTestRequest(t, h, "POST", "/words/capture", adjacent, 200)).Word
	if len(updated.Occurrences) != 1 || updated.Occurrences[0].ID != remaining.ID || updated.Occurrences[0].Before != "Earlier evidence." ||
		updated.Occurrences[0].After != "Later evidence." || updated.DueAt != left.DueAt {
		t.Fatal(updated)
	}
	adjacent["before"] = "Changed text."
	again := readEnglishTestResult[captured](t, englishTestRequest(t, h, "POST", "/words/capture", adjacent, 200)).Word
	if again.Occurrences[0].Before != "Earlier evidence." || again.Revision != updated.Revision {
		t.Fatal(again)
	}
	adjacent["excerptKind"] = "selection"
	englishTestRequest(t, h, "POST", "/words/capture", adjacent, 400)
}

func TestEnglishUsesConfiguredProviderAndValidatesDraft(t *testing.T) {
	w, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	h := w.Handler(testHost, testToken)
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var input struct {
			Model    string
			Messages []map[string]string
		}
		if r.URL.Path != "/v1/chat/completions" || json.NewDecoder(r.Body).Decode(&input) != nil || len(input.Messages) != 2 ||
			!strings.Contains(input.Messages[0]["content"], "待分析材料") || !strings.Contains(input.Messages[1]["content"], "noisy labels") {
			http.Error(rw, "unexpected request", 400)
			return
		}
		value := `{"text":"可以耐受标签噪声"}`
		if input.Model == "invalid" {
			value = `{"text":"草稿","unexpected":true}`
		}
		_ = json.NewEncoder(rw).Encode(map[string]any{"choices": []any{
			map[string]any{"finish_reason": "stop", "message": map[string]string{"content": value}},
		}})
	}))
	defer provider.Close()
	conn := readEnglishTestResult[translationConnection](t, englishTestRequest(t, h, "POST", "/translation/connections", map[string]any{"name": "测试连接", "baseURL": provider.URL + "/v1"}, 200))
	input := map[string]any{"connection": conn.ID, "connectionRevision": conn.Revision, "model": "fixture", "field": "explanation", "term": "robust", "excerpt": "Robust to noisy labels."}
	draft := readEnglishTestResult[map[string]string](t, englishTestRequest(t, h, "POST", "/words/explain", input, 200))
	if draft["text"] != "可以耐受标签噪声" || draft["model"] != "fixture" {
		t.Fatal(draft)
	}
	input["model"] = "invalid"
	englishTestRequest(t, h, "POST", "/words/explain", input, 502)
	if saved := readEnglishTestResult[[]Word](t, englishTestRequest(t, h, "GET", "/words", nil, 200)); len(saved) != 0 {
		t.Fatal(saved)
	}
}

func TestEnglishProfileOneRequestPreservesManualFieldsAndCachesResult(t *testing.T) {
	w, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	h := w.Handler(testHost, testToken)
	paper, _, _ := importFixture(t, h, "%PDF-1.7 constraint profile")
	type capture struct {
		Word         Word
		OccurrenceID string
	}
	saved := readEnglishTestResult[capture](t, englishTestRequest(t, h, "POST", "/words/capture", map[string]any{
		"term": "Constraint", "paperId": paper.ID, "page": 6, "quote": "Output Constraint.",
	}, 201))
	profile := profileCompletion{WordProfile: WordProfile{
		Summary: "限制，约束", UKPhonetic: "kənˈstreɪnt", Senses: []WordSense{
			{PartOfSpeech: "名词", Chinese: "限制条件", English: "a limit on an action", Example: "The constraint changes the output."},
			{PartOfSpeech: "名词", Chinese: "拘束", English: "a state of limited freedom"},
		},
		Collocations: []WordExpression{{Term: "output constraint", Note: "输出约束"}},
		Synonyms:     []WordExpression{{Term: "restriction", Note: "通常指明确规定的限制"}},
		Forms:        []string{"constraints"},
	}, ContextMeaning: "这里是对系统输出的约束。"}
	started := make(chan struct{})
	resume := make(chan struct{})
	var release sync.Once
	var calls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var input struct{ Messages []map[string]string }
		if json.NewDecoder(r.Body).Decode(&input) != nil || len(input.Messages) != 2 {
			http.Error(rw, "bad request", 400)
			return
		}
		if calls.Add(1) == 1 {
			close(started)
			<-resume
			if !strings.Contains(input.Messages[1]["content"], "Output Constraint.") {
				http.Error(rw, "missing source", 400)
				return
			}
		}
		raw, _ := json.Marshal(profile)
		_ = json.NewEncoder(rw).Encode(map[string]any{"choices": []any{
			map[string]any{"finish_reason": "stop", "message": map[string]string{"content": string(raw)}},
		}})
	}))
	t.Cleanup(provider.Close)
	t.Cleanup(func() { release.Do(func() { close(resume) }) })
	conn := readEnglishTestResult[translationConnection](t, englishTestRequest(t, h, "POST", "/translation/connections", map[string]any{
		"name": "英语学习示例", "baseURL": provider.URL + "/v1",
	}, 200))
	payload := map[string]any{"connection": conn.ID, "connectionRevision": conn.Revision, "model": "fixture-profile", "occurrenceId": saved.OccurrenceID}
	raw, _ := json.Marshal(payload)
	path := "/words/" + saved.Word.ID
	pending := make(chan *httptest.ResponseRecorder, 1)
	go func() { pending <- request(t, h, "POST", path+"/enrich", string(raw), nil) }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("AI endpoint not called")
	}
	englishTestRequest(t, h, "POST", path+"/enrich", payload, 409)
	englishTestRequest(t, h, "PATCH", path+"/fields", map[string]any{
		"field": "meaning", "original": "", "value": "我写的释义",
	}, 200)
	release.Do(func() { close(resume) })
	result := <-pending
	if result.Code != 200 {
		t.Fatal(result.Code, result.Body)
	}
	word := readEnglishTestResult[Word](t, result)
	if word.Meaning != "我写的释义" || word.MeaningModel != "" || word.PartOfSpeech != "名词" || word.Profile == nil ||
		len(word.Profile.Senses) != 2 || word.Occurrences[0].Explanation != profile.ContextMeaning {
		t.Fatal(word)
	}
	englishTestRequest(t, h, "POST", path+"/enrich", payload, 200)
	if calls.Load() != 1 {
		t.Fatalf("record should be cached, got %d calls", calls.Load())
	}
	delete(payload, "occurrenceId")
	payload["term"] = "constraint"
	lookup := readEnglishTestResult[WordProfile](t, englishTestRequest(t, h, "POST", "/words/lookup", payload, 200))
	if calls.Load() != 2 || lookup.Model != "fixture-profile" || lookup.Summary != profile.Summary {
		t.Fatal(lookup, calls.Load())
	}
	englishTestRequest(t, h, "POST", "/words", map[string]any{"term": "constraint", "profile": lookup}, 200)
	if calls.Load() != 2 {
		t.Fatal("saving a lookup asked the provider again")
	}
}
