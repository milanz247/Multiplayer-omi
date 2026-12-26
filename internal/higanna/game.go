// Package higanna is shared by private online rooms and offline WebAssembly.
package higanna

import (
	"crypto/rand"
	"math/big"
	"slices"
)

type Move struct {
	Kind    string
	Cards   []int
	Version int
	As      []int
}
type RoundStats struct {
	Moves, Passed, Cards, Runs, Sets, Jokers, Largest int
}

type Player struct {
	Stats RoundStats
	Avatar string `json:",omitempty"`
	AwayUntil  int64 `json:",omitempty"`
	Left       bool  `json:",omitempty"`
	Name       string
	Bot, Ready bool
	Count      int
}
type View struct {
	Packs                                      int
	Code, Phase                                string
	Players                                    []Player
	Turn, Last, Round, Version, Streak, Passes int
	Played                                     []int
	Pile, Order, Previous                      []int
}
type Game struct {
	View
	Hands [][]int
}
type Snapshot struct {
	View
	Me         int
	Hand, Hint []int
}

func (g *Game) Snapshot(i int) Snapshot {
	s := Snapshot{View: g.View, Me: i}
	if i < len(g.Hands) {
		s.Hand = g.Hands[i]
	}
	if i == g.Turn {
		s.Hint = g.hint()
	}
	return s
}
func New(name string, n, bots int) *Game {
	return NewTable(name, n, bots, 1)
}
func NewTable(name string, n, bots, packs int) *Game {
	// Older callers and snapshots omit Packs.
	if packs == 0 {
		packs = 1
	}
	if packs < 1 || packs > 4 || n < 3 || n > 10 || bots < 0 || bots >= n {
		return nil
	}
	g := &Game{View: View{Packs: packs, Phase: "waiting", Players: make([]Player, n), Last: -1}}
	g.Players[0].Name = name
	for i := n - bots; i < n; i++ {
		g.Players[i] = Player{Name: []string{"", "Amal", "Nila", "Kavi", "Devi", "Ravi", "Maya", "Tharu", "Dinuka", "Isha"}[i], Bot: true, Ready: true}
	}
	return g
}
func (g *Game) deal() {
	n := len(g.Players)
	deck := make([]int, 54*max(1, g.Packs))
	for i := range deck {
		j, _ := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		deck[i] = deck[j.Int64()]
		deck[j.Int64()] = i
	}
	g.Hands = make([][]int, n)
	for i, c := range deck {
		g.Hands[i%n] = append(g.Hands[i%n], c)
	}
	for i, h := range g.Hands {
		sortHand(h)
		g.Players[i].Stats = RoundStats{}
		g.Players[i].Count = len(h)
	}
	g.Round++
	g.Previous, g.Order = g.Order, nil
	g.clear()
	g.Turn = 0
	g.Phase = "play"
	if g.Round > 1 {
		g.Phase = "exchange"
		g.Turn = g.Previous[n-1]
	}
}
func (g *Game) clear() { g.Played = nil; g.Pile = nil; g.Streak = 0; g.Passes = 0; g.Last = -1 }

// Physical IDs identify the pack. Piles only contain resolved faces.
func face(id int) int { return id % 54 }
func sortHand(h []int) {
	slices.SortFunc(h, func(a, b int) int {
		if face(a) == face(b) {
			return a - b
		}
		return face(a) - face(b)
	})
}

// Consecutive IDs within each rank represent the four suits.
const minRun = 2

func run(c []int) bool             { return len(c) >= minRun && c[0]/4 != c[1]/4 }
func (g *Game) legal(c []int) bool { return g.resolve(c) != nil }

// Resolve sorted physical cards into a comparison pile. Keep the physical IDs
// separate for display and hand removal, even when a joker fills a gap.
func (g *Game) resolve(c []int) []int {
	options := g.options(c)
	if len(options) == 0 {
		return nil
	}
	return options[0]
}

