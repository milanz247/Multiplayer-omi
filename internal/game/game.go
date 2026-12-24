// Package game implements Omi without transport, persistence or clock dependencies.
package game

import (
	"crypto/rand"
	"errors"
	"math/big"
	"slices"
)

type Phase string

const (
	WaitingForPlayers Phase = "WAITING_FOR_PLAYERS"
	SelectingTeams    Phase = "SELECTING_TEAMS"
	ReadyToStart      Phase = "READY_TO_START"
	InitialDeal       Phase = "INITIAL_DEAL"
	SelectingTrump    Phase = "SELECTING_TRUMP"
	FinalDeal         Phase = "FINAL_DEAL"
	Playing           Phase = "PLAYING"
	TrickCompleted    Phase = "TRICK_COMPLETED"
	HandCompleted     Phase = "HAND_COMPLETED"
	MatchCompleted    Phase = "MATCH_COMPLETED"
	Paused            Phase = "PAUSED"
	Abandoned         Phase = "ABANDONED"
)

const RulesVersion = "omi-1"

type Settings struct {
	Target   int    `json:"target_tokens"`
	TieBonus string `json:"tie_bonus"`
}

func (s Settings) Valid() bool {
	return (s.Target == 5 || s.Target == 10) && (s.TieBonus == "accumulate" || s.TieBonus == "single")
}

type Rand func(int) (int, error)

func Secure(n int) (int, error) {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		return 0, err
	}
	return int(v.Int64()), nil
}

func Shuffle[T any](values []T, random Rand) error {
	for i := len(values) - 1; i > 0; i-- {
		j, err := random(i + 1)
		if err != nil {
			return err
		}
		values[i], values[j] = values[j], values[i]
	}
	return nil
}

type Card string

const suits = "SHDC"

var ranks = []string{"7", "8", "9", "10", "J", "Q", "K", "A"}

func ValidSuit(s string) bool {
	return len(s) == 1 && slices.Contains([]byte(suits), s[0])
}

func Deck() []Card {
	deck := make([]Card, 0, 32)
	for _, suit := range suits {
		for _, rank := range ranks {
			deck = append(deck, Card(rank+string(suit)))
		}
	}
	return deck
}

func (c Card) suit() string { return string(c[len(c)-1:]) }
func (c Card) rank() int    { return slices.Index(ranks, string(c[:len(c)-1])) }

type Play struct {
	Seat int  `json:"seat"`
	Card Card `json:"card_id"`
}

type Event struct {
	Type    string `json:"type"`
	Payload any    `json:"payload"`
}

// State is a durable internal snapshot. Only Public and Private belong on the wire.
type State struct {
	Phase              Phase
	BeforePause        Phase
	Dealer, Turn, Hand int
	Trump              string
	Hands              [4][]Card
	Undealt            []Card
	Trick              []Play
	TrickNumber        int
	Tricks             [2]int
	Scores             [2]int
	Carry              int
	Winner             *int
	Settings           Settings
}

type Public struct {
	Phase       Phase    `json:"phase"`
	Dealer      int      `json:"dealer_seat"`
	Turn        int      `json:"turn_seat"`
	Hand        int      `json:"hand_number"`
	Trump       string   `json:"trump_suit,omitempty"`
	Counts      [4]int   `json:"card_counts"`
	Trick       []Play   `json:"current_trick"`
	TrickNumber int      `json:"trick_number"`
	Tricks      [2]int   `json:"tricks_won"`
	Scores      [2]int   `json:"scores"`
	Carry       int      `json:"tie_bonus"`
	Winner      *int     `json:"winning_team,omitempty"`
	Settings    Settings `json:"settings"`
}

type Private struct {
	Hand           []Card `json:"hand"`
	Legal          []Card `json:"legal_cards"`
	CanSelectTrump bool   `json:"can_select_trump"`
}

func (s State) Public() Public {
	p := Public{Phase: s.Phase, Dealer: s.Dealer, Turn: s.Turn, Hand: s.Hand, Trump: s.Trump,
		Trick: append([]Play{}, s.Trick...), TrickNumber: s.TrickNumber, Tricks: s.Tricks,
		Scores: s.Scores, Carry: s.Carry, Winner: s.Winner, Settings: s.Settings}
	for seat, cards := range s.Hands {
		p.Counts[seat] = len(cards)
	}
	return p
}

