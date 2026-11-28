package workspace

import "testing"

func TestProfilePreviewProtectsManuallyEditedEntriesAndAppendsSelectedRows(t *testing.T) {
	current := Word{Meaning: "我的释义", Profile: &WordProfile{
		Summary: "旧摘要", UKPhonetic: "manual", Senses: []WordSense{{Chinese: "旧义项"}},
		Synonyms:     []WordExpression{{Term: "restriction", Note: "我的辨析"}},
		FieldReviews: map[string]profileFieldReview{"ukPhonetic:0": {Origin: "manual", Confirmed: true}, "synonyms:0": {Origin: "manual", Confirmed: true}},
	}}
	draft := WordProfile{Summary: "新摘要", UKPhonetic: "suggestion", Senses: []WordSense{{Chinese: "旧义项"}, {Chinese: "新增义项 A"}, {Chinese: "新增义项 B"}},
		Synonyms: []WordExpression{{Term: "Restriction", Note: "AI 辨析"}, {Term: "Limitation"}, {Term: "Bound"}}}
	changes := map[string]profileChange{}
	for _, change := range reviewableProfileChanges(current, draft) {
		changes[change.Key] = change
	}
	for _, key := range []string{"meaning:0", "ukPhonetic:0", "synonyms-diff:0"} {
		if !changes[key].Protected {
			t.Fatal("expected protection for", key)
		}
	}
	if current.Profile.UKPhonetic != "manual" || len(current.Profile.Senses) != 1 {
		t.Fatal("preview mutated saved data")
	}
	review := profileFieldReview{Origin: "ai", Model: "fixture", Confirmed: true}
	changes["sense-diff:2"].apply(&current, review)
	changes["synonyms-diff:2"].apply(&current, review)
	if len(current.Profile.Senses) != 2 || current.Profile.Senses[1].Chinese != "新增义项 B" ||
		len(current.Profile.Synonyms) != 2 || current.Profile.Synonyms[0].Note != "我的辨析" || current.Profile.Synonyms[1].Term != "Bound" ||
		current.Profile.FieldReviews["synonyms:1"] != review {
		t.Fatal(current.Profile)
	}
}
