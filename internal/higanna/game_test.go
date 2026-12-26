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
	if !g.legal([]int{12, 16, 20}) || !g.legal([]int{16, 20, 24}) || g.legal([]int{12, 16, 20, 24}) || g.legal([]int{12, 16, 25}) {
		t.Fatal("run")
	}
	g.clear()
	for _, c := range []int{0, 4, 8} {
		if !g.Apply(g.Turn, Move{Kind: "play", Cards: []int{c}, Version: g.Version}) {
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
	for _, m := range []Move{{Kind: "play", Cards: []int{0}, Version: 0}, {Kind: "pass", Cards: nil, Version: 1}, {Kind: "play", Cards: []int{8}, Version: 2}, {Kind: "play", Cards: []int{12}, Version: 3}} {
		if !g.Apply(g.Turn, m) {
			t.Fatal(m)
		}
	}
	if g.Turn != 1 || len(g.Order) != 1 || g.Order[0] != 0 || g.Apply(0, Move{Kind: "pass", Cards: nil, Version: 4}) {
		t.Fatal("spectator")
	}
	if !g.Apply(1, Move{Kind: "play", Cards: []int{20}, Version: 4}) {
		t.Fatal("reentry")
	}
	if !g.Apply(2, Move{Kind: "pass", Cards: nil, Version: 5}) || g.Turn != 1 || len(g.Pile) != 0 {
		t.Fatal("new lead")
	}
	if !g.Apply(1, Move{Kind: "play", Cards: []int{4}, Version: 6}) || !slices.Equal(g.Order, []int{0, 1, 2}) {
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

func TestSuitedRuns(t *testing.T) {
	for _, n := range []int{2, 3, 4, 5, 6} {
		g := New("me", 3, 2)
		g.deal()
		g.Hands = [][]int{{51}, {50}, {49}}
		var lead, reply []int
		for i := range n {
			lead = append(lead, 4*i+2)       // hearts starting at 3
			reply = append(reply, 4*(n+i)+3) // next block in spades
		}
		g.Hands[0] = append(slices.Clone(lead), 51)
		g.Hands[1] = append(slices.Clone(reply), 50)
		slices.Reverse(lead)
		if !g.Apply(0, Move{Kind: "play", Cards: lead, Version: g.Version}) || !run(g.Pile) {
			t.Errorf("cannot lead %d suited cards", n)
			continue
		}
		if g.legal(reply[:n-1]) || !slices.Equal(g.hint(), reply) ||
			!g.Apply(1, Move{Kind: "play", Cards: reply, Version: g.Version}) {
			t.Errorf("incorrect continuation for %d cards", n)
		}
	}
}

func TestShortRunsAndPairs(t *testing.T) {
	g := New("me", 3, 2)
	g.deal()
	g.Hands[0] = []int{0, 1, 4, 5, 8, 9, 12, 16, 52}
	if g.legal([]int{0, 5}) || g.legal([]int{0, 8}) || !g.legal([]int{0, 1}) {
		t.Fatal("mixed suits, gaps or pair")
	}
	g.Pile = []int{0, 4}
	if g.legal([]int{8, 9}) || !g.legal([]int{12, 16}) || !g.legal([]int{8, 52}) {
		t.Fatal("higher suited runs may skip ranks, including with a joker")
	}
	g.Pile = []int{0, 1}
	if g.legal([]int{8, 12}) || !g.legal([]int{8, 9}) || !g.legal([]int{8, 52}) {
		t.Fatal("pair must stay a pair")
	}
}

func TestJokerChoice(t *testing.T) {
	g := New("me", 3, 2)
	g.deal()
	g.Hands = [][]int{{6, 52, 53}, {8}, {12}}
	// 4H + joker can represent a pair, 3H 4H or 4H 5H.
	choices := g.Options(0, []int{52, 6})
	for _, want := range [][]int{{6, 4}, {2, 6}, {6, 10}} {
		if !slices.ContainsFunc(choices, func(c []int) bool { return slices.Equal(c, want) }) {
			t.Fatalf("option missing: %v in %v", want, choices)
		}
	}
	if len(g.Options(1, []int{8})) != 0 {
		t.Fatal("out of turn options")
	}
	if g.Apply(0, Move{Kind: "play", Cards: []int{6, 52}, As: []int{6, 11}, Version: g.Version}) {
		t.Fatal("invalid choice")
	}
	if !g.Apply(0, Move{Kind: "play", Cards: []int{6, 52}, As: []int{6, 10}, Version: g.Version}) {
		t.Fatal("valid choice rejected")
	}
	if !slices.Equal(g.Pile, []int{6, 10}) || !slices.Equal(g.Hands[0], []int{53}) {
		t.Fatal("incorrect resolved or physical cards")
	}
}

func TestPackRounds(t *testing.T) {
	for n := 3; n <= 10; n++ {
		for packs := 1; packs <= 4; packs++ {
			g := NewTable("me", n, n-1, packs)
			g.Players[0].Bot = true
			for round := 0; round < 2; round++ {
				if !g.Apply(0, Move{Kind: "start", Version: g.Version}) {
					t.Fatal("start")
				}
				seen := map[int]bool{}
				for i, h := range g.Hands {
					if len(h) != (54*packs+n-1-i)/n {
						t.Fatal("uneven deal")
					}
					for _, id := range h {
						if seen[id] || id < 0 || id >= 54*packs {
							t.Fatal(id)
						}
						seen[id] = true
					}
				}
				for k := 0; g.Phase != "done"; k++ {
					if k > 3000 || !g.Bot() {
						t.Fatalf("stalled players=%d packs=%d", n, packs)
					}
				}
				if len(g.Order) != n {
					t.Fatal(g.Order)
				}
			}
		}
	}
}
func TestMultiPackOptions(t *testing.T) {
	g := NewTable("me", 3, 2, 2)
	g.deal()
	g.Hands[0] = []int{0, 54, 1, 2, 3, 58, 8, 106}
	if g.legal([]int{0, 0}) || g.legal([]int{0, 54, 58}) || !g.legal([]int{0, 58}) || !g.legal([]int{54, 8, 106}) {
		t.Fatal("physical copies or sequence")
	}
	if !g.Apply(0, Move{Kind: "play", Cards: []int{0, 54, 1, 2, 3, 106}}) || len(g.Pile) != 6 || !slices.Equal(g.Hands[0], []int{58, 8}) {
		t.Fatal("large set")
	}
}
func TestReadyGate(t *testing.T) {
	g := NewTable("me", 3, 1, 2)
	g.Code = "123456"
	g.Players[1].Name = "friend"
	apply := func(i int, k string) bool { return g.Apply(i, Move{Kind: k, Version: g.Version}) }
	if apply(0, "start") || !apply(0, "ready") || !apply(1, "ready") || !apply(1, "unready") || apply(0, "start") || !apply(1, "ready") || apply(1, "start") || !apply(0, "start") || apply(1, "ready") {
		t.Fatal("ready gate")
	}
	if NewTable("me", 11, 0, 1) != nil || NewTable("me", 3, 0, 5) != nil {
		t.Fatal("limits")
	}
}

func TestHigherSuitedReplies(t *testing.T) {
	for _, tc := range []struct {
		name             string
		pile, hand, want []int
	}{
		{"seven eight to ten jack clubs", []int{16, 20}, []int{28, 32, 49}, []int{28, 32}},
		{"three through five hearts to queen through ace spades", []int{2, 6, 10}, []int{39, 43, 47, 49}, []int{39, 43, 47}},
		{"ten and queen spades with second pack joker", []int{2, 6, 10}, []int{31, 39, 49, 106}, []int{31, 35, 39}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			g := NewTable("me", 3, 2, 2)
			g.deal()
			g.Pile = tc.pile
			g.Hands[0] = tc.hand
			cards := g.hint()
			if !g.Apply(0, Move{Kind: "play", Cards: cards, As: tc.want, Version: g.Version}) {
				t.Fatalf("bad hint or reply %v", cards)
			}
		})
	}
	g := New("me", 3, 2)
	g.deal()
	g.Pile = []int{16, 20}
	g.Hands[0] = []int{17, 21, 25, 28, 33, 36}
	for _, cards := range [][]int{{17, 21}, {21, 25}, {28, 33}, {28, 36}, {17, 21, 25}} {
		if g.legal(cards) {
			t.Fatalf("invalid run accepted %v", cards)
		}
	}
}

func TestStrategicLeadAndRoundStats(t *testing.T) {
	g := New("host", 3, 2)
	g.Phase, g.Turn = "play", 1
	g.Hands = [][]int{{1}, {0, 9, 13, 17, 21, 52}, {3}}
	if !g.Bot() || !slices.Equal(g.Played, []int{9,13,17,21}) {
		t.Fatal("expected longest natural run", g.Played)
	}
	if g.Apply(2, Move{Kind:"pass"}) || g.Players[2].Stats.Passed != 0 {
		t.Fatal("stale pass affected counters")
	}
	if !g.Apply(2, Move{Kind:"pass",Version:g.Version}) || g.Players[2].Stats.Passed != 1 {
		t.Fatal("pass not recorded")
	}
	if got := g.Players[1].Stats; got != (RoundStats{Moves:1,Cards:4,Runs:1,Largest:4}) {
		t.Fatal(got)
	}
	g.deal()
	for _, p := range g.Players {
		if p.Stats != (RoundStats{}) { t.Fatal("stats leaked across deals") }
	}
}

func TestBotFinishesWithWildMultiPackSet(t *testing.T) {
	g := NewTable("host",3,2,2)
	g.Phase, g.Turn = "play", 1
	g.Hands = [][]int{{1}, {0,54,52}, {3}}
	if !g.Bot() || len(g.Hands[1]) != 0 || g.Players[1].Stats.Sets != 1 || g.Players[1].Stats.Jokers != 1 {
		t.Fatal("missed wild finish",g.Players[1])
	}
}
