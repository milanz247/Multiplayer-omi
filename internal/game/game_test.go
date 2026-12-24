package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"testing"
)

func deterministic(seed uint64) Rand {
	r := rand.New(rand.NewPCG(seed, 23))
	return func(n int) (int, error) { return r.IntN(n), nil }
}

func TestDealAndOwnership(t *testing.T) {
	deck := Deck()
	distinct := map[Card]bool{}
	for _, c := range deck {
		distinct[c] = true
	}
	if len(deck) != 32 || len(distinct) != 32 {
		t.Fatal("invalid deck")
	}
	s, _, err := Start(Settings{5, "accumulate"}, deterministic(5))
	if err != nil {
		t.Fatal(err)
	}
	turn := (s.Dealer + 1) % 4
	if s.Turn != turn || s.Phase != SelectingTrump || s.Public().Counts != [4]int{4, 4, 4, 4} {
		t.Fatal(s.Public())
	}
	if _, err = s.SelectTrump((turn+1)%4, "S"); err != ErrTurn {
		t.Fatal(err)
	}
	if _, err = s.SelectTrump(turn, "X"); err != ErrTrump {
		t.Fatal(err)
	}
	if _, err = s.PlayCard(turn, s.Hands[turn][0], Secure); err != ErrPhase {
		t.Fatal(err)
	}
	if _, err = s.SelectTrump(turn, "S"); err != nil {
		t.Fatal(err)
	}
	if s.Public().Counts != [4]int{8, 8, 8, 8} || len(s.Undealt) != 0 {
		t.Fatal(s.Public())
	}
	if _, err = s.PlayCard(turn, s.Hands[(turn+1)%4][0], Secure); err != ErrCard {
		t.Fatal(err)
	}
	card := s.Hands[turn][0]
	if _, err = s.PlayCard(turn, card, Secure); err != nil {
		t.Fatal(err)
	}
	if s.Turn != (turn+1)%4 {
		t.Fatal(s.Turn)
	}
	if _, err = s.PlayCard(s.Turn, card, Secure); err != ErrCard {
		t.Fatal(err)
	}
}

func TestFollowSuitAndTricks(t *testing.T) {
	s := State{Phase: Playing, Turn: 1, Trump: "S", Trick: []Play{{0, "KH"}}, Hands: [4][]Card{nil, {"7H", "AS"}, {"AH"}, {"8S"}}, TrickNumber: 1}
	before, _ := json.Marshal(s)
	if _, err := s.PlayCard(1, "AS", Secure); err != ErrSuit {
		t.Fatal(err)
	}
	after, _ := json.Marshal(s)
	if string(before) != string(after) {
		t.Fatal("invalid action mutated state")
	}
	if _, err := s.PlayCard(2, "AH", Secure); err != ErrTurn {
		t.Fatal(err)
	}
	for _, p := range []Play{{1, "7H"}, {2, "AH"}, {3, "8S"}} {
		if _, err := s.PlayCard(p.Seat, p.Card, Secure); err != nil {
			t.Fatal(err)
		}
	}
	if s.Turn != 3 || s.TrickNumber != 2 || s.Tricks != [2]int{0, 1} {
		t.Fatal(s.Public())
	}
	if seat := winner([]Play{{0, "KH"}, {1, "AC"}, {2, "AH"}, {3, "QD"}}, "S"); seat != 2 {
		t.Fatal(seat)
	}
	if seat := winner([]Play{{0, "KH"}, {1, "7S"}, {2, "AH"}, {3, "AS"}}, "S"); seat != 3 {
		t.Fatal(seat)
	}
}

func TestScoring(t *testing.T) {
	for _, tc := range []struct {
		tricks       [2]int
		points, team int
	}{
		{[2]int{5, 3}, 2, 0}, {[2]int{1, 7}, 1, 1}, {[2]int{8, 0}, 3, 0}, {[2]int{0, 8}, 3, 1},
	} {
		s := State{Tricks: tc.tricks, Dealer: 0}
		winner, n := s.score()
		if winner == nil || *winner != tc.team || n != tc.points || s.Scores[tc.team] != n {
			t.Fatal(tc, s.Scores)
		}
	}
	for mode, bonus := range map[string]int{"single": 1, "accumulate": 2} {
		t.Run(mode, func(t *testing.T) {
			s := State{Tricks: [2]int{4, 4}, Settings: Settings{10, mode}}
			for range 2 {
				if w, n := s.score(); w != nil || n != 0 {
					t.Fatal("tie paid immediately")
				}
			}
			if s.Carry != bonus {
				t.Fatal(s.Carry)
			}
			s.Tricks = [2]int{0, 8}
			if _, n := s.score(); n != 3+bonus || s.Carry != 0 {
				t.Fatal(n, s.Carry)
			}
		})
	}
}

func TestDeterministicCompleteMatches(t *testing.T) {
	for _, target := range []int{5, 10} {
		t.Run(fmt.Sprint(target), func(t *testing.T) {
			results := make([]State, 2)
			for trial := range results {
				random := deterministic(42)
				s, _, err := Start(Settings{target, "accumulate"}, random)
				if err != nil {
					t.Fatal(err)
				}
				for step := 0; s.Phase != MatchCompleted; step++ {
					if step > 2500 {
						t.Fatal("match did not finish")
					}
					if s.Phase == SelectingTrump {
						if _, err = s.SelectTrump(s.Turn, "H"); err != nil {
							t.Fatal(err)
						}
						continue
					}
					hand, dealer := s.Hand, s.Dealer
					if _, err = s.PlayCard(s.Turn, s.legal(s.Turn)[0], random); err != nil {
						t.Fatal(err)
					}
					if s.Hand != hand && s.Dealer != (dealer+1)%4 {
						t.Fatal("dealer failed to rotate")
					}
				}
				if s.Winner == nil || s.Scores[*s.Winner] < target {
					t.Fatal(s.Public())
				}
				if _, err = s.PlayCard(s.Turn, "AS", random); err != ErrPhase {
					t.Fatal(err)
				}
				results[trial] = s
			}
			if !reflect.DeepEqual(results[0], results[1]) {
				t.Fatal("same randomness produced different result")
			}
		})
	}
}

func TestTransitionsAndRandomFailure(t *testing.T) {
	s := State{Phase: Playing, BeforePause: "", Turn: 3, Trump: "S", TrickNumber: 8, Tricks: [2]int{4, 3},
		Trick: []Play{{0, "7H"}, {1, "KH"}, {2, "AH"}}, Hands: [4][]Card{nil, nil, nil, {"8H"}}, Settings: Settings{10, "accumulate"}}
	if err := s.Resume(); err != ErrPhase {
		t.Fatal(err)
	}
	if err := s.Pause(); err != nil {
		t.Fatal(err)
	}
	if err := s.Pause(); err != ErrPhase {
		t.Fatal(err)
	}
	if err := s.Resume(); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(s)
	unavailable := errors.New("random unavailable")
	if _, err := s.PlayCard(3, "8H", func(n int) (int, error) { return 0, unavailable }); err != unavailable {
		t.Fatal(err)
	}
	after, _ := json.Marshal(s)
	if string(before) != string(after) {
		t.Fatal("failed deal changed state")
	}
	if err := s.Abandon(); err != nil {
		t.Fatal(err)
	}
	if err := s.Resume(); err != ErrPhase {
		t.Fatal(err)
	}
	if len(s.Private(3).Hand) != 0 {
		t.Fatal("abandoned hand leaked")
	}
}