// Options supplies only legal resolved combinations for the current player.
func (g *Game) Options(seat int, c []int) [][]int {
	if g.Phase != "play" || seat != g.Turn {
		return nil
	}
	c = slices.Clone(c)
	slices.Sort(c)
	return g.options(c)
}
func (g *Game) options(c []int) [][]int {
	n := len(c)
	if n == 0 || len(g.Pile) > 0 && n != len(g.Pile) || g.Turn < 0 || g.Turn >= len(g.Hands) {
		return nil
	}
	c = slices.Clone(c)
	slices.Sort(c)
	for i, x := range c {
		if x < 0 || x >= 54*max(1, g.Packs) || !slices.Contains(g.Hands[g.Turn], x) || i > 0 && x <= c[i-1] {
			return nil
		}
	}
	for i := range c {
		c[i] = face(c[i])
	}
	slices.Sort(c)
	k, _ := slices.BinarySearch(c, 52)
	real := c[:k]
	start := 0
	if len(g.Pile) > 0 {
		start = g.Pile[len(g.Pile)-1]/4 + 1
	}
	var opts [][]int
	if !run(g.Pile) && (k == 0 || real[0]/4 == real[k-1]/4) {
		// Preserve the existing default (highest rank for all-joker sets).
		for rank := 12; rank >= start; rank-- {
			if k > 0 && rank != real[0]/4 || g.Streak >= 3 && rank != start {
				continue
			}
			out := slices.Clone(c)
			j := k
			for x := rank * 4; j < n; x++ {
				if x >= rank*4+4 {
					out[j] = rank * 4
					j++
					continue
				}
				if !slices.Contains(real, x) {
					out[j] = x
					j++
				}
			}
			opts = append(opts, out)
		}
	}
	if n < minRun || len(g.Pile) > 0 && !run(g.Pile) {
		return opts
	}
	if len(slices.Compact(slices.Clone(real))) != k {
		return opts
	}
	// The lowest legal run is the default. Show other valid assignments too.
	for rank := start; rank+n <= 13; rank++ {
		for suit := 0; suit < 4; suit++ {
			out := make([]int, n)
			for i := range out {
				out[i] = (rank+i)*4 + suit
			}
			valid := true
			for _, x := range real {
				if !slices.Contains(out, x) {
					valid = false
					break
				}
			}
			if valid {
				opts = append(opts, out)
			}
		}
	}
	return opts
}
func (g *Game) next(i int) int {
	for {
		i = (i + 1) % len(g.Hands)
		if len(g.Hands[i]) > 0 {
			return i
		}
	}
}
func (g *Game) exchange(card int) bool {
	h := g.Hands[g.Turn]
	idx := slices.Index(h, card)
	if idx < 0 {
		return false
	}
	king := g.Previous[0]
	if g.Turn != king {
		if face(card)/4 != face(h[len(h)-1])/4 {
			return false
		}
		g.Hands[g.Turn] = slices.Delete(h, idx, idx+1)
		g.Turn = king
		g.Hands[king] = append(g.Hands[king], card)
		sortHand(g.Hands[king])
	} else {
		last := g.Previous[len(g.Previous)-1]
		g.Hands[last] = append(g.Hands[last], card)
		sortHand(g.Hands[last])
		g.Hands[king] = slices.Delete(h, idx, idx+1)
		g.Phase = "play"
		g.Turn = g.Previous[1]
	}
	for i, h := range g.Hands {
		g.Players[i].Count = len(h)
	}
	return true
}

// The first present human can deal again if the original host left.
func (g *Game) Host() int {
	if g.Phase == "done" && g.Code != "" {
		for i, p := range g.Players {
			if !p.Bot && p.AwayUntil == 0 {
				return i
			}
		}
		return -1
	}
	return 0
}

