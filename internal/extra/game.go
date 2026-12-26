package extra

import (
 "crypto/rand"
 "fmt"
 "math/big"
 "slices"
)

type View struct{
 Code,Kind,Phase,Log string
 Names []string
 Counts,Table []int
 Score [2]int
 Turn,Size,Version,Trump,Bid,Leader,Claim,Amount int
}
type Game struct{
 View
 hands [][]int
 stock,discard,claim []int
}
type Move struct{
 Code,Kind,Action string
 Size,Version,Value int
 Cards []int
}
func shuffled(n int)[]int{
 deck:=make([]int,n)
 for i:=range deck{j,e:=rand.Int(rand.Reader,big.NewInt(int64(i+1)));if e!=nil{panic(e)};k:=int(j.Int64());deck[i]=deck[k];deck[k]=i}
 return deck
}
func(g *Game) Deal(){
 g.hands=make([][]int,g.Size)
 g.Turn=0
 g.Trump=-1
 g.Phase="play"
 n,each:=52,5
 switch g.Kind{
 case "Bluff":each=52
 case "Rummy":each=7;g.Phase="draw"
 case "Crazy Eights":
 default:n=32;each=4;g.Phase="bid";g.Bid=14;if g.Kind=="304"{g.Bid=159}
 }
 g.stock=shuffled(n)
 if n==32{for i,c:=range g.stock{g.stock[i]=c+20}}
 for i:=0;i<each*g.Size&&len(g.stock)>0;i++{g.draw(i%g.Size)}
 if n==52&&len(g.stock)>0{g.Table=g.stock[:1];g.stock=g.stock[1:];g.Trump=g.Table[0]%4}
}
func(g *Game)draw(i int){
 g.hands[i]=append(g.hands[i],g.stock[0]);g.stock=g.stock[1:]
}
func(g *Game)win(i int){g.Phase="done";g.Log=g.Names[i]+" wins";g.Turn=-1}
func meld(c []int)bool{
 if len(c)<3{return false}
 slices.Sort(c)
 if c[0]/4==c[len(c)-1]/4{return true}
 for i:=1;i<len(c);i++{if c[i]!=c[i-1]+4{return false}}
 return true
}
func(g *Game)Apply(i int,m Move)bool{
 if g.Turn!=i||g.Phase=="done"||g.Phase=="waiting"||g.Version!=m.Version{return false}
 next:=(i+1)%g.Size
 c:=m.Cards
 remaining:=slices.Clone(g.hands[i])
 for _,v:=range c{j:=slices.Index(remaining,v);if j<0{return false};remaining=slices.Delete(remaining,j,j+1)}
 if g.Phase=="bid"{
  limit:=28;if g.Kind=="29"{limit=29}else if g.Kind=="304"{limit=304}
  if m.Action=="bid"&&m.Value>g.Bid&&m.Value<=limit{g.Bid=m.Value;g.Leader=i}else if m.Action!="pass"||i==0{return false}
  g.Turn=next
  if next==0{g.Phase="trump";g.Turn=g.Leader}
  return true
 }
 if g.Phase=="trump"{
  if m.Action!="trump"||m.Value<0||m.Value>3{return false}
  g.Trump=m.Value;g.Phase="play"
  for j:=0;j<16;j++{g.draw(j%4)}
  return true
 }
 switch g.Kind{
 case "Bluff":
  if g.Phase=="challenge"{
   if m.Action!="challenge"&&m.Action!="accept"{return false}
   prev:=(i+g.Size-1)%g.Size
   if m.Action=="challenge"{
    loser:=i
    for _,v:=range g.claim{if v/4!=g.Claim{loser=prev}}
    g.hands[loser]=append(g.hands[loser],g.discard...)
    g.discard=nil;g.Log=g.Names[loser]+" picked up the pile"
   }
   if len(g.hands[prev])==0{g.win(prev)}else{g.Phase="play"}
   return true
  }
  if m.Action!="play"||len(c)<1||len(c)>4||m.Value<0||m.Value>12{return false}
  g.claim=c;g.discard=append(g.discard,c...);g.Claim=m.Value;g.Amount=len(c);g.Phase="challenge"
 case "Crazy Eights","Rummy":
  rummy:=g.Kind=="Rummy"
  if m.Action=="draw"||m.Action=="take"{
   if rummy&&g.Phase!="draw"{return false}
   if m.Action=="take"{
    if !rummy||len(g.Table)==0{return false}
    g.hands[i]=append(g.hands[i],g.Table[0]);g.Table=nil
   }else{
    if len(g.stock)==0{
     if len(g.discard)==0{g.Phase="done";g.Turn=-1;g.Log="Draw";return true}
     for _,j:=range shuffled(len(g.discard)){g.stock=append(g.stock,g.discard[j])};g.discard=nil
    }
    g.draw(i)
   }
   if rummy{g.Phase="play"}else{g.Turn=next}
   return true
  }
  if g.Phase!="play"{return false}
  if rummy&&m.Action=="meld"&&meld(c){
   g.hands[i]=remaining;g.Log=fmt.Sprintf("%s melded %d",g.Names[i],len(c));if len(remaining)==0{g.win(i)};return true
  }
  if m.Action!="play"||len(c)!=1{return false}
  suit:=c[0]%4
  if !rummy{
   if c[0]/4==6{if m.Value<0||m.Value>3{return false};suit=m.Value}else if suit!=g.Trump&&c[0]/4!=g.Table[0]/4{return false}
  }else{g.Phase="draw"}
  g.discard=append(g.discard,g.Table...);g.Table=c;g.Trump=suit
 default:
  if m.Action!="play"||len(c)!=1{return false}
  if len(g.Table)>0&&c[0]%4!=g.Table[0]%4{for _,v:=range remaining{if v%4==g.Table[0]%4{return false}}}
  g.Table=append(g.Table,c[0])
  if len(g.Table)==4{
   values:=[]int{0,0,2,1,3,0,0,1}
   if g.Kind=="304"{values=[]int{0,0,20,10,30,2,3,11}}
   best,total,seat:=-1,0,0
   for j,v:=range g.Table{
    r:=v/4-5
    power:=[]int{0,1,6,4,7,2,3,5}[r]
    if v%4==g.Trump{power+=20}else if v%4==g.Table[0]%4{power+=10}
    if power>best{seat=(next+j)%4;best=power}
    total+=values[r]
   }
   if len(remaining)==0&&g.Kind=="29"{total++}
   g.Score[seat%2]+=total;g.Log=fmt.Sprintf("%s +%d",g.Names[seat],total)
   g.Table=nil;next=seat
   if len(remaining)==0{
    team:=g.Leader%2;if g.Score[team]<g.Bid{team=1-team}
    g.Phase="done";g.Log=fmt.Sprintf("Team %d wins",team+1);next=-1
   }
  }
 }
 g.hands[i]=remaining;g.Turn=next
 if len(remaining)==0&&(g.Kind=="Rummy"||g.Kind=="Crazy Eights"){g.win(i)}
 return true
}

func(g *Game) Snapshot(seat int) map[string]any {
 v:=g.View
 v.Names=slices.Clone(g.Names)
 v.Table=slices.Clone(g.Table)
 hand:=[]int{}
 for j,h:=range g.hands{v.Counts=append(v.Counts,len(h));if j==seat{hand=append(hand,h...)}}
 return map[string]any{"v":v,"hand":hand,"me":seat}
}

func ValidSize(kind string,n int)bool{
 switch kind{
 case "304","28","29":return n==4
 case "Bluff":return n>=3&&n<=8
 case "Crazy Eights","Rummy":return n>=2&&n<=6
 }
 return false
}
