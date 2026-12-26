package server

import (
	"fmt"
	"io"
	"runtime/metrics"
	"sync/atomic"
	"time"
)

var latencyBuckets = [...]time.Duration{5 * time.Millisecond, 10 * time.Millisecond, 25 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond, 250 * time.Millisecond, 500 * time.Millisecond, time.Second, 2500 * time.Millisecond, 5 * time.Second}

type latencyHistogram struct {
	count, failed, nanos atomic.Uint64
	buckets              [len(latencyBuckets)]atomic.Uint64
}

func (m *latencyHistogram) observe(start time.Time, err error) {
	d := time.Since(start)
	m.nanos.Add(uint64(d))
	for i, b := range latencyBuckets {
		if d <= b {
			m.buckets[i].Add(1)
		}
	}
	if err != nil {
		m.failed.Add(1)
	}
	m.count.Add(1)
}
func (s *Server) observePresident(start time.Time, err error) { s.presidentMetrics.observe(start, err) }
func (m *latencyHistogram) write(w io.Writer, name string) {
	n := m.count.Load()
	fmt.Fprintf(w, "# TYPE %s_seconds histogram\n", name)
	for i, b := range latencyBuckets {
		fmt.Fprintf(w, "%s_seconds_bucket{le=\"%g\"} %d\n", name, b.Seconds(), m.buckets[i].Load())
	}
	fmt.Fprintf(w, "%s_seconds_bucket{le=\"+Inf\"} %d\n%s_seconds_count %d\n%s_seconds_sum %.9f\n%s_failed_total %d\n", name, n, name, n, name, float64(m.nanos.Load())/1e9, name, m.failed.Load())
}
func (s *Server) writePresidentMetrics(w io.Writer) {
	samples := []metrics.Sample{
		{Name: "/gc/heap/allocs:bytes"},
		{Name: "/gc/heap/live:bytes"},
		{Name: "/gc/cycles/total:gc-cycles"},
		{Name: "/sched/goroutines:goroutines"},
	}
	metrics.Read(samples)
	for i, name := range []string{"omi_heap_alloc_bytes_total", "omi_heap_live_bytes", "omi_gc_cycles_total", "omi_goroutines"} {
		if v := samples[i].Value; v.Kind() == metrics.KindUint64 {
			fmt.Fprintf(w, "%s %d\n", name, v.Uint64())
		}
	}
	fmt.Fprintf(w, "omi_voice_turn_urls %d\n", len(s.cfg.VoiceTURN))
	s.presidentBotMetrics.write(w, "omi_president_bot_commit")
	s.presidentMetrics.write(w, "omi_higanna_request")
	s.presidentMoveMetrics.write(w, "omi_higanna_move")
	s.president.Lock()
	defer s.president.Unlock()
	active := 0
	for _, r := range s.president.rooms {
		if time.Now().Before(r.expires) {
			active++
		}
	}
	fmt.Fprintf(w, "omi_higanna_active_rooms %d\n", active)
}
