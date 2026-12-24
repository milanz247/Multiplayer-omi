package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"omi/frontend"
	"omi/internal/config"
	"omi/internal/server"
	"omi/internal/store"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "reason", err.Error())
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if len(os.Args) > 2 {
		return errors.New("usage: omi [migrate|healthcheck]")
	}
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		client := http.Client{Timeout: 2 * time.Second}
		res, err := client.Get("http://127.0.0.1:" + cfg.Port + "/health/ready")
		if err != nil {
			return errors.New("readiness request failed")
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return errors.New("server is not ready")
		}
		return nil
	}
	if len(os.Args) == 2 && os.Args[1] != "migrate" {
		return errors.New("unknown command")
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, err := store.Open(cfg)
	if err != nil {
		return errors.New("invalid database connection configuration")
	}
	defer db.Close()
	startup, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if err = db.PingContext(startup); err != nil {
		return errors.New("cannot connect to MySQL")
	}
	if len(os.Args) == 2 {
		if err = store.Migrate(startup, db); err != nil {
			return fmt.Errorf("migration failed (%T)", err)
		}
		logger.Info("database migrations applied")
		return nil
	}
	lock, err := instanceLock(startup, db, cfg.Database)
	if err != nil {
		return err
	}
	defer lock.Close()
	app := server.New(cfg, db, logger)
	if err = app.Recover(startup); err != nil {
		return fmt.Errorf("room recovery failed (%T); check migrations and database connectivity", err)
	}
	httpServer := &http.Server{Addr: ":" + cfg.Port, Handler: frontend.WithApp(app.Handler()), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 12 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 8192}
	workerDone := make(chan struct{})
	go func() { defer close(workerDone); app.Run(ctx) }()
	exit := make(chan error, 1)
	go func() { logger.Info("listening", "port", cfg.Port); exit <- httpServer.ListenAndServe() }()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var result error
runServer:
	for {
		select {
		case <-ctx.Done():
			break runServer
		case e := <-exit:
			if !errors.Is(e, http.ErrServerClosed) {
				result = e
			}
			break runServer
		case <-ticker.C:
			check, done := context.WithTimeout(ctx, 2*time.Second)
			err = lock.PingContext(check)
			done()
			if err != nil {
				result = errors.New("lost database ownership connection")
				break runServer
			}
		}
	}
	stop()
	shutdown, finish := context.WithTimeout(context.Background(), 15*time.Second)
	defer finish()
	httpErr := make(chan error, 1)
	go func() { httpErr <- httpServer.Shutdown(shutdown) }()
	wsErr := app.Shutdown(shutdown)
	select {
	case <-workerDone:
	case <-shutdown.Done():
	}
	return errors.Join(result, wsErr, <-httpErr)
}

func instanceLock(ctx context.Context, db *sql.DB, name string) (*sql.Conn, error) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return nil, errors.New("cannot reserve database ownership connection")
	}
	hash := sha256.Sum256([]byte(name))
	var acquired sql.NullInt32
	key := fmt.Sprintf("omi:backend:%x", hash[:24])
	if err = conn.QueryRowContext(ctx, "SELECT GET_LOCK(?,0)", key).Scan(&acquired); err != nil || !acquired.Valid || acquired.Int32 != 1 {
		conn.Close()
		return nil, errors.New("database ownership lock unavailable")
	}
	return conn, nil
}
