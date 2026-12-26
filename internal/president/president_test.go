package president

import (
    "encoding/json"
    "slices"
    "testing"
)

func table(h ...[]int)*Game{
    g:=New("Guest",len(h),len(h)-1)
    g.Hands=h
    g.Phase="play"
    for i:=range h {g.Players[i].Count=len(h[i])}
    return g
}
func move(t *testing.T,g *Game,kind string,c ...int){
    t.Helper()
    if !g.Apply(g.Turn,Move{Kind:kind,Cards:c,Version:g.Version}){t.Fatalf("rejected %s %v at %+v",kind,c,g.View)}
}
func TestMatrix(t *testing.T){
    for n:=3;n<=10;n++ {
        for packs:=1;packs<=2;packs++ {
            for _,mode:=range []string{"rounds","points","penalty"}{
                g:=NewTable("A",n,n-1,packs)
                if !g.Configure(Rules{Mode:mode,Limit:3,LastTwo:true,EqualSkip:true,Reentry:packs==2,Revolution:true}){t.Fatal()}
                for round:=1;!g.Complete;round++{
                    if round>12 || !g.Apply(0,Move{Kind:"start",Version:g.Version}){t.Fatal(n,packs,round)}
                    if round==1 && !slices.Contains(g.Hands[g.Turn],0){t.Fatal("wrong opening")}
                    seen:=map[int]bool{}
                    for _,h:=range g.Hands{for _,id:=range h{
                        if seen[id]||id<0||id>=52*packs {t.Fatal(id)}
                        seen[id]=true
                    }}
                    if len(seen)!=52*packs {t.Fatal("missing cards")}
                    for step:=0;g.Phase!="done";step++ {
                        if step>2000 || g.Turn<0 {t.Fatal("stuck",g.View)}
                        if g.Turn==0 {
                            c:=g.Snapshot(0).Hint
                            if len(c)>0 {move(t,g,"play",c...)} else {move(t,g,"pass")}
                        }else if !g.Bot(){t.Fatal("invalid bot move",g.View)}
                    }
                    sorted:=slices.Clone(g.Order)
                    slices.Sort(sorted)
                    if len(sorted)!=n {t.Fatal(g.Order)}
                    for j,v:=range sorted {if v!=j{t.Fatal(g.Order)}}
                }
                if g.Winner<0 || !g.Apply(0,Move{Kind:"start",Version:g.Version}) || !g.Opening || g.Round!=1 {t.Fatal("rematch")}
            }
        }
    }
}
func TestStrictPassAndReentry(t *testing.T){
    for _,re:=range []bool{false,true}{
        g:=table([]int{0,16},[]int{4,20},[]int{8,12})
        g.Rules.Reentry=re
        move(t,g,"play",0)
        move(t,g,"pass")
        move(t,g,"play",8)
        move(t,g,"pass")
        if re {if g.Turn!=1{t.Fatal()}; move(t,g,"pass")}
        if g.Turn!=2||g.Pile!=nil||g.Players[1].Passed {t.Fatal(g.View)}
    }
}
func TestSpecials(t *testing.T){
    g:=table([]int{8,9,44},[]int{4,5,6,7,16},[]int{48,49,50})
    move(t,g,"play",8,9)
    move(t,g,"play",4,5,6,7)
    if g.Turn!=1||g.Event!="burn"{t.Fatal()}
    move(t,g,"play",16)
    move(t,g,"play",48)
    if g.Turn!=2||g.Pile!=nil{t.Fatal()}
    g=table([]int{8,9},[]int{10,11},[]int{16,17})
    g.Rules.EqualSkip=true
    move(t,g,"play",8)
    move(t,g,"play",10)
    if g.Turn!=0{t.Fatal("skip")}
    g=table([]int{48},[]int{2},[]int{8})
    g.Rules.LastTwo=true
    move(t,g,"play",48)
    move(t,g,"play",2)
    if !slices.Equal(g.Order,[]int{1,2,0}){t.Fatal(g.Order)}
}
func TestInvalidAtomic(t *testing.T){
    g:=table([]int{0,1,2},[]int{4,5,8,48},[]int{10})
    move(t,g,"play",0,1)
    before,_:=json.Marshal(g)
    for _,c:=range [][]int{{4},{4,4},{4,8},{0,1},{48},{-1,100}}{
        if g.Apply(1,Move{Kind:"play",Version:g.Version,Cards:c}) {t.Fatal(c)}
    }
    after,_:=json.Marshal(g)
    if string(before)!=string(after){t.Fatal("state changed")}
}
func TestTax(t *testing.T){
    g:=table([]int{0,4,8},[]int{1,5,9},[]int{2,6,10},[]int{3,7,11},[]int{12,44,48})
    g.Previous=[]int{0,1,2,3,4}
    g.tribute(0)
    if !slices.Equal(g.Hands[0],[]int{0,4,8,44,48}){t.Fatal(g.Hands)}
    move(t,g,"play",0,8)
    if g.Tax!=1||g.Turn!=1||!slices.Contains(g.Hands[1],11){t.Fatal()}
    move(t,g,"play",5)
    if g.Turn!=0||g.Phase!="play"||!slices.Equal(g.Hands[3],[]int{3,5,7}){t.Fatal()}
}

func TestOpeningAndRevolution(t *testing.T){
    g:=table([]int{0,52,1},[]int{2,4},[]int{6,8})
    g.Opening=true
    if g.Apply(0,Move{Kind:"play",Cards:[]int{52}}){t.Fatal("wrong pack opened")}
    move(t,g,"play",0,52)
    if !quartet([]int{0,53,2,55},0)||quartet([]int{0,52,1,2},0){t.Fatal("quartet suits")}
    if NewTable("A",2,0,1)!=nil||NewTable("A",11,0,2)!=nil||NewTable("A",5,0,3)!=nil{t.Fatal("table bounds")}
}

func TestScores(t *testing.T){
    g:=table([]int{0},[]int{4},[]int{8},[]int{12})
    g.Round=1
    g.Rules=Rules{Mode:"penalty",Limit:1}
    for i:=0;i<3;i++ {move(t,g,"play",4*i)}
    for i,want:=range []int{3,2,1,-3} {
        if g.Players[i].Score!=want{t.Fatal(g.Players)}
    }
    if !g.Complete||g.Winner!=0 {t.Fatal(g.View)}
}
