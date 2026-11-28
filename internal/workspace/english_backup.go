package workspace

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"strings"
)

const vocabularyBackupVersion = 1
const vocabularyFileLimit = 32 << 20

type vocabularyBackup struct {
	Format      string           `json:"format"`
	Version     int              `json:"version"`
	Words       []backupWord     `json:"words"`
	Occurrences []WordOccurrence `json:"occurrences"`
	Reviews     []backupReview   `json:"reviews"`
	Books       []wordbook       `json:"wordbooks"`
}

type backupWord struct {
	Word
	MergedInto string `json:"mergedInto,omitempty"`
}

type backupReview struct {
	ID           string `json:"id"`
	WordID       string `json:"wordId"`
	Rating       string `json:"rating"`
	ReviewedAt   string `json:"reviewedAt"`
	OldDue       string `json:"oldDue"`
	OldInterval  int    `json:"oldInterval"`
	NewDue       string `json:"newDue"`
	NewInterval  int    `json:"newInterval"`
	WordRevision int    `json:"wordRevision"`
	UndoneAt     string `json:"undoneAt,omitempty"`
}

func queryVocabulary[T any](ctx context.Context, tx *sql.Tx, query string, scan func(*sql.Rows) (T, error)) ([]T, error) {
	rows, err := tx.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	values := []T{}
	for rows.Next() {
		value, err := scan(rows)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, rows.Err()
}

func (w *Workspace) vocabularySnapshot(ctx context.Context, full bool) (vocabularyBackup, error) {
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return vocabularyBackup{}, err
	}
	defer tx.Rollback()
	query := wordSelect + " WHERE merged_into IS NULL ORDER BY id"
	if full {
		query = wordSelect + " ORDER BY id"
	}
	words, err := queryVocabulary(ctx, tx, query, func(rows *sql.Rows) (backupWord, error) {
		word, err := scanWord(rows)
		return backupWord{Word: word}, err
	})
	data := vocabularyBackup{Format: "zhiyu-vocabulary", Version: vocabularyBackupVersion, Words: words}
	if err != nil || !full {
		return data, err
	}
	type relation struct{ id, parent string }
	merges, err := queryVocabulary(ctx, tx, "SELECT id,merged_into FROM words WHERE merged_into IS NOT NULL", func(rows *sql.Rows) (relation, error) {
		var item relation
		err := rows.Scan(&item.id, &item.parent)
		return item, err
	})
	if err != nil {
		return data, err
	}
	parents := make(map[string]string, len(merges))
	for _, item := range merges {
		parents[item.id] = item.parent
	}
	for i := range data.Words {
		data.Words[i].MergedInto = parents[data.Words[i].ID]
	}
	occurrences, err := tx.QueryContext(ctx, occurrenceSelect+" ORDER BY o.word_id,o.created_at,o.id")
	if err != nil {
		return data, err
	}
	data.Occurrences, err = scanOccurrences(occurrences)
	occurrences.Close()
	if err != nil {
		return data, err
	}
	data.Reviews, err = queryVocabulary(ctx, tx, `SELECT id,word_id,rating,reviewed_at,old_due,old_interval,new_due,new_interval,word_revision,coalesce(undone_at,'')
		FROM word_review_history ORDER BY word_id,word_revision,id`, func(rows *sql.Rows) (backupReview, error) {
		var review backupReview
		err := rows.Scan(&review.ID, &review.WordID, &review.Rating, &review.ReviewedAt, &review.OldDue, &review.OldInterval,
			&review.NewDue, &review.NewInterval, &review.WordRevision, &review.UndoneAt)
		return review, err
	})
	if err != nil {
		return data, err
	}
	data.Books, err = queryVocabulary(ctx, tx, `SELECT id,name,revision FROM wordbooks ORDER BY name_key`, func(rows *sql.Rows) (wordbook, error) {
		item := wordbook{WordIDs: []string{}}
		err := rows.Scan(&item.ID, &item.Name, &item.Revision)
		return item, err
	})
	if err != nil {
		return data, err
	}
	items, err := queryVocabulary(ctx, tx, "SELECT book_id,word_id FROM wordbook_items ORDER BY book_id,rowid", func(rows *sql.Rows) (relation, error) {
		var item relation
		err := rows.Scan(&item.id, &item.parent)
		return item, err
	})
	index := make(map[string]int, len(data.Books))
	for i, book := range data.Books {
		index[book.ID] = i
	}
	for _, item := range items {
		i := index[item.id]
		data.Books[i].WordIDs = append(data.Books[i].WordIDs, item.parent)
	}
	return data, err
}

func csvLiteral(text string) string {
	trimmed := strings.TrimLeft(text, " \t\r\n")
	if strings.HasPrefix(text, "'") || (trimmed != "" && strings.ContainsRune("=+-@", rune(trimmed[0]))) {
		return "'" + text
	}
	return text
}

func vocabularyCSV(words []backupWord) ([]byte, error) {
	var output bytes.Buffer
	output.WriteString("\ufeff")
	writer := csv.NewWriter(&output)
	writer.UseCRLF = true
	_ = writer.Write([]string{"term", "meaning", "partOfSpeech", "collocations"})
	for _, word := range words {
		_ = writer.Write([]string{csvLiteral(word.Term), csvLiteral(word.Meaning), csvLiteral(word.PartOfSpeech), csvLiteral(word.Collocations)})
	}
	writer.Flush()
	return output.Bytes(), writer.Error()
}

func (w *Workspace) exportVocabulary(rw http.ResponseWriter, r *http.Request) {
	format := r.URL.Query().Get("format")
	if format != "json" && format != "csv" {
		fail(rw, 400, "请选择 JSON 或 CSV 格式")
		return
	}
	data, err := w.vocabularySnapshot(r.Context(), format == "json")
	if err != nil {
		wordError(rw, err)
		return
	}
	var output []byte
	contentType := "application/json; charset=utf-8"
	if format == "json" {
		output, err = json.MarshalIndent(data, "", "  ")
	} else {
		contentType = "text/csv; charset=utf-8"
		output, err = vocabularyCSV(data.Words)
	}
	if err != nil {
		wordError(rw, err)
		return
	}
	if len(output) > vocabularyFileLimit {
		fail(rw, 413, "导出文件超过 32 MiB")
		return
	}
	rw.Header().Set("Content-Type", contentType)
	_, _ = rw.Write(output)
}
