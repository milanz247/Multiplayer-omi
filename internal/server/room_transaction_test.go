package server

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/go-sql-driver/mysql"
)

type transactionScript struct {
	begins, commits, rollbacks int
	commitErr, rollbackErr     error
}

func (s *transactionScript) Connect(context.Context) (driver.Conn, error) { return s, nil }
func (s *transactionScript) Driver() driver.Driver                        { return s }
func (s *transactionScript) Open(string) (driver.Conn, error)             { return s, nil }
func (s *transactionScript) Close() error                                 { return nil }
func (s *transactionScript) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected prepared statement")
}
func (s *transactionScript) Begin() (driver.Tx, error) {
	s.begins++
	return s, nil
}
func (s *transactionScript) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	return s.Begin()
}
func (s *transactionScript) Commit() error {
	s.commits++
	return s.commitErr
}
func (s *transactionScript) Rollback() error {
	s.rollbacks++
	return s.rollbackErr
}

func TestRoomTransactionRetryBoundaries(t *testing.T) {
	deadlock := &mysql.MySQLError{Number: 1213, SQLState: [5]byte{'4', '0', '0', '0', '1'}}
	timeout := &mysql.MySQLError{Number: 1205, SQLState: [5]byte{'H', 'Y', '0', '0', '0'}}
	other := &mysql.MySQLError{Number: 1062}
	rollbackErr := errors.New("rollback failed")
	for _, tc := range []struct {
		name                          string
		statementErrors               []error
		commitErr, rollbackErr, want  error
		workCalls, commits, rollbacks int
	}{
		{"deadlock then success", []error{deadlock, nil}, nil, nil, nil, 2, 1, 1},
		{"timeouts bounded", []error{timeout, timeout, timeout}, nil, nil, timeout, 3, 0, 3},
		{"nonretryable statement", []error{other}, nil, nil, other, 1, 0, 1},
		{"no replay when rollback fails", []error{timeout}, nil, rollbackErr, rollbackErr, 1, 0, 1},
		{"no replay after commit error", []error{nil}, deadlock, nil, deadlock, 1, 1, 0},
		{"no replay after ambiguous connection loss at commit", []error{nil}, driver.ErrBadConn, nil, driver.ErrBadConn, 1, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			script := &transactionScript{commitErr: tc.commitErr, rollbackErr: tc.rollbackErr}
			db := sql.OpenDB(script)
			defer db.Close()
			app := New(testConfig(), db, slog.New(slog.NewTextHandler(io.Discard, nil)))
			var calls int
			err := app.roomTransaction(context.Background(), "room.join", func(*sql.Tx) error {
				if calls >= len(tc.statementErrors) {
					t.Fatal("transaction callback replayed unexpectedly")
				}
				err := tc.statementErrors[calls]
				calls++
				return databaseStep("room_members.insert", err)
			})
			if !errors.Is(err, tc.want) {
				t.Fatalf("outcome = %T, want %T", err, tc.want)
			}
			if calls != tc.workCalls || script.begins != tc.workCalls || script.commits != tc.commits || script.rollbacks != tc.rollbacks {
				t.Fatalf("calls=%d begins=%d commits=%d rollbacks=%d", calls, script.begins, script.commits, script.rollbacks)
			}
		})
	}
}

type cancelOnLog struct{ cancel context.CancelFunc }

func (w cancelOnLog) Write(data []byte) (int, error) {
	w.cancel()
	return len(data), nil
}

func TestRoomTransactionCancellationStopsRetry(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	script := &transactionScript{}
	db := sql.OpenDB(script)
	defer db.Close()
	app := New(testConfig(), db, slog.New(slog.NewTextHandler(cancelOnLog{cancel}, nil)))
	err := app.roomTransaction(ctx, "room.join", func(*sql.Tx) error { return &mysql.MySQLError{Number: 1205} })
	if !errors.Is(err, context.Canceled) || script.begins != 1 || script.commits != 0 || script.rollbacks != 1 {
		t.Fatalf("cancellation outcome = %v, begins=%d commits=%d rollbacks=%d", err, script.begins, script.commits, script.rollbacks)
	}
}

func TestDatabaseErrorLogRedactsMySQLMessage(t *testing.T) {
	var log bytes.Buffer
	app := New(testConfig(), nil, slog.New(slog.NewJSONHandler(&log, nil)))
	app.report("room.join", databaseStep("room_members.insert", &mysql.MySQLError{
		Number: 1213, SQLState: [5]byte{'4', '0', '0', '0', '1'}, Message: "private SQL parameter",
	}), "request_id", "test-request")
	for _, value := range []string{`"operation":"room.join"`, `"database_step":"room_members.insert"`, `"mysql_error_number":1213`, `"sqlstate":"40001"`, `"request_id":"test-request"`} {
		if !strings.Contains(log.String(), value) {
			t.Errorf("metadata missing: %s", value)
		}
	}
	if strings.Contains(log.String(), "private SQL parameter") {
		t.Fatal("raw MySQL message was logged")
	}
}
