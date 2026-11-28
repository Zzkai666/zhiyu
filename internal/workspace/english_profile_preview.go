package workspace

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
)

type profileChange struct {
	Key       string   `json:"key"`
	Label     string   `json:"label"`
	Before    []string `json:"before"`
	After     []string `json:"after"`
	Protected bool     `json:"protected"`
	apply     func(*Word, profileFieldReview)
}

func setProfileReview(p *WordProfile, key string, review profileFieldReview) {
	if p.FieldReviews == nil {
		p.FieldReviews = map[string]profileFieldReview{}
	}
	p.FieldReviews[key] = review
}

func reviewedProfileItem(p *WordProfile, key string) bool {
	mark := p.FieldReviews[key]
	return mark.Origin == "manual" || mark.Confirmed
}

func profileSenseText(value WordSense) []string {
	lines := []string{}
	for _, entry := range [][2]string{{"中文释义", value.Chinese}, {"英文释义", value.English}, {"词性", value.PartOfSpeech},
		{"场景", value.Usage}, {"例句", value.Example}, {"例句译文", value.ExampleTranslation}} {
		if entry[1] != "" {
			lines = append(lines, entry[0]+"　"+entry[1])
		}
	}
	return lines
}

func profileListLength(p *WordProfile, field string) int {
	switch field {
	case "collocations":
		return len(p.Collocations)
	case "phrases":
		return len(p.Phrases)
	case "synonyms":
		return len(p.Synonyms)
	case "antonyms":
		return len(p.Antonyms)
	case "forms":
		return len(p.Forms)
	case "derivatives":
		return len(p.Derivatives)
	}
	return 0
}

func reviewableProfileChanges(word Word, draft WordProfile) []profileChange {
	current := word.Profile
	changes := []profileChange{}
	add := func(key, label string, before, after []string, protected bool, apply func(*Word, profileFieldReview)) {
		if !slices.Equal(before, after) {
			changes = append(changes, profileChange{key, label, before, after, protected, apply})
		}
	}
	if word.Meaning != draft.Summary {
		const key = "meaning:0"
		add(key, "通用释义", []string{word.Meaning}, []string{draft.Summary},
			(word.Meaning != "" && word.MeaningModel == "") || reviewedProfileItem(current, key),
			func(target *Word, review profileFieldReview) {
				target.Meaning, target.MeaningModel = draft.Summary, review.Model
				setProfileReview(target.Profile, key, review)
			})
	}
	add("summary:0", "词典摘要", []string{current.Summary}, []string{draft.Summary}, reviewedProfileItem(current, "summary:0"),
		func(word *Word, review profileFieldReview) {
			word.Profile.Summary = draft.Summary
			setProfileReview(word.Profile, "summary:0", review)
		})
	for _, field := range [][2]string{{"ukPhonetic", "英式音标"}, {"usPhonetic", "美式音标"}, {"academicUsage", "学术用法"},
		{"wordFormation", "构词说明"}, {"memoryTip", "记忆提示"}} {
		target := profileItemTarget{Field: field[0]}
		before, after := profileValues(target.slots(current, false)), profileValues(target.slots(&draft, false))
		if strings.TrimSpace(after[0]) == "" {
			continue
		}
		add(target.key(), field[1], before, after, reviewedProfileItem(current, target.key()), func(word *Word, review profileFieldReview) {
			*target.slots(word.Profile, true)[0] = after[0]
			setProfileReview(word.Profile, target.key(), review)
		})
	}
	for index, sense := range draft.Senses {
		before := []string{}
		label := fmt.Sprintf("义项 %d 与例句", index+1)
		protected := false
		appendSense := index >= len(current.Senses)
		if appendSense {
			label = "新增义项与例句"
		} else {
			before = profileSenseText(current.Senses[index])
			protected = reviewedProfileItem(current, profileItemTarget{"sense", index}.key()) || reviewedProfileItem(current, profileItemTarget{"example", index}.key())
		}
		add(fmt.Sprintf("sense-diff:%d", index), label, before, profileSenseText(sense), protected, func(word *Word, review profileFieldReview) {
			actual := index
			if appendSense {
				actual = len(word.Profile.Senses)
				word.Profile.Senses = append(word.Profile.Senses, sense)
			} else {
				word.Profile.Senses[index] = sense
			}
			for _, field := range []string{"sense", "example"} {
				setProfileReview(word.Profile, profileItemTarget{field, actual}.key(), review)
			}
		})
	}
	for _, group := range [][2]string{{"collocations", "搭配"}, {"phrases", "固定短语"}, {"synonyms", "近义词辨析"},
		{"antonyms", "反义词"}, {"forms", "词形"}, {"derivatives", "派生词"}} {
		field, label := group[0], group[1]
		storedCount := profileListLength(current, field)
		stored := map[string]int{}
		for index := range storedCount {
			prev := profileValues(profileItemTarget{field, index}.slots(current, false))
			spelling := normalizedWord(prev[0])
			if _, exists := stored[spelling]; !exists {
				stored[spelling] = index
			}
		}
		newItems := 0
		seen := map[string]bool{}
		for index := range profileListLength(&draft, field) {
			after := profileValues(profileItemTarget{field, index}.slots(&draft, false))
			spelling := normalizedWord(after[0])
			if spelling == "" || seen[spelling] {
				continue
			}
			seen[spelling] = true
			matched, exists := stored[spelling]
			before := []string{}
			protected := false
			if exists {
				slot := profileItemTarget{field, matched}
				before = profileValues(slot.slots(current, false))
				protected = reviewedProfileItem(current, slot.key())
			} else {
				if storedCount+newItems >= 6 {
					continue
				}
				newItems++
			}
			add(fmt.Sprintf("%s-diff:%d", field, index), label, before, after, protected, func(word *Word, review profileFieldReview) {
				actual := matched
				if !exists {
					actual = profileListLength(word.Profile, field)
				}
				slot := profileItemTarget{field, actual}
				for i, value := range slot.slots(word.Profile, true) {
					*value = after[i]
				}
				setProfileReview(word.Profile, slot.key(), review)
			})
		}
	}
	return changes
}

