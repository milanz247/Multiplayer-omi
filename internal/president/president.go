// Package president owns the rules for both WebAssembly and the room server.
package president

import (
    "crypto/rand"
    "math/big"
    "slices"
)

type Rules struct {
    Reentry, EqualSkip, LastTwo, Revolution bool
    Mode string
    Limit int
}

type Move struct {
    Kind string
    Cards []int
    Version int
    Rules Rules
}

type RoundStats struct { Moves, Passed, Cards, Sets, Burns, Largest int }
type Player struct {
    Stats RoundStats
    Avatar string `json:",omitempty"`
    AwayUntil int64 `json:",omitempty"`
    Left bool `json:",omitempty"`
    Name string
    Bot, Ready, Passed bool
    Count, Score int
}

type View struct {
    Rules Rules
    Edition, Packs int
    Code, Phase string
    Players []Player
    Turn, Last, Round, Version, Passes int
    Played, Pile, Order, Previous []int
    Opening, Revolt, Complete bool
    Tax, Recipient, Winner, Penalty int
    Event string
}
type Game struct {
    View
    Hands [][]int
}
type Snapshot struct {
    View
    Me int
    Hand, Hint []int
}

func (g *Game) Snapshot(i int) Snapshot {
    s := Snapshot{View:g.View, Me:i}
    if i>=0 && i<len(g.Hands) {
        s.Hand=g.Hands[i]
        if i==g.Turn { s.Hint=g.hint() }
    }
    return s
}

