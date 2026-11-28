package workspace

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

type vocabularyIssue struct {
	Line   int    `json:"line"`
	Term   string `json:"term,omitempty"`
	Reason string `json:"reason"`
}

type vocabularyPreview struct {
	Ready          int               `json:"ready"`
	Duplicates     int               `json:"duplicates"`
	Invalid        int               `json:"invalid"`
	NewBooks       int               `json:"books"`
	ReusedBooks    int               `json:"reusedBooks"`
	NewOccurrences int               `json:"occurrences"`
	MissingSources int               `json:"missingSources"`
	NewReviews     int               `json:"reviews"`
	Samples        []string          `json:"samples"`
	Issues         []vocabularyIssue `json:"issues"`
	Token          string            `json:"token"`
	Applied        bool              `json:"applied"`
}

type vocabularyImport struct {
	vocabularyBackup
	lines []int
	vocabularyPreview
}

func (p *vocabularyPreview) issue(line int, term, reason string) {
	if len(p.Issues) < 50 {
		if len(term) > 500 {
			term = ""
		}
		p.Issues = append(p.Issues, vocabularyIssue{line, term, reason})
	}
}

func validVocabularyDate(text string) bool {
	_, err := time.Parse(time.RFC3339Nano, text)
	return err == nil
}

func validBackupWord(word backupWord) bool {
	return normalizedWord(word.Term) != "" && len(word.Term) <= 500 && len(word.Meaning) <= 16000 &&
		len(word.PartOfSpeech) <= 16000 && len(word.Collocations) <= 16000 && utf8.RuneCountInString(word.PersonalNote) <= 4000 &&
		len(word.MeaningModel) <= 300 && len(word.PartOfSpeechModel) <= 300 && len(word.CollocationsModel) <= 300 &&
		(word.Profile == nil || word.Profile.valid())
}

func parseVocabularyJSON(raw string) (vocabularyImport, error) {
	var data vocabularyImport
	reader := json.NewDecoder(strings.NewReader(raw))
	reader.DisallowUnknownFields()
	if reader.Decode(&data.vocabularyBackup) != nil || reader.Decode(new(any)) != io.EOF ||
		data.Format != "zhiyu-vocabulary" || data.Version != vocabularyBackupVersion || data.Words == nil {
		return data, wordProblem{400, "请使用知屿导出的词库 JSON 备份"}
	}
	wordIDs := make(map[string]string, len(data.Words))
	for i, word := range data.Words {
		if _, exists := wordIDs[word.ID]; exists || !validID(word.ID, 32) || !validBackupWord(word) ||
			word.Revision < 1 || word.Interval < 0 || !validVocabularyDate(word.DueAt) {
			return data, wordProblem{400, fmt.Sprintf("JSON 第 %d 条词条或复习进度无效", i+1)}
		}
		wordIDs[word.ID] = word.MergedInto
	}
	if !validVocabularyMergeGraph(wordIDs) {
		return data, wordProblem{400, "JSON 词条合并关系无效"}
	}
	ids := map[string]bool{}
	sources := map[struct {
		word, paper, quote string
		page               int
	}]bool{}
	for i, o := range data.Occurrences {
		key := struct {
			word, paper, quote string
			page               int
		}{o.WordID, o.PaperID, o.Quote, o.Page}
		_, wordExists := wordIDs[o.WordID]
		if ids[o.ID] || sources[key] || !wordExists || !validID(o.ID, 32) || !validID(o.PaperID, 64) ||
			o.Page < 1 || o.Page > 100000 || o.Revision < 1 || len(o.Quote) > 6000 || len(o.Before) > 4000 || len(o.After) > 4000 ||
			len(o.Context) > 8000 || len(o.Explanation) > 8000 || len(o.Model) > 300 || len(o.PaperTitle) > 10000 ||
			(o.ExcerptKind != "selection" && o.ExcerptKind != "sentence" && o.ExcerptKind != "legacy") || (o.CreatedAt != "" && !validVocabularyDate(o.CreatedAt)) {
			return data, wordProblem{400, fmt.Sprintf("JSON 第 %d 条论文出处无效", i+1)}
		}
		ids[o.ID], sources[key] = true, true
	}
	clear(ids)
	for i, review := range data.Reviews {
		_, wordExists := wordIDs[review.WordID]
		if ids[review.ID] || !wordExists || !validID(review.ID, 32) || review.WordRevision < 1 ||
			review.OldInterval < 0 || review.NewInterval < 0 || review.NewInterval > 365 || !validVocabularyDate(review.ReviewedAt) ||
			!validVocabularyDate(review.OldDue) || !validVocabularyDate(review.NewDue) || (review.UndoneAt != "" && !validVocabularyDate(review.UndoneAt)) ||
			(review.Rating != "known" && review.Rating != "hard" && review.Rating != "again") {
			return data, wordProblem{400, fmt.Sprintf("JSON 第 %d 条复习记录无效", i+1)}
		}
		ids[review.ID] = true
	}
	clear(ids)
	names := map[string]bool{}
	for _, book := range data.Books {
		key := normalizedWord(book.Name)
		if ids[book.ID] || names[key] || key == "" || utf8.RuneCountInString(book.Name) > 60 || !validID(book.ID, 32) || book.Revision < 1 {
			return data, wordProblem{400, "JSON 词集或词集标识无效"}
		}
		ids[book.ID], names[key] = true, true
		for _, id := range book.WordIDs {
			if _, exists := wordIDs[id]; !exists {
				return data, wordProblem{400, "JSON 词集包含不存在的词条"}
			}
		}
	}
	return data, nil
}

