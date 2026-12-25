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
type Player struct {
	Name  string
	Bot   bool
	Count int
}
type View struct {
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
	if n < 3 || n > 5 || bots < 0 || bots >= n {
		return nil
	}
	g := &Game{View: View{Phase: "waiting", Players: make([]Player, n), Last: -1}}
	g.Players[0].Name = name
	for i := n - bots; i < n; i++ {
		g.Players[i] = Player{Name: []string{"", "Amal", "Nila", "Kavi", "Devi"}[i], Bot: true}
	}
	return g
}
func (g *Game) deal() {
	n := len(g.Players)
	deck := make([]int, 54)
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
		slices.Sort(h)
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
	for i, x := range c {
		if x < 0 || x >= 54 || !slices.Contains(g.Hands[g.Turn], x) || i > 0 && x <= c[i-1] {
			return nil
		}
	}
	k, _ := slices.BinarySearch(c, 52)
	real := c[:k]
	start := 0
	if len(g.Pile) > 0 {
		start = g.Pile[len(g.Pile)-1]/4 + 1
	}
	var opts [][]int
	if !run(g.Pile) && n <= 4 && (k == 0 || real[0]/4 == real[k-1]/4) {
		// Preserve the existing default (highest rank for all-joker sets).
		for rank := 12; rank >= start; rank-- {
			if k > 0 && rank != real[0]/4 || g.Streak >= 3 && rank != start {
				continue
			}
			out := slices.Clone(c)
			j := k
			for x := rank * 4; j < n; x++ {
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
		if len(g.Pile) > 0 {
			break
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
		if card/4 != h[len(h)-1]/4 {
			return false
		}
		g.Hands[g.Turn] = slices.Delete(h, idx, idx+1)
		g.Turn = king
		g.Hands[king] = append(g.Hands[king], card)
		slices.Sort(g.Hands[king])
	} else {
		last := g.Previous[len(g.Previous)-1]
		g.Hands[last] = append(g.Hands[last], card)
		slices.Sort(g.Hands[last])
		g.Hands[king] = slices.Delete(h, idx, idx+1)
		g.Phase = "play"
		g.Turn = g.Previous[1]
	}
	for i, h := range g.Hands {
		g.Players[i].Count = len(h)
	}
	return true
}
func (g *Game) Apply(i int, m Move) bool {
	if m.Version != g.Version {
		return false
	}
	switch m.Kind {
	case "start":
		if i != 0 || (g.Phase != "waiting" && g.Phase != "done") {
			return false
		}
		for _, p := range g.Players {
			if p.Name == "" {
				return false
			}
		}
		g.deal()
	case "pass":
		if g.Phase != "play" || i != g.Turn || len(g.Pile) == 0 {
			return false
		}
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
	for i, x := range h {
		if run(g.Pile) || len(g.Pile) == 0 {
			c := []int{x}
			for y := x + 4; y < 52 && slices.Contains(h, y); y += 4 {
				c = append(c, y)
				if len(c) >= minRun && g.legal(c) {
					return c
				}
			}
		}
		n := max(1, len(g.Pile))
		if len(g.Pile) == 0 {
			for i+n < len(h) && h[i+n]/4 == x/4 {
				n++
			}
		}
		if i+n <= len(h) && g.legal(h[i:i+n]) {
			return h[i : i+n]
		}
	}
	// Try filling missing cards only after natural plays.
	split, _ := slices.BinarySearch(h, 52)
	wild := h[split:]
	if len(wild) > 0 && len(g.Pile) > 0 {
		n := len(g.Pile)
		for rank := g.Pile[n-1]/4 + 1; rank <= 12; rank++ {
			for suit := 0; suit < 4; suit++ {
				var choice []int
				for i := 0; i < 4; i++ {
					x := rank*4 + i
					if slices.Contains(h, x) && len(choice) < n {
						choice = append(choice, x)
					}
				}
				if run(g.Pile) {
					choice = nil
					for i := 0; i < n; i++ {
						x := (rank+i)*4 + suit
						if x < 52 && slices.Contains(h, x) {
							choice = append(choice, x)
						}
					}
				}
				if missing := n - len(choice); missing <= len(wild) {
					choice = append(choice, wild[:missing]...)
					if g.legal(choice) {
						return choice
					}
				}
				if !run(g.Pile) {
					break
				}
			}
			if run(g.Pile) || g.Streak >= 3 {
				break
			}
		}
	}
	return nil
}
func (g *Game) Bot() bool {
	if g.Turn < 0 || !g.Players[g.Turn].Bot {
		return false
	}
	c := g.hint()
	kind := "play"
	if len(c) == 0 {
		kind = "pass"
	}
	return g.Apply(g.Turn, Move{Kind: kind, Cards: c, Version: g.Version})
}