func New(name string,n,bots int)*Game { return NewTable(name,n,bots,1) }
func NewTable(name string,n,bots,packs int)*Game {
    if packs==0 { packs=1 }
    if packs<1 || packs>2 || n<3 || n>10 || bots<0 || bots>=n {return nil}
    g:=&Game{View:View{Edition:1,Packs:packs,Phase:"waiting",Players:make([]Player,n),Last:-1,Winner:-1,Penalty:-1}}
    g.Configure(Rules{})
    g.Players[0].Name=name
    for i:=n-bots;i<n;i++ {
        g.Players[i]=Player{Name:[]string{"","Amal","Nila","Kavi","Devi","Ravi","Maya","Tharu","Dinuka","Isha"}[i],Bot:true,Ready:true}
    }
    return g
}
func (g *Game) Configure(r Rules) bool {
    if g.Phase!="waiting" {return false}
    if r.Mode=="" {r.Mode="rounds"}
    if r.Limit==0 {r.Limit=3}
    if r.Limit<1 || r.Limit>50 || (r.Mode!="rounds" && r.Mode!="points" && r.Mode!="penalty") {return false}
    g.Rules=r
    return true
}
func (g *Game) Host() int {
    if g.Phase=="done" && g.Code!="" {
        for i,p:=range g.Players { if !p.Bot && p.AwayUntil==0 {return i} }
        return -1
    }
    return 0
}
func rank(c int)int{return c%52/4}
func sortHand(h []int) {
    slices.SortFunc(h,func(a,b int)int{
        if a%52==b%52 {return a-b}
        return a%52-b%52
    })
}
func (g *Game) clear(){
    g.Last=-1
    g.Pile=nil
    g.Played=nil
    g.Passes=0
    for i:=range g.Players {g.Players[i].Passed=false}
}
func (g *Game) deal(){
    if g.Complete {
        g.Round=0
        g.Order=nil
        g.Complete=false
        for i:=range g.Players {g.Players[i].Score=0}
    }
    g.Round++
    g.Previous,g.Order=g.Order,nil
    g.clear()
    g.Winner,g.Penalty,g.Recipient=-1,-1,-1
    g.Event="deal"
    g.Opening=g.Round==1
    g.Revolt=false
    g.Phase="play"
    n:=len(g.Players)
    deck:=make([]int,52*g.Packs)
    for i:=range deck {
        j,err:=rand.Int(rand.Reader,big.NewInt(int64(i+1)))
        if err!=nil {panic(err)}
        deck[i]=deck[j.Int64()]
        deck[j.Int64()]=i
    }
    g.Hands=make([][]int,n)
    for j,c:=range deck {
        i:=j%n
        g.Hands[i]=append(g.Hands[i],c)
        if c==0 {g.Turn=i}
    }
    for i,h:=range g.Hands {
        sortHand(h)
        g.Players[i].Stats=RoundStats{}
        g.Players[i].Count=len(h)
        if !g.Opening && g.Rules.Revolution && (quartet(h,0)||quartet(h,12)){g.Revolt=true}
    }
    if !g.Opening {
        if g.Revolt {slices.Reverse(g.Previous)}
        g.tribute(0)
    }
}
// Duplicate suits from two decks do not count as a complete quartet.
func quartet(h []int,r int)bool{
    mask:=0
    for _,c:=range h {if rank(c)==r {mask|=1<<(c%4)}}
    return mask==15
}
// Low ranks automatically give their highest cards. High ranks choose the return.
func (g *Game) tribute(pair int){
    n:=len(g.Players)
    high,low:=g.Previous[pair],g.Previous[n-1-pair]
    g.Phase="exchange"
    g.Turn,g.Recipient,g.Tax=high,low,2-pair
    h:=g.Hands[low]
    split:=len(h)-g.Tax
    g.Hands[high]=append(g.Hands[high],h[split:]...)
    g.Hands[low]=h[:split]
    sortHand(g.Hands[high])
    g.Players[high].Count+=g.Tax
    g.Players[low].Count-=g.Tax
}
func (g *Game) owns(i int,c []int)bool{
    if len(c)<1||len(c)>4{return false}
    for j,id:=range c {
        if !slices.Contains(g.Hands[i],id)||slices.Contains(c[:j],id){return false}
    }
    return true
}
func (g *Game) legal(c []int)bool{
    if g.Opening && !slices.Contains(c,0){return false}
    r:=rank(c[0])
    for _,id:=range c {if rank(id)!=r{return false}}
    if len(g.Pile)==0 || len(c)==4 {return true}
    high:=rank(g.Pile[0])
    return len(c)==len(g.Pile)&&(r>high||g.Rules.EqualSkip&&r==high)
}
func (g *Game) hint()[]int{
    h:=g.Hands[g.Turn]
    if g.Phase=="exchange" {return slices.Clone(h[:g.Tax])}
    if g.Opening {return []int{0}}
    for _,count:=range []int{max(1,len(g.Pile)),4}{
        for i:=0;i+count<=len(h);i++ {
            if g.legal(h[i:i+count]) {return slices.Clone(h[i:i+count])}
        }
    }
    return nil
}
func (g *Game) next(start int)int{
    for j:=1;j<=len(g.Players);j++ {
        i:=(start+j)%len(g.Players)
        if len(g.Hands[i])>0&&!g.Players[i].Passed{return i}
    }
    return -1
}
func (g *Game) lead(i int){
    g.clear()
    if len(g.Hands[i])==0 {i=g.next(i)}
    g.Turn=i
}
func (g *Game) advance(i int,skip bool){
    next:=g.next(i)
    if skip && next>=0 && next!=g.Last {
        g.Event="skip"
        if g.next(next)==next {next=-1} else {next=g.next(next)}
    }
    if next<0||next==g.Last {
        g.Event="clear"
        g.lead(g.Last)
    } else {g.Turn=next}
}
func (g *Game) finish(){
    n:=len(g.Players)
    for i,h:=range g.Hands {if len(h)>0 {g.Order=append(g.Order,i)}}
    if g.Penalty>=0 {g.Order=append(g.Order,g.Penalty)}
    g.Phase="done"
    g.Turn=-1
    for pos,i:=range g.Order {
        switch pos {
        case 0:g.Players[i].Score+=3
        case 1:g.Players[i].Score+=2
        case n-2:g.Players[i].Score++
        }
    }
    if g.Rules.Mode=="penalty" && g.Round>=g.Rules.Limit {g.Players[g.Order[n-1]].Score-=3}
    best:=g.Order[0]
    for _,i:=range g.Order {if g.Players[i].Score>g.Players[best].Score {best=i}}
    if g.Rules.Mode=="points" {g.Complete=g.Players[best].Score>=g.Rules.Limit
    } else {g.Complete=g.Round>=g.Rules.Limit}
    if g.Complete {g.Winner=best}
}
func (g *Game) Apply(i int,m Move)bool{
    if i<0||i>=len(g.Players)||m.Version!=g.Version{return false}
    switch m.Kind {
    case "ready","unready":
        p:=&g.Players[i]
        if g.Phase!="waiting"||p.Bot||p.Name==""{return false}
        p.Ready=m.Kind=="ready"
    case "start":
        if i!=g.Host()||g.Phase!="waiting"&&g.Phase!="done"{return false}
        for _,p:=range g.Players {if p.Name==""||g.Phase=="waiting"&&g.Code!=""&&!p.Bot&&!p.Ready{return false}}
        g.deal()
    case "pass":
        if g.Phase!="play"||i!=g.Turn||len(g.Pile)==0{return false}
        g.Event="pass"
        g.Players[i].Stats.Passed++
        g.Players[i].Passed=true
        g.Passes++
        g.advance(i,false)
    case "play":
        c:=m.Cards
        if i!=g.Turn||i>=len(g.Hands)||!g.owns(i,c){return false}
        if g.Phase=="exchange" {
            if len(c)!=g.Tax{return false}
            low:=g.Recipient
            g.Hands[low]=append(g.Hands[low],c...)
            sortHand(g.Hands[low])
            g.remove(i,c)
            g.Players[low].Count=len(g.Hands[low])
            if g.Tax==2&&len(g.Players)>4 {g.tribute(1)
            } else {g.Tax=0;g.Recipient=-1;g.Phase="play";g.Turn=g.Previous[0]}
            break
        }
        if g.Phase!="play"||!g.legal(c){return false}
        skip:=len(g.Pile)>0&&rank(g.Pile[0])==rank(c[0])
        g.Event="play"
        g.Opening=false
        g.Last=i
        g.Played=slices.Clone(c)
        g.Pile=slices.Clone(c)
        g.Passes=0
        if g.Rules.Reentry {for j:=range g.Players {g.Players[j].Passed=false}}
        stats:=&g.Players[i].Stats
        stats.Moves++
        stats.Cards+=len(c)
        stats.Largest=max(stats.Largest,len(c))
        if len(c)>1 {stats.Sets++}
        g.remove(i,c)
        if len(g.Hands[i])==0 {
            if rank(c[0])==12&&g.Rules.LastTwo&&g.Penalty<0 {g.Penalty=i
            } else {g.Order=append(g.Order,i)}
        }
        active:=0
        for _,h:=range g.Hands {if len(h)>0{active++}}
        burn:=rank(c[0])==12||len(c)==4
        if burn {stats.Burns++}
        if active==1 {g.finish()
        } else if burn {g.Event="burn";g.lead(i)
        } else {g.advance(i,skip)}
    default:return false
    }
    g.Version++
    return true
}
func (g *Game) remove(i int,c []int){
    g.Hands[i]=slices.DeleteFunc(g.Hands[i],func(id int)bool{return slices.Contains(c,id)})
    g.Players[i].Count=len(g.Hands[i])
}
func (g *Game) Bot()bool{
    if g.Turn<0||g.Turn>=len(g.Hands)||!g.Players[g.Turn].Bot{return false}
    cards:=g.hint()
    kind:="play"
    if len(cards)==0 {kind="pass"}
    return g.Apply(g.Turn,Move{Kind:kind,Cards:cards,Version:g.Version})
}