func (w *Workspace) previewWordProfile(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		wordAISelection
		Revision int
	}
	if !readJSON(rw, r, 4096, &input) {
		return
	}
	ctx := r.Context()
	word, err := scanWord(w.db.QueryRowContext(ctx, wordSelect+" WHERE id=? AND merged_into IS NULL", r.PathValue("id")))
	if err != nil {
		wordError(rw, err)
		return
	}
	if word.Profile == nil || input.Revision != word.Revision {
		fail(rw, 409, "词条已更新，请重新生成预览")
		return
	}
	draft, err := w.generateWordProfile(ctx, input.wordAISelection, word.Term, wordProfileEvidence{})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, map[string]any{"revision": word.Revision, "draft": draft.WordProfile, "changes": reviewableProfileChanges(word, draft.WordProfile)})
}

func (w *Workspace) applyWordProfilePreview(rw http.ResponseWriter, r *http.Request) {
	var input struct {
		Revision         int
		Draft            WordProfile
		Selected         []string
		ReplaceProtected bool
	}
	if !readJSON(rw, r, 128<<10, &input) {
		return
	}
	draft := input.Draft
	if input.Revision < 1 || len(input.Selected) < 1 || len(input.Selected) > 60 || len(draft.FieldReviews) != 0 ||
		!draft.valid() || strings.TrimSpace(draft.Model) == "" || !validVocabularyDate(draft.GeneratedAt) {
		fail(rw, 400, "请选择有效的词典草稿项目")
		return
	}
	selected := map[string]bool{}
	for _, key := range input.Selected {
		selected[key] = true
	}
	ctx, id := r.Context(), r.PathValue("id")
	err := w.wordWrite(ctx, func(tx *sql.Tx) error {
		word, err := scanWord(tx.QueryRowContext(ctx, wordSelect+" WHERE id=? AND merged_into IS NULL", id))
		if err != nil {
			return err
		}
		if word.Profile == nil || word.Revision != input.Revision {
			return wordProblem{409, "词条已更新，请重新生成预览"}
		}
		review := profileFieldReview{Origin: "ai", Model: draft.Model, GeneratedAt: draft.GeneratedAt, Confirmed: true}
		count := 0
		for _, change := range reviewableProfileChanges(word, draft) {
			if !selected[change.Key] {
				continue
			}
			if change.Protected && !input.ReplaceProtected {
				return wordProblem{409, "请确认替换已校订或已确认的内容"}
			}
			change.apply(&word, review)
			count++
		}
		if count != len(selected) || !word.Profile.valid() {
			return wordProblem{400, "词典草稿项目无法应用，请重新预览"}
		}
		raw, err := json.Marshal(word.Profile)
		if err != nil {
			return err
		}
		return requireWordChange(tx.ExecContext(ctx, "UPDATE words SET ai_profile=?,meaning=?,meaning_model=?,revision=revision+1 WHERE id=? AND revision=?", string(raw), word.Meaning, word.MeaningModel, id, input.Revision))
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	w.respondWord(rw, r, 200, id)
}