func (g *Game) Apply(i int, m Move) bool {
	if m.Version != g.Version {
		return false
	}
	switch m.Kind {
	case "ready", "unready":
		if g.Phase != "waiting" || i < 0 || i >= len(g.Players) || g.Players[i].Bot || g.Players[i].Name == "" {
			return false
		}
		g.Players[i].Ready = m.Kind == "ready"
	case "start":
		if i != g.Host() || (g.Phase != "waiting" && g.Phase != "done") {
			return false
		}
		for _, p := range g.Players {
			if p.Name == "" || g.Phase == "waiting" && g.Code != "" && !p.Bot && !p.Ready {
				return false
			}
		}
		g.deal()
	case "pass":
		if g.Phase != "play" || i != g.Turn || len(g.Pile) == 0 {
			return false
		}
		g.Players[i].Stats.Passed++
		g.Passes++
		g.Turn = g.next(i)
		needed := len(g.Hands) - len(g.Order)
		if len(g.Hands[g.Last]) > 0 {
			needed--
		}
		if g.Passes >= needed {
			g.clear()
		}
	case "play":
		if i != g.Turn {
			return false
		}
		if g.Phase == "exchange" {
			if len(m.Cards) != 1 || !g.exchange(m.Cards[0]) {
				return false
			}
			break
		}
		c := slices.Clone(m.Cards)
		slices.Sort(c)
		if g.Phase != "play" {
			return false
		}
		physical := c
		c = g.resolve(physical)
		if len(m.As) > 0 {
			c = nil
			for _, out := range g.options(physical) {
				if slices.Equal(out, m.As) {
					c = out
					break
				}
			}
		}
		if c == nil {
			return false
		}
		if len(c) == 1 && len(g.Pile) == 1 && c[0]/4 == g.Pile[0]/4+1 {
			g.Streak++
		} else if len(c) == 1 {
			g.Streak = 1
		} else {
			g.Streak = 0
		}
		stats := &g.Players[i].Stats
		stats.Moves++
		stats.Cards += len(physical)
		stats.Largest = max(stats.Largest, len(physical))
		if run(c) {
			stats.Runs++
		} else if len(c) > 1 {
			stats.Sets++
		}
		for _, id := range physical {
			if face(id) >= 52 {
				stats.Jokers++
			}
		}
		g.Played = physical
		g.Pile = c
		g.Last = i
		g.Passes = 0
		g.Hands[i] = slices.DeleteFunc(g.Hands[i], func(x int) bool { return slices.Contains(physical, x) })
		g.Players[i].Count = len(g.Hands[i])
		if len(g.Hands[i]) == 0 {
			g.Order = append(g.Order, i)
		}
		g.Turn = g.next(i)
		if len(g.Order) == len(g.Hands)-1 {
			g.Order = append(g.Order, g.Turn)
			g.Phase = "done"
			g.Turn = -1
		} else if c[len(c)-1]/4 == 12 || run(c) && c[len(c)-1]/4+len(c) > 12 {
			if len(g.Hands[i]) > 0 {
				g.Turn = i
			}
			g.clear()
		}
	default:
		return false
	}
	g.Version++
	return true
}
func (g *Game) hint() []int {
	if g.Phase != "play" && g.Phase != "exchange" {
		return nil
	}
	h := g.Hands[g.Turn]
	if g.Phase == "exchange" {
		if g.Turn == g.Previous[0] {
			return h[:1]
		}
		return h[len(h)-1:]
	}
	var byFace [54][]int
	var byRank [13][]int
	var wild []int
	for _, id := range h {
		f := face(id)
		if f >= 52 {
			wild = append(wild, id)
			continue
		}
		byFace[f] = append(byFace[f], id)
		byRank[f/4] = append(byRank[f/4], id)
	}
	n := len(g.Pile)
	if n == 0 {
		for _, id := range h {
			f := face(id)
			if f >= 52 {
				return []int{id}
			}
			if f+4 < 52 && len(byFace[f+4]) > 0 {
				return []int{id, byFace[f+4][0]}
			}
			return byRank[f/4]
		}
		return nil
	}
	start := g.Pile[n-1]/4 + 1
	// Prefer natural replies before filling any missing faces with jokers.
	var fallback []int
	for rank := start; rank < 13; rank++ {
		if run(g.Pile) && rank+n > 13 {
			break
		}
		for suit := 0; suit < 4; suit++ {
			choice := byRank[rank][:min(n, len(byRank[rank]))]
			if run(g.Pile) {
				choice = nil
				for j := 0; j < n; j++ {
					f := (rank+j)*4 + suit
					if f < 52 && len(byFace[f]) > 0 {
						choice = append(choice, byFace[f][0])
					}
				}
			}
			missing := n - len(choice)
			if missing <= len(wild) {
				c := append(slices.Clone(choice), wild[:missing]...)
				if g.legal(c) {
					if missing == 0 {
						return c
					}
					if fallback == nil {
						fallback = c
					}
				}
			}
			if !run(g.Pile) {
				break
			}
		}
		if g.Streak >= 3 {
			break
		}
	}
	return fallback
}
// Choose from our own hand only. Prefer going out, then shed the largest
// natural combination without spending wild cards or breaking ties high.
func (g *Game) botMove() []int {
	if g.Phase != "play" {
		return g.hint()
	}
	h := g.Hands[g.Turn]
	if (len(g.Pile) == 0 || len(h) == len(g.Pile)) && g.legal(h) {
		return h
	}
	if len(g.Pile) != 0 {
		return g.hint()
	}
	var groups [13][]int
	var suited [4][13]int
	for _, id := range h {
		f := face(id)
		if f < 52 {
			groups[f/4] = append(groups[f/4], id)
			suited[f%4][f/4] = id+1
		}
	}
	var best []int
	for _, group := range groups {
		if len(group) > len(best) {
			best = group
		}
	}
	for _, suit := range suited {
		var seq []int
		for _, id := range suit {
			if id == 0 {
				seq = nil
				continue
			}
			seq = append(seq, id-1)
			if len(seq) > len(best) || len(seq) == len(best) && face(seq[0])/4 < face(best[0])/4 {
				best = seq
			}
		}
	}
	if len(best) > 0 && g.legal(best) {
		return best
	}
	return g.hint()
}

func (g *Game) Bot() bool {
	if g.Turn < 0 || !g.Players[g.Turn].Bot {
		return false
	}
	c := g.botMove()
	kind := "play"
	if len(c) == 0 {
		kind = "pass"
	}
	return g.Apply(g.Turn, Move{Kind: kind, Cards: c, Version: g.Version})
}