func validVocabularyMergeGraph(parents map[string]string) bool {
	closed := map[string]bool{}
	for id := range parents {
		path := map[string]bool{}
		for current := id; current != "" && !closed[current]; {
			parent, exists := parents[current]
			if !exists || path[current] {
				return false
			}
			path[current] = true
			current = parent
		}
		for node := range path {
			closed[node] = true
		}
	}
	return true
}

func unescapeCSV(value string) string {
	if rest, prefixed := strings.CutPrefix(value, "'"); prefixed && csvLiteral(rest) == value {
		return rest
	}
	return value
}

func parseVocabularyCSV(raw string) vocabularyImport {
	var data vocabularyImport
	reader := csv.NewReader(strings.NewReader(raw))
	reader.FieldsPerRecord = -1
	columns := [4]int{0, 1, 2, 3}
	first := true
	for {
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			var parseErr *csv.ParseError
			line := 0
			if errors.As(err, &parseErr) {
				line = parseErr.StartLine
			}
			data.Invalid++
			data.issue(line, "", "CSV 引号或字段格式无效")
			continue
		}
		line, _ := reader.FieldPos(0)
		if first {
			first = false
			header := [4]int{-1, -1, -1, -1}
			for index, column := range row {
				switch normalizedWord(column) {
				case "term", "word", "单词", "词条":
					header[0] = index
				case "meaning", "definition", "释义":
					header[1] = index
				case "partofspeech", "词性":
					header[2] = index
				case "collocations", "搭配":
					header[3] = index
				}
			}
			if header[0] >= 0 {
				columns = header
				continue
			}
		}
		field := func(i int) string {
			index := columns[i]
			if index < 0 || index >= len(row) {
				return ""
			}
			return strings.TrimSpace(unescapeCSV(row[index]))
		}
		word := backupWord{Word: Word{Term: field(0), Meaning: field(1), PartOfSpeech: field(2), Collocations: field(3), Revision: 1}}
		if !validBackupWord(word) {
			data.Invalid++
			data.issue(line, word.Term, "词条为空或字段超长")
			continue
		}
		data.Words = append(data.Words, word)
		data.lines = append(data.lines, line)
	}
	return data
}

type vocabularyState struct {
	IDs   map[string]bool
	Terms map[string]bool
	Books map[string]string
	Files map[string]bool
}

func snapshotVocabularyTarget(ctx context.Context, tx *sql.Tx, data vocabularyImport) (vocabularyState, error) {
	state := vocabularyState{map[string]bool{}, map[string]bool{}, map[string]string{}, map[string]bool{}}
	type ref struct{ id, name string }
	words, err := queryVocabulary(ctx, tx, `SELECT id,CASE WHEN merged_into IS NULL THEN normalized_term ELSE '' END FROM words`, func(rows *sql.Rows) (ref, error) {
		var value ref
		err := rows.Scan(&value.id, &value.name)
		return value, err
	})
	if err != nil {
		return state, err
	}
	for _, item := range words {
		state.IDs[item.id], state.Terms[item.name] = true, true
	}
	books, err := queryVocabulary(ctx, tx, "SELECT id,name_key FROM wordbooks", func(rows *sql.Rows) (ref, error) {
		var value ref
		err := rows.Scan(&value.id, &value.name)
		return value, err
	})
	if err != nil {
		return state, err
	}
	for _, item := range books {
		state.Books[item.name] = item.id
	}
	for _, occurrence := range data.Occurrences {
		if _, known := state.Files[occurrence.PaperID]; known {
			continue
		}
		var available bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM papers WHERE id=? AND deleted_at IS NULL)", occurrence.PaperID).Scan(&available); err != nil {
			return state, err
		}
		state.Files[occurrence.PaperID] = available
	}
	return state, nil
}