func (s State) Private(seat int) Private {
	if s.Phase == MatchCompleted || s.Phase == Abandoned {
		return Private{Hand: []Card{}, Legal: []Card{}}
	}
	return Private{Hand: append([]Card{}, s.Hands[seat]...), Legal: append([]Card{}, s.legal(seat)...),
		CanSelectTrump: s.Phase == SelectingTrump && s.Turn == seat}
}

var (
	ErrPhase = errors.New("wrong_phase")
	ErrTurn  = errors.New("out_of_turn")
	ErrCard  = errors.New("card_not_owned")
	ErrSuit  = errors.New("must_follow_suit")
	ErrTrump = errors.New("invalid_trump")
)

func Start(settings Settings, random Rand) (State, []Event, error) {
	if !settings.Valid() {
		return State{}, nil, errors.New("invalid_settings")
	}
	dealer, err := random(4)
	if err != nil {
		return State{}, nil, err
	}
	s := State{Phase: ReadyToStart, Dealer: dealer, Settings: settings}
	events, err := s.deal(random)
	return s, append([]Event{{"game.started", nil}}, events...), err
}

func (s *State) deal(random Rand) ([]Event, error) {
	if s.Phase != ReadyToStart && s.Phase != HandCompleted {
		return nil, ErrPhase
	}
	deck := Deck()
	if err := Shuffle(deck, random); err != nil {
		return nil, err
	}
	if s.Phase == HandCompleted {
		s.Dealer = (s.Dealer + 1) % 4
	}
	s.Phase = InitialDeal
	s.Hand++
	s.Turn = (s.Dealer + 1) % 4
	s.Trump = ""
	s.Trick = nil
	s.TrickNumber = 1
	s.Tricks = [2]int{}
	s.Undealt = deck[16:]
	s.give(deck[:16], false)
	s.Phase = SelectingTrump
	return []Event{
		{"game.hand.dealt", s.dealInfo(4)},
		{"game.trump.required", map[string]int{"seat": s.Turn, "hand_number": s.Hand}},
	}, nil
}

func (s *State) give(cards []Card, appendCards bool) {
	for offset := range 4 {
		seat := (s.Dealer + 1 + offset) % 4
		if !appendCards {
			s.Hands[seat] = nil
		}
		s.Hands[seat] = append(s.Hands[seat], cards[offset*4:offset*4+4]...)
	}
}

func (s State) dealInfo(batch int) any {
	return map[string]int{"batch_size": batch, "dealer_seat": s.Dealer, "first_seat": (s.Dealer + 1) % 4, "hand_number": s.Hand}
}

func (s *State) SelectTrump(seat int, suit string) ([]Event, error) {
	if s.Phase != SelectingTrump {
		return nil, ErrPhase
	}
	if seat != s.Turn {
		return nil, ErrTurn
	}
	if !ValidSuit(suit) {
		return nil, ErrTrump
	}
	s.Trump = suit
	s.Phase = FinalDeal
	s.give(s.Undealt, true)
	s.Undealt = nil
	s.Phase = Playing
	return []Event{
		{"game.trump.selected", map[string]any{"seat": seat, "suit": suit, "hand_number": s.Hand}},
		{"game.hand.dealt", s.dealInfo(4)},
		s.turnEvent(),
	}, nil
}

func (s State) turnEvent() Event {
	return Event{"game.turn.changed", map[string]int{"seat": s.Turn, "hand_number": s.Hand, "trick_number": s.TrickNumber}}
}

func (s State) legal(seat int) []Card {
	if s.Phase != Playing || seat != s.Turn {
		return nil
	}
	if len(s.Trick) > 0 {
		var following []Card
		for _, card := range s.Hands[seat] {
			if card.suit() == s.Trick[0].Card.suit() {
				following = append(following, card)
			}
		}
		if len(following) > 0 {
			return following
		}
	}
	return s.Hands[seat]
}

