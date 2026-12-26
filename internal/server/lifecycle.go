package server

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"omi/internal/game"
)

func (s *Server) connectivity(ctx context.Context, player, connection string, connected bool) error {
	unlock := s.playerLocks.lock(player)
	defer unlock()
	current := s.hub.connection(player)
	if (connected && current != connection) || (!connected && current != "") {
		return nil
	}
	id, err := s.currentID(ctx, player)
	if errors.Is(err, missing) {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = s.change(ctx, id, "room.connectivity", "", "", nil, func(r *room, now time.Time) ([]game.Event, error) {
		return s.connectionChange(r, player, connection, connected, now), nil
	})
	return err
}

func (s *Server) connectionChange(r *room, player, connection string, connected bool, now time.Time) []game.Event {
	index := r.index(player)
	if index < 0 || r.Members[index].Bot {
		return nil
	}
	m := &r.Members[index]
	if connected && m.Connection == connection || !connected && m.Connection != connection {
		return nil
	}
	var events []game.Event
	if r.Status == inProgress {
		events = s.expireDue(r, now)
	}
	if connected {
		wasSubstitute := r.substitute(*m)
		m.Connection, m.Connected, m.ReconnectBy = connection, true, nil
		if wasSubstitute && r.Match.State.Turn == m.Seat && r.Match.State.Phase != game.Paused {
			s.scheduleTurn(r, now, nil)
		}
		events = append(events, one("room.player.reconnected", m.MemberView)...)
		if r.Status == inProgress && r.Match.State.Turn == m.Seat && r.Match.State.Phase == game.Paused {
			if err := r.Match.State.Resume(); err == nil {
				deadline := now.Add(s.cfg.Turn)
				r.Match.TurnDeadline, r.Match.RecoveryDeadline = &deadline, nil
				events = append(events, one("game.resumed", map[string]any{"turn_deadline": deadline})...)
			}
		}
	} else {
		m.Connection, m.Connected, m.Ready = "", false, false
		for i := range r.Members {
			r.Members[i].Rematch = false
		}
		if r.Status == inProgress {
			deadline := now.Add(takeoverDelay)
			m.ReconnectBy = &deadline
			if r.Match.State.Phase == game.Paused && r.Match.State.Turn == m.Seat {
				r.Match.RecoveryDeadline = &deadline
			}
		}
		events = append(events, one("room.player.disconnected", m.MemberView)...)
		events = append(events, s.pauseIfRequired(r, now)...)
	}
	readyStatus(r)
	return events
}

func (s *Server) pauseIfRequired(r *room, now time.Time) []game.Event {
	if r.Status != inProgress || r.Match.State.Phase == game.Paused {
		return nil
	}
	for _, m := range r.Members {
		if m.Seat == r.Match.State.Turn && !m.Connected && !r.substitute(m) {
			until := m.ReconnectBy
			if until == nil {
				deadline := now.Add(takeoverDelay)
				until = &deadline
			}
			return s.pause(r, *until, "player_disconnected")
		}
	}
	return nil
}

func (s *Server) pause(r *room, until time.Time, reason string) []game.Event {
	if err := r.Match.State.Pause(); err != nil {
		return nil
	}
	r.Match.TurnDeadline, r.Match.RecoveryDeadline = nil, &until
	return one("game.paused", map[string]any{"reason": reason, "recovery_deadline": until, "seat": r.Match.State.Turn})
}

func (s *Server) expireDue(r *room, now time.Time) []game.Event {
	due := r.due()
	if due == nil || now.Before(*due) {
		return nil
	}
	if r.Status != inProgress {
		r.Status = expired
		r.Members = nil
		return one("room.updated", map[string]any{"status": expired})
	}
	var events []game.Event
	for i := range r.Members {
		m := &r.Members[i]
		if m.ReconnectBy != nil && !now.Before(*m.ReconnectBy) {
			if !r.humanOnline() {
				return s.abandon(r, now, "reconnect_expired")
			}
			m.ReconnectBy = nil
			if m.Bot {
				m.Connected = true
				events = append(events, one("room.updated", r.view())...)
				continue
			}
			events = append(events, one("room.player.disconnected", m.MemberView)...)
		}
	}
	if deadline := r.Match.RecoveryDeadline; deadline != nil && !now.Before(*deadline) {
		for _, m := range r.Members {
			if m.Seat == r.Match.State.Turn && (r.substitute(m) || m.Bot && m.ReconnectBy == nil) {
				if r.Match.State.Resume() == nil {
					r.Match.RecoveryDeadline = nil
					s.scheduleTurn(r, now, nil)
					return append(events, one("game.resumed", map[string]any{"turn_deadline": r.Match.TurnDeadline})...)
				}
			}
		}
		return s.abandon(r, now, "recovery_expired")
	}
	if len(events) > 0 {
		return events
	}
	if deadline := r.Match.TurnDeadline; deadline != nil && !now.Before(*deadline) && r.turnBot() < 0 {
		until := deadline.Add(s.cfg.Grace)
		if !now.Before(until) {
			return s.abandon(r, now, "turn_timeout")
		}
		return s.pause(r, until, "turn_timeout")
	}
	return nil
}

// Recover invalidates persisted socket ownership before the listener opens.
// Existing absolute deadlines survive a restart, including paused matches.
func (s *Server) Recover(ctx context.Context) error {
	if err := s.recoverPresident(ctx); err != nil {
		return err
	}
	for {
		ids, err := s.ids(ctx, `SELECT DISTINCT room_id FROM room_members WHERE connection_id IS NOT NULL ORDER BY room_id LIMIT 128`)
		if err != nil {
			return err
		}
		if len(ids) == 0 {
			return nil
		}
		for _, id := range ids {
			_, err = s.change(ctx, id, "room.recover", "", "", nil, func(r *room, now time.Time) ([]game.Event, error) {
				var events []game.Event
				for _, m := range r.Members {
					if m.Connected && !m.Bot {
						events = append(events, s.connectionChange(r, m.ID, m.Connection, false, now)...)
					}
				}
				return append(events, s.expireDue(r, now)...), nil
			})
			if err != nil {
				return err
			}
		}
	}
}

func (s *Server) ids(ctx context.Context, query string, args ...any) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// Run handles only indexed due rows and caps work per pass. Availability
// depends on durable absolute deadlines, with no goroutine or timer per room.
func (s *Server) Run(ctx context.Context) {
	botsDone := make(chan struct{})
	go func() {
		defer close(botsDone)
		s.runPresidentBots(ctx)
	}()
	defer func() { <-botsDone }()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	presence := time.NewTicker(time.Second)
	defer presence.Stop()
	maintenance := time.NewTicker(time.Minute)
	defer maintenance.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweep(ctx)
		case <-presence.C:
			s.checkPresidentPresence(ctx, time.Now())
		case <-maintenance.C:
			s.prune(ctx)
			if err := s.prunePresident(ctx); err != nil {
				s.report("president_prune", err)
			}
			s.reconcile(ctx)
		}
	}
}