func planVocabularyImport(data *vocabularyImport, state vocabularyState, format string) map[string]bool {
	ready := map[string]bool{}
	seen := map[string]bool{}
	parents := map[string]string{}
	for i := range data.Words {
		word := &data.Words[i]
		word.NormalizedTerm = normalizedWord(word.Term)
		if format == "csv" {
			word.ID = fmt.Sprintf("row%d", i)
		}
		if !state.IDs[word.ID] && !state.Terms[word.NormalizedTerm] && !(format == "csv" && seen[word.NormalizedTerm]) {
			ready[word.ID] = true
		}
		seen[word.NormalizedTerm] = true
		parents[word.ID] = word.MergedInto
	}
	// Imported historical records retain their merge chain only when the target is restored too.
	resolved := map[string]bool{}
	for id := range ready {
		path := []string{}
		current := id
		for current != "" && ready[current] && !resolved[current] {
			path = append(path, current)
			current = parents[current]
		}
		for _, node := range path {
			if current != "" && !ready[current] {
				delete(ready, node)
			}
			resolved[node] = true
		}
	}
	data.Ready, data.Duplicates = len(ready), len(data.Words)-len(ready)
	data.Samples = []string{}
	for index, word := range data.Words {
		if ready[word.ID] {
			if len(data.Samples) < 12 {
				data.Samples = append(data.Samples, word.Term)
			}
		} else {
			line := index + 1
			if format == "csv" {
				line = data.lines[index]
			}
			data.issue(line, word.Term, "词条或其合并目标已存在，跳过导入")
		}
	}
	for _, book := range data.Books {
		if state.Books[normalizedWord(book.Name)] == "" {
			data.NewBooks++
		} else {
			data.ReusedBooks++
		}
	}
	for _, source := range data.Occurrences {
		if ready[source.WordID] {
			data.NewOccurrences++
			if !state.Files[source.PaperID] {
				data.MissingSources++
			}
		}
	}
	for _, review := range data.Reviews {
		if ready[review.WordID] {
			data.NewReviews++
		}
	}
	return ready
}

func (w *Workspace) importVocabulary(rw http.ResponseWriter, r *http.Request) {
	var input struct{ Format, Contents, Token string }
	if !readJSON(rw, r, 2*vocabularyFileLimit+4096, &input) {
		return
	}
	if len(input.Contents) > vocabularyFileLimit || !utf8.ValidString(input.Contents) {
		fail(rw, 400, "请选择不超过 32 MiB 的 UTF-8 文件")
		return
	}
	raw := strings.TrimPrefix(input.Contents, "\ufeff")
	var data vocabularyImport
	var err error
	switch input.Format {
	case "json":
		data, err = parseVocabularyJSON(raw)
	case "csv":
		data = parseVocabularyCSV(raw)
	default:
		err = wordProblem{400, "请选择 JSON 或 CSV 格式"}
	}
	if err != nil {
		wordError(rw, err)
		return
	}
	ctx := r.Context()
	err = w.wordWrite(ctx, func(tx *sql.Tx) error {
		state, err := snapshotVocabularyTarget(ctx, tx, data)
		if err != nil {
			return err
		}
		snapshot, _ := json.Marshal(state)
		hash := sha256.New()
		_, _ = io.WriteString(hash, input.Format+"\x00"+raw+"\x00")
		_, _ = hash.Write(snapshot)
		data.Token = hex.EncodeToString(hash.Sum(nil))
		ready := planVocabularyImport(&data, state, input.Format)
		if input.Token == "" {
			return nil
		}
		if input.Token != data.Token {
			return wordProblem{409, "词库或导入文件已变化，请重新预览"}
		}
		if err := writeVocabularyImport(ctx, tx, data, state, ready, input.Format); err != nil {
			return err
		}
		data.Applied = true
		return nil
	})
	if err != nil {
		wordError(rw, err)
		return
	}
	respond(rw, 200, data.vocabularyPreview)
}

