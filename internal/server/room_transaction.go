package server

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"github.com/go-sql-driver/mysql"
)

type databaseStepError struct {
	step string
	err  error
}

func (e *databaseStepError) Error() string { return e.step + ": " + e.err.Error() }
func (e *databaseStepError) Unwrap() error { return e.err }

func databaseStep(step string, err error) error {
	if err == nil {
		return nil
	}
	return &databaseStepError{step, err}
}

func mysqlLockError(err error) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && (mysqlErr.Number == 1213 || mysqlErr.Number == 1205)
}

// Room transactions may be retried only after a lock error during a statement
// and a successful rollback. In particular, 1205 may roll back just the failed
// statement. A commit error is always returned to the caller as-is.
func (s *Server) roomTransaction(ctx context.Context, operation string, work func(*sql.Tx) error) (result error) {
	start := time.Now()
	defer func() {
		s.observeDatabase(start)
		s.roomLatency.observe(start, result)
	}()
	const maxAttempts = 3
	for attempt := 1; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		retry, err := s.roomTransactionAttempt(ctx, work)
		if !retry || attempt == maxAttempts {
			return err
		}

		half := (10 * time.Millisecond) << (attempt - 1)
		delay := half + rand.N(half)
		s.logDatabaseError(slog.LevelWarn, "retrying room transaction", operation, err,
			"attempt", attempt, "backoff", delay, "request_id", ctx.Value(requestKey{}))
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

func (s *Server) roomTransactionAttempt(ctx context.Context, work func(*sql.Tx) error) (bool, error) {
	tx, err := s.begin(ctx)
	if err != nil {
		return false, databaseStep("begin", err)
	}
	defer tx.Rollback()

	if err = work(tx); err != nil {
		if !mysqlLockError(err) {
			return false, err
		}
		if rollbackErr := tx.Rollback(); rollbackErr != nil {
			return false, errors.Join(err, databaseStep("rollback", rollbackErr))
		}
		return true, err
	}

	return false, databaseStep("commit", tx.Commit())
}
