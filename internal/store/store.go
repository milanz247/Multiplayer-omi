package store

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"omi/internal/config"
	"omi/migrations"
)

func Open(c config.Config) (*sql.DB, error) {
	cfg := mysql.NewConfig()
	cfg.User, cfg.Passwd, cfg.DBName = c.User, c.Password, c.Database
	cfg.Net, cfg.Addr = "tcp", net.JoinHostPort(c.Host, c.DBPort)
	if c.Socket != "" {
		cfg.Net, cfg.Addr = "unix", c.Socket
	}
	cfg.ParseTime = true
	cfg.Loc = time.UTC
	cfg.Collation = "utf8mb4_0900_ai_ci"
	cfg.Params = map[string]string{"time_zone": "'+00:00'"}
	cfg.TLSConfig = c.DBTLS
	cfg.Timeout, cfg.ReadTimeout, cfg.WriteTimeout = 3*time.Second, 5*time.Second, 5*time.Second
	connector, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(c.DBPool)
	db.SetMaxIdleConns(c.DBPool)
	db.SetConnMaxLifetime(5 * time.Minute)
	return db, nil
}

// Migrate uses a connection-scoped MySQL lock. Each migration must be
// retryable because MySQL DDL commits independently of the ledger insert.
func Migrate(ctx context.Context, db *sql.DB) error {
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	var lock int
	if err = conn.QueryRowContext(ctx, "SELECT GET_LOCK(CONCAT(DATABASE(), ':omi:migrate'), 20)").Scan(&lock); err != nil {
		return err
	}
	if lock != 1 {
		return fmt.Errorf("migration lock unavailable")
	}
	defer conn.ExecContext(context.WithoutCancel(ctx), "DO RELEASE_LOCK(CONCAT(DATABASE(), ':omi:migrate'))")
	if _, err = conn.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(80) PRIMARY KEY, applied_at DATETIME(6) NOT NULL)"); err != nil {
		return err
	}
	files, err := migrations.FS.ReadDir(".")
	if err != nil {
		return err
	}
	for _, file := range files {
		var applied int
		if err = conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM schema_migrations WHERE version=?", file.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied > 0 {
			continue
		}
		data, err := migrations.FS.ReadFile(file.Name())
		if err != nil {
			return err
		}
		for _, stmt := range strings.Split(string(data), ";") {
			if strings.TrimSpace(stmt) == "" {
				continue
			}
			if _, err = conn.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("%s: %w", file.Name(), err)
			}
		}
		if _, err = conn.ExecContext(ctx, "INSERT INTO schema_migrations VALUES (?,UTC_TIMESTAMP(6))", file.Name()); err != nil {
			return err
		}
	}
	return nil
}