func insertBackupRow(ctx context.Context, tx *sql.Tx, id, query string, fields ...any) (string, error) {
	// The imported ID can already belong to a different record in this workspace.
	for range 2 {
		result, err := tx.ExecContext(ctx, query+" ON CONFLICT(id) DO NOTHING", append([]any{id}, fields...)...)
		if err != nil {
			return "", err
		}
		n, err := result.RowsAffected()
		if err != nil || n != 0 {
			return id, err
		}
		id = newID()
	}
	return "", wordProblem{409, "记录标识冲突，请重新预览"}
}

func writeVocabularyImport(ctx context.Context, tx *sql.Tx, data vocabularyImport, state vocabularyState, ready map[string]bool, format string) error {
	for _, word := range data.Words {
		if !ready[word.ID] {
			continue
		}
		id, due := word.ID, word.DueAt
		if format == "csv" {
			id, due = newID(), now()
		}
		profile := ""
		if word.Profile != nil {
			raw, err := json.Marshal(word.Profile)
			if err != nil {
				return err
			}
			profile = string(raw)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO words(id,term,normalized_term,meaning,due_at,interval_days,revision,
			part_of_speech,collocations,meaning_model,part_of_speech_model,collocations_model,ai_profile,favorite,personal_note,archived)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, word.Term, word.NormalizedTerm, word.Meaning, due, word.Interval, word.Revision,
			word.PartOfSpeech, word.Collocations, word.MeaningModel, word.PartOfSpeechModel, word.CollocationsModel,
			profile, word.Favorite, word.PersonalNote, word.Archived); err != nil {
			return err
		}
	}
	for _, word := range data.Words {
		if ready[word.ID] && word.MergedInto != "" {
			if _, err := tx.ExecContext(ctx, "UPDATE words SET merged_into=? WHERE id=?", word.MergedInto, word.ID); err != nil {
				return err
			}
		}
	}
	primarySet := map[string]bool{}
	for _, o := range data.Occurrences {
		if !ready[o.WordID] {
			continue
		}
		if _, err := insertBackupRow(ctx, tx, o.ID, `INSERT INTO word_occurrences(id,word_id,paper_id,page,quote,excerpt_kind,
			supplied_context,explanation,explanation_model,created_at,revision,context_before,context_after,source_title)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, o.WordID, o.PaperID, o.Page, o.Quote, o.ExcerptKind, o.Context, o.Explanation,
			o.Model, o.CreatedAt, o.Revision, o.Before, o.After, o.PaperTitle); err != nil {
			return err
		}
		if state.Files[o.PaperID] && !primarySet[o.WordID] {
			if _, err := tx.ExecContext(ctx, "UPDATE words SET paper_id=?,page=?,quote=? WHERE id=?", o.PaperID, o.Page, o.Quote, o.WordID); err != nil {
				return err
			}
			primarySet[o.WordID] = true
		}
	}
	for _, item := range data.Reviews {
		if ready[item.WordID] {
			if _, err := insertBackupRow(ctx, tx, item.ID, `INSERT INTO word_review_history(id,word_id,rating,reviewed_at,old_due,
				old_interval,new_due,new_interval,word_revision,undone_at) VALUES(?,?,?,?,?,?,?,?,?,nullif(?,''))`,
				item.WordID, item.Rating, item.ReviewedAt, item.OldDue, item.OldInterval, item.NewDue, item.NewInterval, item.WordRevision, item.UndoneAt); err != nil {
				return err
			}
		}
	}
	for _, book := range data.Books {
		key := normalizedWord(book.Name)
		id := state.Books[key]
		if id == "" {
			var err error
			id, err = insertBackupRow(ctx, tx, book.ID, "INSERT INTO wordbooks(id,name,name_key,revision) VALUES(?,?,?,?)", book.Name, key, book.Revision)
			if err != nil {
				return err
			}
		}
		for _, member := range book.WordIDs {
			if ready[member] {
				if _, err := tx.ExecContext(ctx, "INSERT INTO wordbook_items(book_id,word_id) VALUES(?,?) ON CONFLICT DO NOTHING", id, member); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
