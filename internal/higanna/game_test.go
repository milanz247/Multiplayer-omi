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
			if len(deck) != 54 {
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

func TestWildJokers(t *testing.T) {
	g := New("me", 3, 2)
	g.deal()
	g.Hands = [][]int{{0, 2, 4, 12, 16, 20, 52, 53}, {5, 6, 7}, {8, 9}}
	if !g.Apply(0, Move{Kind: "play", Cards: []int{53, 2, 0}, Version: g.Version}) || !slices.Equal(g.Pile, []int{0, 2, 1}) || !slices.Equal(g.Played, []int{0, 2, 53}) || slices.Contains(g.Hands[0], 53) {
		t.Fatal("wild triple", g.Pile)
	}
	if !g.legal([]int{5, 6, 7}) {
		t.Fatal("higher triple")
	}
	g.Turn = 0
	g.Hands[0] = []int{0, 8, 12, 20, 52, 53}
	g.clear()
	if !slices.Equal(g.resolve([]int{0, 8, 52}), []int{0, 4, 8}) || g.legal([]int{0, 52, 52}) || g.legal([]int{0, 8, 20, 52}) {
		t.Fatal("wild run")
	}
	g.Pile = []int{1, 5, 9}
	if !slices.Equal(g.hint(), []int{12, 20, 52}) {
		t.Fatal("wild hint", g.hint())
	}
	g.Pile = []int{4, 5, 6, 7}
	if g.legal([]int{8, 52, 53, 54}) {
		t.Fatal("invalid")
	}
	g.Pile = []int{4, 5, 6}
	if !g.legal([]int{8, 52, 53}) {
		t.Fatal("double wild")
	}
	g.Pile = []int{12}
	g.Streak = 3
	if g.resolve([]int{52})[0]/4 != 4 {
		t.Fatal("wild lock")
	}
}
