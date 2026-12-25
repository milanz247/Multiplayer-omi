//go:build js && wasm

package main

import (
	"encoding/json"
	"omi/internal/higanna"
	"syscall/js"
)

func main() {
	var g *higanna.Game
	js.Global().Set("higannaMove", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var m struct {
			higanna.Move
			Size int
			Name string
		}
		if json.Unmarshal([]byte(args[0].String()), &m) != nil {
			return ""
		}
		if m.Kind == "create" {
			g = higanna.New(m.Name, m.Size, m.Size-1)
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
		} else if !g.Apply(0, m.Move) {
			return ""
		}
		out, _ := json.Marshal(g.Snapshot(0))
		return string(out)
	}))
	select {}
}
