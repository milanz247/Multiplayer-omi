package server

import (
	"fmt"
	"io"
	"sync/atomic"
	"time"
)

var higannaBuckets = [...]time.Duration{5 * time.Millisecond, 10 * time.Millisecond, 25 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond, 250 * time.Millisecond, 500 * time.Millisecond, time.Second, 2500 * time.Millisecond, 5 * time.Second}

type higannaMetrics struct {
	count, failed, nanos atomic.Uint64
	buckets              [len(higannaBuckets)]atomic.Uint64
}

func (m *higannaMetrics) observe(start time.Time, err error) {
	d := time.Since(start)
	m.nanos.Add(uint64(d))
	for i, b := range higannaBuckets {
		if d <= b {
			m.buckets[i].Add(1)
		}
	}
	if err != nil {
		m.failed.Add(1)
	}
	m.count.Add(1)
}
func (s *Server) observeHiganna(start time.Time, err error) { s.higMetrics.observe(start, err) }
func (m *higannaMetrics) write(w io.Writer, name string) {
	n := m.count.Load()
	fmt.Fprintf(w, "# TYPE %s_seconds histogram\n", name)
	for i, b := range higannaBuckets {
		fmt.Fprintf(w, "%s_seconds_bucket{le=\"%g\"} %d\n", name, b.Seconds(), m.buckets[i].Load())
	}
	fmt.Fprintf(w, "%s_seconds_bucket{le=\"+Inf\"} %d\n%s_seconds_count %d\n%s_seconds_sum %.9f\n%s_failed_total %d\n", name, n, name, n, name, float64(m.nanos.Load())/1e9, name, m.failed.Load())
}
func (s *Server) writeHigannaMetrics(w io.Writer) {
	s.higMetrics.write(w, "omi_higanna_request")
	s.higMoveMetrics.write(w, "omi_higanna_move")
	s.hig.Lock()
	defer s.hig.Unlock()
	active := 0
	for _, r := range s.hig.rooms {
		if time.Now().Before(r.expires) {
			active++
		}
	}
	fmt.Fprintf(w, "omi_higanna_active_rooms %d\n", active)
}
