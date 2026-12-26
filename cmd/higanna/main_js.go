//go:build js && wasm

package main

import (
	"encoding/json"
	"omi/internal/higanna"
	"omi/internal/extra"
	"syscall/js"
)

func main() {
	var solo *extra.Solo
	js.Global().Set("soloMove", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var m extra.Move
		if len(args)!=1 || json.Unmarshal([]byte(args[0].String()), &m)!=nil{return ""}
		if m.Action=="solo" {
			solo=extra.NewSolo(m.Kind,m.Size)
			if solo==nil{return ""}
		} else if solo==nil || !solo.Step(m){return ""}
		out,_:=json.Marshal(solo.Snapshot(0))
		return string(out)
	}))
	var g *higanna.Game
	js.Global().Set("higannaMove", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var m struct {
			higanna.Move
			Size, Packs int
			Name        string
			State       *higanna.Game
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
			g = higanna.NewTable(m.Name, m.Size, m.Size-1, m.Packs)
			m.Kind = "start"
		}
		if g == nil {
			return ""
		}
		if m.Kind == "options" {
			data, _ := json.Marshal(map[string]any{"Options": g.Options(0, m.Cards)})
			return string(data)
		}
		if m.Kind == "poll" {
			g.Bot()
		} else if m.Kind != "restore" && !g.Apply(0, m.Move) {
			return ""
		}
		out, _ := json.Marshal(struct {
			higanna.Snapshot
			State *higanna.Game
		}{g.Snapshot(0), g})
		return string(out)
	}))
	select {}
}

func validSave(g *higanna.Game) bool {
	if g == nil || g.Code != "" || g.Packs < 1 || g.Packs > 4 || g.Round < 1 {
		return false
	}
	n := len(g.Players)
	if n < 3 || n > 10 || len(g.Hands) != n || g.Turn < 0 || g.Turn >= n || len(g.Hands[g.Turn]) == 0 ||
		g.Last < -1 || g.Last >= n || len(g.Pile) != len(g.Played) || (len(g.Pile) > 0) != (g.Last >= 0) {
		return false
	}
	if g.Phase != "play" && g.Phase != "exchange" || g.Phase == "exchange" && len(g.Previous) != n {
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
			if id < 0 || id >= 54*g.Packs || used[id] {
				return false
			}
			used[id] = true
		}
	}
	for _, id := range g.Pile {
		if id < 0 || id >= 52 {
			return false
		}
	}
	return active >= 2 && active+len(g.Order) == n
}
