package workspace

import (
	"net/http"
	"testing"
)

func TestVocabularyBackupRestoresDetachedSourcesAndRollsBack(t *testing.T) {
	source, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	target, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer target.Close()
	src, dest := source.Handler(testHost, testToken), target.Handler(testHost, testToken)
	paper, _, _ := importFixture(t, src, "%PDF-1.7 vocabulary source")
	type captured struct{ Word Word }
	word := readEnglishTestResult[captured](t, englishTestRequest(t, src, "POST", "/words/capture", map[string]any{
		"term": "constraint", "paperId": paper.ID, "page": 2, "meaning": "约束", "quote": "A constraint applies.",
		"excerptKind": "sentence", "after": "Use the same rule.",
	}, 201)).Word
	wordPath := "/words/" + word.ID
	word = readEnglishTestResult[Word](t, englishTestRequest(t, src, "PATCH", wordPath+"/organize",
		map[string]any{"revision": word.Revision, "favorite": true, "personalNote": "保留我的笔记"}, 200))
	englishTestRequest(t, src, "PATCH", wordPath, map[string]any{"revision": word.Revision, "rating": "known"}, 200)
	book := readEnglishTestResult[map[string]string](t, englishTestRequest(t, src, "POST", "/wordbooks", map[string]string{"name": "学术英语"}, 201))["id"]
	englishTestRequest(t, src, "PUT", "/wordbooks/"+book+"/items/"+word.ID, map[string]bool{"included": true}, 200)
	backup := englishTestRequest(t, src, "GET", "/words/export?format=json", nil, 200).Body.String()
	payload := map[string]string{"format": "json", "contents": backup}
	preview := readEnglishTestResult[vocabularyPreview](t, englishTestRequest(t, dest, "POST", "/words/import", payload, 200))
	if preview.Ready != 1 || preview.MissingSources != 1 || preview.NewReviews != 1 || preview.NewBooks != 1 || preview.Applied {
		t.Fatal(preview)
	}
	if _, err := target.db.Exec(`CREATE TRIGGER fail_review BEFORE INSERT ON word_review_history BEGIN SELECT raise(ABORT,'fixture'); END;`); err != nil {
		t.Fatal(err)
	}
	payload["token"] = preview.Token
	englishTestRequest(t, dest, "POST", "/words/import", payload, http.StatusInternalServerError)
	englishTestRequest(t, dest, "GET", wordPath, nil, 404)
	if _, err := target.db.Exec("DROP TRIGGER fail_review"); err != nil {
		t.Fatal(err)
	}
	result := readEnglishTestResult[vocabularyPreview](t, englishTestRequest(t, dest, "POST", "/words/import", payload, 200))
	if !result.Applied {
		t.Fatal(result)
	}
	word = readEnglishTestResult[Word](t, englishTestRequest(t, dest, "GET", wordPath, nil, 200))
	if word.PersonalNote != "保留我的笔记" || word.Interval != 1 || len(word.Occurrences) != 1 ||
		word.Occurrences[0].After != "Use the same rule." || word.Occurrences[0].Available {
		t.Fatal(word)
	}
	englishTestRequest(t, dest, "POST", "/words/import", payload, 409)
}