func winner(trick []Play, trump string) int {
	best := trick[0]
	for _, play := range trick[1:] {
		if (play.Card.suit() == trump && best.Card.suit() != trump) ||
			(play.Card.suit() == best.Card.suit() && play.Card.rank() > best.Card.rank()) {
			best = play
		}
	}
	return best.Seat
}

// PlayCard validates before mutation. The next hand is prepared on a copy so
// even failure to obtain randomness leaves the accepted state intact.
func (s *State) PlayCard(seat int, card Card, random Rand) ([]Event, error) {
	if s.Phase != Playing {
		return nil, ErrPhase
	}
	if seat != s.Turn {
		return nil, ErrTurn
	}
	index := slices.Index(s.Hands[seat], card)
	if index < 0 {
		return nil, ErrCard
	}
	if !slices.Contains(s.legal(seat), card) {
		return nil, ErrSuit
	}
	next := *s
	next.Hands[seat] = slices.Delete(slices.Clone(s.Hands[seat]), index, index+1)
	played := Play{Seat: seat, Card: card}
	next.Trick = append(slices.Clone(s.Trick), played)
	events := []Event{{"game.card.played", map[string]any{"play": played, "hand_number": s.Hand, "trick_number": s.TrickNumber, "play_order": len(next.Trick)}}}
	if len(next.Trick) < 4 {
		next.Turn = (seat + 1) % 4
		*s = next
		return append(events, next.turnEvent()), nil
	}
	next.Phase = TrickCompleted
	next.Turn = winner(next.Trick, next.Trump)
	next.Tricks[next.Turn%2]++
	events = append(events, Event{"game.trick.completed", map[string]any{"hand_number": next.Hand, "trick_number": next.TrickNumber,
		"plays": next.Trick, "winning_seat": next.Turn, "winning_team": next.Turn % 2, "tricks_won": next.Tricks}})
	next.Trick = nil
	if next.TrickNumber < 8 {
		next.TrickNumber++
		next.Phase = Playing
		*s = next
		return append(events, next.turnEvent()), nil
	}
	next.Phase = HandCompleted
	team, tokens := next.score()
	events = append(events,
		Event{"game.hand.completed", map[string]any{"hand_number": next.Hand, "tricks_won": next.Tricks, "dealer_seat": next.Dealer,
			"trump_suit": next.Trump, "trump_team": ((next.Dealer + 1) % 4) % 2, "winning_team": team, "tokens_earned": tokens}},
		Event{"game.score.updated", map[string]any{"scores": next.Scores, "tie_bonus": next.Carry}})
	if team != nil && next.Scores[*team] >= next.Settings.Target {
		next.Winner = team
		next.Phase = MatchCompleted
		events = append(events, Event{"game.completed", map[string]any{"winning_team": team, "scores": next.Scores}})
	} else {
		dealt, err := next.deal(random)
		if err != nil {
			return nil, err
		}
		events = append(events, dealt...)
	}
	*s = next
	return events, nil
}

func (s *State) score() (*int, int) {
	if s.Tricks[0] == 4 {
		if s.Settings.TieBonus == "accumulate" || s.Carry == 0 {
			s.Carry++
		}
		return nil, 0
	}
	team := 0
	if s.Tricks[1] > 4 {
		team = 1
	}
	tokens := 1
	switch {
	case s.Tricks[team] == 8:
		tokens = 3
	case team != (s.Dealer+1)%2:
		tokens = 2
	}
	tokens += s.Carry
	s.Carry = 0
	s.Scores[team] += tokens
	return &team, tokens
}

func (s *State) Pause() error {
	if s.Phase != Playing && s.Phase != SelectingTrump {
		return ErrPhase
	}
	s.BeforePause, s.Phase = s.Phase, Paused
	return nil
}

func (s *State) Resume() error {
	if s.Phase != Paused || (s.BeforePause != Playing && s.BeforePause != SelectingTrump) {
		return ErrPhase
	}
	s.Phase, s.BeforePause = s.BeforePause, ""
	return nil
}

func (s *State) Abandon() error {
	if s.Phase != Playing && s.Phase != SelectingTrump && s.Phase != Paused {
		return ErrPhase
	}
	s.Phase, s.BeforePause = Abandoned, ""
	return nil
}
