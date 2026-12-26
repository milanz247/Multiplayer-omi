//go:build js && wasm

package main

import (
	"encoding/json"
	"omi/internal/president"
	"syscall/js"
)

func main() {
	var g *president.Game
	js.Global().Set("presidentMove", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var m struct {
			president.Move
			Size, Packs int
			Name        string
			State       *president.Game
		}
		if json.Unmarshal([]byte(args[0].String()), &m) != nil {
			return ""
		}
		if m.Kind == "restore" {
			if !validSave(m.State) {
				return ""
			}
			g = m.State
		}
		if m.Kind == "create" {
			g = president.NewTable(m.Name, m.Size, m.Size-1, m.Packs)
			if g == nil || !g.Configure(m.Rules) { return "" }
			m.Kind = "start"
		}
		if g == nil {
			return ""
		}
		if m.Kind == "poll" {
			g.Bot()
		} else if m.Kind != "restore" && !g.Apply(0, m.Move) {
			return ""
		}
		out, _ := json.Marshal(struct {
			president.Snapshot
			State *president.Game
		}{g.Snapshot(0), g})
		return string(out)
	}))
	select {}
}

func validSave(g *president.Game) bool {
	if g == nil || g.Code != "" || g.Packs < 1 || g.Packs > 2 || g.Edition != 1 || g.Round < 1 {
		return false
	}
	n := len(g.Players)
	if n < 3 || n > 10 || len(g.Hands) != n || g.Phase != "done" && (g.Turn < 0 || g.Turn >= n || len(g.Hands[g.Turn]) == 0) ||
		g.Last < -1 || g.Last >= n || len(g.Pile) != len(g.Played) || (len(g.Pile) > 0) != (g.Last >= 0) {
		return false
	}
	if g.Phase != "done" && g.Phase != "play" && g.Phase != "exchange" || g.Phase == "exchange" && len(g.Previous) != n {
		return false
	}
	for _, seats := range [][]int{g.Order, g.Previous} {
		seen := make(map[int]bool)
		for _, seat := range seats {
			if seat < 0 || seat >= n || seen[seat] {
				return false
			}
			seen[seat] = true
		}
	}
	used := make(map[int]bool)
	active := 0
	for i, hand := range g.Hands {
		if g.Players[i].Bot != (i != 0) {
			return false
		}
		if len(hand) > 0 {
			active++
		}
		for _, id := range hand {
			if id < 0 || id >= 52*g.Packs || used[id] {
				return false
			}
			used[id] = true
		}
	}
	for _, id := range g.Pile {
		if id < 0 || id >= 52*g.Packs {
			return false
		}
	}
	if g.Phase == "done" {
		return !g.Complete && g.Turn == -1 && len(g.Order) == n && active == 1
	}
	if g.Phase == "exchange" && (g.Tax < 1 || g.Tax > 2 || len(g.Hands[g.Turn]) < g.Tax || g.Recipient < 0 || g.Recipient >= n) { return false }
	if g.Penalty >= 0 {
		if g.Penalty >= n || len(g.Hands[g.Penalty]) != 0 { return false }
		active++
	}
	return active+len(g.Order) == n && len(g.Order) < n-1
}
