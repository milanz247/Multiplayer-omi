package server

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-sql-driver/mysql"
	"golang.org/x/time/rate"
	"omi/internal/config"
)

// Keep independent seats and rooms from queuing behind unrelated slow transactions.
// Two 8192-slot arrays use 128 KiB per server with 8-byte mutexes.
type stripes [8192]sync.Mutex

func (s *stripes) lock(key string) func() {
	hash := fnv.New32a()
	_, _ = hash.Write([]byte(key))
	slot := &s[hash.Sum32()%uint32(len(s))]
	slot.Lock()
	return slot.Unlock
}

type counters struct {
	accepted, rejected, reconnects, dbErrors, dbCount, dbNanos, actionCount, actionNanos, wsCount, wsNanos atomic.Uint64
}

type bucket struct {
	limiter *rate.Limiter
	seen    time.Time
}

type limiters struct {
	mu        sync.Mutex
	entries   map[string]bucket
	nextPrune time.Time
}

func (l *limiters) allow(key string, r rate.Limit, burst int) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.entries == nil {
		l.entries = make(map[string]bucket)
	}
	if now.After(l.nextPrune) {
		for key, b := range l.entries {
			if now.Sub(b.seen) > 10*time.Minute {
				delete(l.entries, key)
			}
		}
		l.nextPrune = now.Add(time.Minute)
	}
	b, ok := l.entries[key]
	if !ok {
		if len(l.entries) >= 32768 {
			return false
		}
		b.limiter = rate.NewLimiter(r, burst)
	}
	b.seen = now
	l.entries[key] = b
	return b.limiter.AllowN(now, 1)
}

type Server struct {
	president                    presidentRooms
	quick                  sync.Mutex
	presidentMetrics             latencyHistogram
	presidentBotMetrics          latencyHistogram
	presidentMoveMetrics         latencyHistogram
	actionLatency          latencyHistogram
	roomLatency            latencyHistogram
	botLag                 latencyHistogram
	cfg                    config.Config
	db                     *sql.DB
	log                    *slog.Logger
	started                time.Time
	hub                    hub
	limits                 limiters
	metrics                counters
	playerLocks, roomLocks stripes
	slots                  chan struct{}
}

func New(cfg config.Config, db *sql.DB, log *slog.Logger) *Server {
	return &Server{cfg: cfg, db: db, log: log, started: time.Now(), slots: make(chan struct{}, cfg.MaxConnections)}
}

func (s *Server) Shutdown(ctx context.Context) error {
	return s.hub.shutdown(ctx)
}

func (s *Server) report(operation string, err error, attrs ...any) {
	if err == nil || errors.Is(err, context.Canceled) {
		return
	}
	if f := asFault(err); f != internal {
		return
	}
	s.metrics.dbErrors.Add(1)
	s.logDatabaseError(slog.LevelError, "backend operation failed", operation, err, attrs...)
}

func (s *Server) logDatabaseError(level slog.Level, message, operation string, err error, attrs ...any) {
	attrs = append(attrs, "operation", operation, "error_type", fmt.Sprintf("%T", err))
	var step *databaseStepError
	if errors.As(err, &step) {
		attrs = append(attrs, "database_step", step.step)
	}
	var mysqlErr *mysql.MySQLError
	if errors.As(err, &mysqlErr) {
		attrs = append(attrs, "mysql_error_number", mysqlErr.Number, "sqlstate", string(mysqlErr.SQLState[:]))
	}
	// MySQL error text may include query parameter values. Log only metadata.
	s.log.Log(context.Background(), level, message, attrs...)
}

func (s *Server) ip(r *http.Request) string {
	remote, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		remote = r.RemoteAddr
	}
	if s.cfg.TrustProxy {
		if forwarded := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Real-IP"))); forwarded != nil {
			return forwarded.String()
		}
	}
	return remote
}

func (s *Server) observeDatabase(start time.Time) {
	s.metrics.dbCount.Add(1)
	s.metrics.dbNanos.Add(uint64(time.Since(start)))
}

func (s *Server) ping(ctx context.Context) error {
	defer s.observeDatabase(time.Now())
	return s.db.PingContext(ctx)
}

func (s *Server) observeAction(start time.Time, err error) {
	s.actionLatency.observe(start, err)
	s.metrics.actionCount.Add(1)
	s.metrics.actionNanos.Add(uint64(time.Since(start)))
	if err == nil {
		s.metrics.accepted.Add(1)
	} else {
		s.metrics.rejected.Add(1)
	}
}

func (s *Server) operational(w http.ResponseWriter, r *http.Request) {
	token := s.cfg.MetricsToken
	if token == "" || subtle.ConstantTimeCompare([]byte(bearer(r)), []byte(token)) != 1 {
		replyError(w, missing)
		return
	}
	var rooms, games int
	start := time.Now()
	err := s.db.QueryRowContext(r.Context(), `SELECT
  (SELECT COUNT(*) FROM rooms WHERE status IN ('WAITING','READY','IN_PROGRESS','COMPLETED')),
  (SELECT COUNT(*) FROM rooms WHERE status='IN_PROGRESS')`).Scan(&rooms, &games)
	s.metrics.dbCount.Add(1)
	s.metrics.dbNanos.Add(uint64(time.Since(start)))
	if err != nil {
		s.report("metrics", err)
		replyError(w, unavailable)
		return
	}
	m := &s.metrics
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	fmt.Fprintf(w, "omi_active_websockets %d\nomi_connected_players %d\nomi_active_rooms %d\nomi_active_matches %d\n", len(s.slots), s.hub.count(), rooms, games)
	fmt.Fprintf(w, "omi_actions_accepted_total %d\nomi_actions_rejected_total %d\nomi_reconnections_total %d\nomi_database_errors_total %d\n",
		m.accepted.Load(), m.rejected.Load(), m.reconnects.Load(), m.dbErrors.Load())
	fmt.Fprintf(w, "omi_database_seconds_count %d\nomi_database_seconds_sum %.9f\nomi_action_seconds_count %d\nomi_action_seconds_sum %.9f\n",
		m.dbCount.Load(), float64(m.dbNanos.Load())/1e9, m.actionCount.Load(), float64(m.actionNanos.Load())/1e9)
	fmt.Fprintf(w, "omi_websocket_message_seconds_count %d\nomi_websocket_message_seconds_sum %.9f\nomi_uptime_seconds %.3f\n",
		m.wsCount.Load(), float64(m.wsNanos.Load())/1e9, time.Since(s.started).Seconds())
	s.actionLatency.write(w, "omi_command")
	s.roomLatency.write(w, "omi_room_transaction")
	s.botLag.write(w, "omi_bot_overdue")
	stats := s.db.Stats()
	fmt.Fprintf(w, "omi_db_idle %d\nomi_db_open %d\nomi_db_max %d\n", stats.Idle, stats.OpenConnections, stats.MaxOpenConnections)
	fmt.Fprintf(w, "omi_db_in_use %d\nomi_db_wait_total %d\nomi_db_wait_seconds_total %f\n", stats.InUse, stats.WaitCount, stats.WaitDuration.Seconds())
	s.writePresidentMetrics(w)
}

func writeLog(log *slog.Logger, request, method string, start time.Time) {
	log.Debug("http request", "request_id", request, "method", method, "duration", time.Since(start))
}
