package higanna

import (
	"slices"
	"testing"
)

func TestRounds(t *testing.T) {
	for n := 3; n <= 5; n++ {
		g := New("me", n, n-1)
		for round := 1; round <= 20; round++ {
			if !g.Apply(0, Move{Kind: "start", Version: g.Version}) {
				t.Fatal("start")
			}
			if round > 1 {
				low := g.Hands[g.Turn][0]
				if low/4 != g.hint()[0]/4 && g.exchange(low) {
					t.Fatal("low tribute")
				}
				for range 2 {
					if !g.exchange(g.hint()[0]) {
						t.Fatal("tribute")
					}
				}
				if g.Turn != g.Previous[1] {
					t.Fatal("starter")
				}
			}
			var deck []int
			for _, h := range g.Hands {
				deck = append(deck, h...)
			}
			slices.Sort(deck)
			if len(deck) != 52 {
				t.Fatal(deck)
			}
			for i, c := range deck {
				if i != c {
					t.Fatal(deck)
				}
			}
			for k := 0; g.Phase != "done"; k++ {
				if k > 300 {
					t.Fatal("loop")
				}
				g.Players[0].Bot = true
				if !g.Bot() {
					t.Fatal("bot")
				}
				g.Players[0].Bot = false
			}
			if len(g.Order) != n {
				t.Fatal(g.Order)
			}
		}
	}
}
func TestRules(t *testing.T) {
	g := New("me", 3, 2)
	g.deal()
	g.Hands = [][]int{{0, 1, 2, 3, 12, 16, 20, 24, 25, 28, 32}, {4, 9}, {8, 13}}
	g.Pile = []int{1, 5, 9}
	if !g.legal([]int{12, 16, 20}) || g.legal([]int{16, 20, 24}) || g.legal([]int{12, 16, 20, 24}) || g.legal([]int{12, 16, 25}) {
		t.Fatal("run")
	}
	g.clear()
	for _, c := range []int{0, 4, 8} {
		if !g.Apply(g.Turn, Move{"play", []int{c}, g.Version}) {
			t.Fatal(c)
		}
	}
	if g.legal([]int{16}) || !g.legal([]int{12}) {
		t.Fatal("lock")
	}
	for range 2 {
		if !g.Apply(g.Turn, Move{Kind: "pass", Version: g.Version}) {
			t.Fatal("pass")
		}
	}
	if g.Turn != 2 || g.Streak != 0 || g.Pile != nil {
		t.Fatal("reset")
	}
}

func TestPassReentryAndSpectator(t *testing.T) {
	g := New("me", 3, 2)
	g.deal()
	g.Hands = [][]int{{0, 12}, {4, 20}, {8, 16}}
	for _, m := range []Move{{"play", []int{0}, 0}, {"pass", nil, 1}, {"play", []int{8}, 2}, {"play", []int{12}, 3}} {
		if !g.Apply(g.Turn, m) {
			t.Fatal(m)
		}
	}
	if g.Turn != 1 || len(g.Order) != 1 || g.Order[0] != 0 || g.Apply(0, Move{"pass", nil, 4}) {
		t.Fatal("spectator")
	}
	if !g.Apply(1, Move{"play", []int{20}, 4}) {
		t.Fatal("reentry")
	}
	if !g.Apply(2, Move{"pass", nil, 5}) || g.Turn != 1 || len(g.Pile) != 0 {
		t.Fatal("new lead")
	}
	if !g.Apply(1, Move{"play", []int{4}, 6}) || !slices.Equal(g.Order, []int{0, 1, 2}) {
		t.Fatal(g.Order)
	}
}
