package extra

import ("testing";"fmt")

func TestExtraTricks(t *testing.T) {
	for _, kind := range []string{"28","29","304"} {
		g := &Game{View:View{Kind:kind, Size:4, Names:[]string{"a","b","c","d"}}}
		g.Deal()
		for i:=0;i<4;i++ {
			m:=Move{Action:"pass"}
			if i==0 { m.Action="bid"; m.Value=g.Bid+1 }
			if !g.Apply(i,m) { t.Fatal(kind,"bid") }
		}
		if !g.Apply(0,Move{Action:"trump",Value:3}) { t.Fatal("trump") }
		for j:=0;j<32;j++ {
			seat:=g.Turn
			played:=false
			for _,card:=range g.hands[seat] {
				if g.Apply(seat,Move{Action:"play",Cards:[]int{card}}) { played=true;break }
			}
			if !played { t.Fatal(kind,j) }
		}
		if g.Phase!="done"||kind!=fmt.Sprint(g.Score[0]+g.Score[1]) { t.Fatal(kind,g.Score) }
	}
}
func TestExtraSheds(t *testing.T) {
	g:=&Game{View:View{Kind:"Bluff",Size:3,Phase:"play",Names:[]string{"a","b","c"}},hands:[][]int{{0},{1},{2}}}
	if !g.Apply(0,Move{Action:"play",Cards:[]int{0},Value:3})||!g.Apply(1,Move{Action:"challenge"})||len(g.hands[0])!=1 { t.Fatal("bluff challenge") }
	g.Kind="Crazy Eights";g.Table=[]int{4};g.Trump=0;g.hands[1]=[]int{24}
	if !g.Apply(1,Move{Action:"play",Cards:[]int{24},Value:2})||g.Trump!=2||g.Phase!="done" { t.Fatal("wild eight") }
	if !meld([]int{0,4,8})||!meld([]int{4,5,7})||meld([]int{1,4,8}) { t.Fatal("meld") }
}

func TestSoloGames(t *testing.T) {
 for _,kind:=range []string{"304","28","29","Bluff","Crazy Eights","Rummy"} {
  for size:=1;size<=9;size++ {
   s:=NewSolo(kind,size)
   if !ValidSize(kind,size){
    if s!=nil{t.Fatal("invalid table",kind,size)}
    continue
   }
   if s.Step(Move{Action:"bot",Version:s.Version}){t.Fatal("bot replaced human")}
   for step:=0;s.Phase!="done";step++{
    if step>5000{t.Fatal("stalled",kind,size,s.Phase)}
    m:=Move{Action:"bot",Version:s.Version}
    if s.Turn==0{m=s.decision()}
    if !s.Step(m){t.Fatalf("%s size %d phase %s seat %d rejected %+v",kind,size,s.Phase,s.Turn,m)}
    if s.Step(m){t.Fatal("replayed move")}
   }
   if s.Turn!=-1||s.Log==""{t.Fatal("missing outcome",kind)}
   if s.Bid>0&&fmt.Sprint(s.Score[0]+s.Score[1])!=kind{t.Fatal("bad scores",s.Score)}
  }
 }
}
