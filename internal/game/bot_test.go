package game

import (
	"slices"
	"testing"
)

func TestBotUsesLegalPrivateProjection(t *testing.T) {
	s, _, err := Start(Settings{Target: 5, TieBonus: "accumulate"}, Secure)
	if err != nil {
		t.Fatal(err)
	}
	for n := 0; n < 2000; n++ {
		if s.Phase == MatchCompleted {
			return
		}
		seat := s.Turn
		private := s.Private(seat)
		choice, err := ChooseBotAction(s.Public(), private, seat)
		if err != nil {
			t.Fatal(err)
		}
		switch s.Phase {
		case SelectingTrump:
			if !ValidSuit(choice.Suit) {
				t.Fatal("invalid bot trump")
			}
			_, err = s.SelectTrump(seat, choice.Suit)
		case Playing:
			if !slices.Contains(private.Legal, choice.Card) {
				t.Fatal("bot chose an illegal card")
			}
			_, err = s.PlayCard(seat, choice.Card, Secure)
		default:
			t.Fatalf("unexpected phase %s", s.Phase)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Fatal("bot match did not finish")
}

func TestBotDoesNotOvertakePartnerUnnecessarily(t *testing.T) {
	public := Public{Phase: Playing, Turn: 2, Trump: "H", Trick: []Play{{Seat: 0, Card: "AS"}, {Seat: 1, Card: "KS"}}}
	private := Private{Hand: []Card{"7C", "AH", "7H"}, Legal: []Card{"7C", "AH", "7H"}}
	choice, err := ChooseBotAction(public, private, 2)
	if err != nil || choice.Card != "7C" {
		t.Fatalf("expected cheapest discard while team leads, got %v, %v", choice, err)
	}
	if _, err := ChooseBotAction(public, private, 1); err == nil {
		t.Fatal("out-of-turn bot accepted")
	}
}
