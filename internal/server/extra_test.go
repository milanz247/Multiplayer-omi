package server

import ("testing";"fmt")

func TestExtraTricks(t *testing.T) {
	for _, kind := range []string{"28","29","304"} {
		g := &extraGame{extraView:extraView{Kind:kind, Size:4, Names:[]string{"a","b","c","d"}}}
		g.deal()
		for i:=0;i<4;i++ {
			m:=extraMove{Action:"pass"}
			if i==0 { m.Action="bid"; m.Value=g.Bid+1 }
			if !g.move(i,m) { t.Fatal(kind,"bid") }
		}
		if !g.move(0,extraMove{Action:"trump",Value:3}) { t.Fatal("trump") }
		for j:=0;j<32;j++ {
			seat:=g.Turn
			played:=false
			for _,card:=range g.hands[seat] {
				if g.move(seat,extraMove{Action:"play",Cards:[]int{card}}) { played=true;break }
			}
			if !played { t.Fatal(kind,j) }
		}
		if g.Phase!="done"||kind!=fmt.Sprint(g.Score[0]+g.Score[1]) { t.Fatal(kind,g.Score) }
	}
}
func TestExtraSheds(t *testing.T) {
	g:=&extraGame{extraView:extraView{Kind:"Bluff",Size:3,Phase:"play",Names:[]string{"a","b","c"}},hands:[][]int{{0},{1},{2}}}
	if !g.move(0,extraMove{Action:"play",Cards:[]int{0},Value:3})||!g.move(1,extraMove{Action:"challenge"})||len(g.hands[0])!=1 { t.Fatal("bluff challenge") }
	g.Kind="Crazy Eights";g.Table=[]int{4};g.Trump=0;g.hands[1]=[]int{24}
	if !g.move(1,extraMove{Action:"play",Cards:[]int{24},Value:2})||g.Trump!=2||g.Phase!="done" { t.Fatal("wild eight") }
	if !meld([]int{0,4,8})||!meld([]int{4,5,7})||meld([]int{1,4,8}) { t.Fatal("meld") }
}
func TestMySQLSocialPrivacy(t *testing.T) {
	s:=mysqlTest(t)
	a,b:=s.player(t),s.player(t)
	send:=map[string]string{"Action":"send","Peer":b.auth.Player.ID,"Text":"Good game"}
	a.http("POST","/social",send,404,nil)
	a.http("POST","/social",map[string]string{"Action":"request","Peer":b.auth.Player.ID},200,nil)
	b.http("POST","/social",map[string]string{"Action":"accept","Peer":a.auth.Player.ID},200,nil)
	a.http("POST","/social",send,200,nil)
	b.http("POST","/social",map[string]string{"Action":"invites"},200,nil)
	var inbox struct { Notes []struct { Text string; Mine bool } }
	b.http("POST","/social",map[string]string{"Action":"list","Peer":a.auth.Player.ID},200,&inbox)
	if len(inbox.Notes)!=1 || inbox.Notes[0].Mine || inbox.Notes[0].Text!="Good game"{t.Fatal("incorrect conversation")}
	b.http("POST","/social",map[string]string{"Action":"block","Peer":a.auth.Player.ID},200,nil)
	a.http("POST","/social",send,404,nil)
	a.http("POST","/club",map[string]string{"Action":"progress"},200,nil)
}
