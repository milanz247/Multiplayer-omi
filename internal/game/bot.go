package game

import (
	"errors"
	"slices"
)

// BotChoice is computed using the SAME public and private projections available
// to a human. It cannot inspect opponents' hands or the undealt deck.
type BotChoice struct {
	Suit string
	Card Card
}

func ChooseBotAction(public Public, private Private, seat int) (BotChoice, error) {
	if public.Turn != seat {
		return BotChoice{}, ErrTurn
	}
	if public.Phase == SelectingTrump && private.CanSelectTrump {
		best, score := "", -1
		for _, suit := range suits {
			value := 0
			for _, card := range private.Hand {
				if card.suit() == string(suit) {
					value += 12 + card.rank()
				}
			}
			if value > score {
				score, best = value, string(suit)
			}
		}
		return BotChoice{Suit: best}, nil
	}
	if public.Phase != Playing || len(private.Legal) == 0 {
		return BotChoice{}, errors.New("bot has no legal action")
	}
	cards := slices.Clone(private.Legal)
	cost := func(c Card) int {
		n := c.rank()
		if c.suit() == public.Trump {
			n += 9
		}
		return n
	}
	slices.SortFunc(cards, func(a, b Card) int { return cost(a) - cost(b) })
	if len(public.Trick) == 0 {
		// Lead a strong non-trump card when possible; otherwise use a high trump.
		for i := len(cards) - 1; i >= 0; i-- {
			if cards[i].suit() != public.Trump {
				return BotChoice{Card: cards[i]}, nil
			}
		}
		return BotChoice{Card: cards[len(cards)-1]}, nil
	}
	if winner(public.Trick, public.Trump)%2 == seat%2 {
		return BotChoice{Card: cards[0]}, nil
	}
	for _, card := range cards {
		if winner(append(slices.Clone(public.Trick), Play{Seat: seat, Card: card}), public.Trump) == seat {
			return BotChoice{Card: card}, nil
		}
	}
	return BotChoice{Card: cards[0]}, nil
}