func (s *Server) sweep(ctx context.Context) {
	deadline, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ids, err := s.ids(deadline, "SELECT id FROM rooms WHERE next_due<=UTC_TIMESTAMP(6) ORDER BY next_due LIMIT 64")
	if err != nil {
		s.report("scheduled_room_query", err)
		return
	}
	if len(ids) == 0 {
		return
	}
	var group sync.WaitGroup
	jobs := make(chan string, len(ids))
	for _, id := range ids {
		jobs <- id
	}
	close(jobs)
	for range min(4, len(ids)) {
		group.Go(func() {
			for id := range jobs {
				_, err := s.change(deadline, id, "room.sweep", "", "", nil, func(r *room, now time.Time) ([]game.Event, error) { return s.processDue(r, now) })
				if err != nil {
					s.report("scheduled_room_action", err)
				}
			}
		})
	}
	group.Wait()
}

func (s *Server) prune(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	for _, query := range []string{
		"DELETE FROM ws_tickets WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 1000",
		"DELETE FROM sessions WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 1000",
		"DELETE FROM action_receipts WHERE created_at<UTC_TIMESTAMP(6)-INTERVAL 7 DAY AND (game_id IS NULL OR NOT EXISTS (SELECT 1 FROM games g WHERE g.id=action_receipts.game_id AND g.completed_at IS NULL)) LIMIT 1000",
	} {
		if _, err := s.db.ExecContext(ctx, query); err != nil {
			s.report("prune", err)
		}
	}
}

func (s *Server) reconcile(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	after := ""
	for {
		rows, err := s.db.QueryContext(ctx, `SELECT player_id,connection_id FROM room_members
   WHERE player_id>? AND connection_id IS NOT NULL ORDER BY player_id LIMIT 128`, after)
		if err != nil {
			s.report("reconcile", err)
			return
		}
		var batch []struct{ player, connection string }
		for rows.Next() {
			var p struct{ player, connection string }
			if err = rows.Scan(&p.player, &p.connection); err != nil {
				break
			}
			batch = append(batch, p)
		}
		err = errors.Join(err, rows.Err(), rows.Close())
		if err != nil {
			s.report("reconcile", err)
			return
		}
		for _, p := range batch {
			after = p.player
			if s.hub.connection(p.player) == "" {
				if err = s.connectivity(ctx, p.player, p.connection, false); err != nil {
					s.report("reconcile", err)
				}
			}
		}
		if len(batch) < 128 {
			return
		}
	}
}

func (s *Server) roomView(ctx context.Context, player, id string) (RoomView, error) {
	r, err := s.roomState(ctx, player, id)
	if err != nil {
		return RoomView{}, err
	}
	return r.view(), nil
}

// Load membership, room and match in one consistent read transaction.
func (s *Server) roomState(ctx context.Context, player, id string) (*room, error) {
	if id == "" {
		current, err := s.currentID(ctx, player)
		if err != nil {
			return nil, err
		}
		id = current
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, databaseStep("room_view.begin", err)
	}
	defer tx.Rollback()
	r, err := loadRoom(ctx, tx, id, false)
	if err != nil {
		return nil, databaseStep("room_view.load", err)
	}
	if r.index(player) < 0 {
		return nil, missing
	}
	if r.Status != inProgress && !time.Now().Before(r.Expires) {
		return nil, missing
	}
	return r, nil
}

func (s *Server) gameView(ctx context.Context, player, id string) (GameView, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return GameView{}, err
	}
	defer tx.Rollback()
	m, roomID, err := loadMatch(ctx, tx, id)
	if err != nil {
		return GameView{}, err
	}
	var live bool
	if err = tx.QueryRowContext(ctx, "SELECT COALESCE(game_id=?,0) FROM rooms WHERE id=?", id, roomID).Scan(&live); err != nil {
		return GameView{}, err
	}
	players, err := matchPlayers(ctx, tx, id, live, roomID)
	if err != nil {
		return GameView{}, err
	}
	for _, p := range players {
		if p.ID == player {
			return m.view(roomID, players, p.Seat, s.cfg.Turn), nil
		}
	}
	return GameView{}, missing
}
