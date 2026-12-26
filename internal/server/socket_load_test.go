package server

import (
	"encoding/json"
	"os"
	"slices"
	"sync"
	"testing"
	"time"
)

// Never target a remote game server. All connections terminate in httptest.
func TestMySQLSocketLoad(t *testing.T) {
	if os.Getenv("OMI_DISPOSABLE_LOAD") != "1" {
		t.Skip("requires explicit disposable load run")
	}
	s := mysqlTest(t)
	s.db.SetMaxOpenConns(24)
	s.db.SetMaxIdleConns(24)
	const count = 1000
	clients := make([]*simulatedPlayer, count)
	start := time.Now()
	for i := range clients {
		clients[i] = s.player(t)
		clients[i].connect()
	}
	if n := s.app.hub.count(); n != count {
		t.Fatalf("only %d clients connected", n)
	}
	ramp := time.Since(start)
	times := make([]time.Duration, count)
	var group sync.WaitGroup
	gate := make(chan struct{})
	for i, player := range clients {
		group.Go(func() {
			<-gate
			now := time.Now()
			id := uuid()
			_ = player.ws.SetWriteDeadline(now.Add(10 * time.Second))
			_ = player.ws.SetReadDeadline(now.Add(10 * time.Second))
			err := player.ws.WriteJSON(wsRequest{Protocol: 1, Type: "ping", Request: id, Payload: json.RawMessage("{}")})
			var reply event
			if err == nil {
				err = player.ws.ReadJSON(&reply)
			}
			if err != nil || reply.Type != "pong" || reply.Request != id {
				t.Errorf("ping %d: %s %v", i, reply.Type, err)
			}
			times[i] = time.Since(now)
		})
	}
	close(gate)
	group.Wait()
	slices.Sort(times)
	t.Logf("socket burst clients=%d ramp=%s p50=%s p95=%s p99=%s", count, ramp, times[499], times[949], times[989])
}
