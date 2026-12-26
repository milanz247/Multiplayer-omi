package extra

import (
 "math/rand/v2"
 "slices"
)

// Solo lives entirely in the browser. Bot decisions use only the acting
// hand and public information. All actions pass through multiplayer rules.
type Solo struct {
 Game
 idle int
}

func NewSolo(kind string, size int) *Solo {
 if !ValidSize(kind,size) {return nil}
 names:=[]string{"You","Amal","Nila","Kavi","Devi","Ravi","Maya","Tharu"}
 s:=&Solo{Game:Game{View:View{Kind:kind,Size:size,Names:names[:size],Version:1}}}
 s.Deal()
 return s
}

func(s *Solo) Step(m Move)bool{
 if s.Turn<0||m.Version!=s.Version{return false}
 if m.Action=="bot"{
  if s.Turn==0{return false}
  m=s.decision()
 }else if s.Turn!=0{return false}
 if !s.Apply(s.Turn,m){return false}
 s.Version++
 // With fewer than three cards after drawing, a player cannot meld.
 // Stop recycling forever if everyone is stuck with a single card.
 if s.Kind=="Rummy"&&s.Phase=="draw"{
  stuck:=true
  for _,h:=range s.hands{if len(h)>1{stuck=false}}
  if stuck{s.Phase="done";s.Turn=-1;s.Log="Draw"}
 }
 if s.Kind=="Crazy Eights"||s.Kind=="Rummy"{
  if m.Action=="meld"||s.Kind=="Crazy Eights"&&m.Action=="play"{s.idle=0}else{s.idle++}
  if s.idle>=416&&s.Phase!="done"{s.Phase="done";s.Turn=-1;s.Log="Draw"}
 }
 return true
}

func combination(h []int)[]int{
 for a,x:=range h{
  for b:=a+1;b<len(h);b++{
   for _,z:=range h[b+1:]{
    trio:=[]int{x,h[b],z}
    if meld(trio){return trio}
   }
  }
 }
 return nil
}

func(s *Solo) decision()Move{
 h:=s.hands[s.Turn]
 m:=Move{Version:s.Version,Action:"play"}
 var suits [4]int
 var ranks [13][]int
 for _,x:=range h{
  suits[x%4]++
  ranks[x/4]=append(ranks[x/4],x)
 }
 preferred:=slices.Index(suits[:],slices.Max(suits[:]))
 switch s.Phase{
 case "bid":
  m.Action="pass"
  ceiling:=16+suits[preferred]
  if s.Kind=="304"{ceiling=160+10*suits[preferred]}
  if s.Turn==0||s.Bid<ceiling&&suits[preferred]>=2{m.Action="bid";m.Value=s.Bid+1}
  return m
 case "trump":
  m.Action="trump";m.Value=preferred;return m
 case "challenge":
  m.Action="accept"
  if len(ranks[s.Claim])+s.Amount>4||rand.IntN(6)==0{m.Action="challenge"}
  return m
 case "draw":
  m.Action="draw"
  if len(s.Table)>0&&combination(h)==nil&&combination(append(slices.Clone(h),s.Table[0]))!=nil{m.Action="take"}
  return m
 }
 switch s.Kind{
 case "Bluff":
  for i,group:=range ranks{
   if len(group)>len(m.Cards){m.Cards=group;m.Value=i}
  }
  if len(m.Cards)==1&&len(h)>2&&rand.IntN(4)==0{m.Cards=slices.Clone(h[:2])}
 case "Crazy Eights":
  m.Action="draw"
  for _,x:=range h{
   if x/4==6{m.Action="play";m.Cards=[]int{x};m.Value=preferred
   }else if x%4==s.Trump||x/4==s.Table[0]/4{m.Action="play";m.Cards=[]int{x};break}
  }
 case "Rummy":
  if c:=combination(h);c!=nil{m.Action="meld";m.Cards=c;return m}
  least:=100
  for _,x:=range h{
   affinity:=2*len(ranks[x/4])
   for _,y:=range h{if x==y+4||y==x+4{affinity++}}
   if affinity<least{least=affinity;m.Cards=[]int{x}}
  }
 default:
  suit:=preferred
  if len(s.Table)>0{
   suit=s.Table[0]%4
   if suits[suit]==0&&suits[s.Trump]>0{suit=s.Trump}
  }
  best:=-1
  for _,x:=range h{
   if suits[suit]>0&&x%4!=suit{continue}
   power:=[8]int{0,1,6,4,7,2,3,5}[x/4-5]
   if power>best{best=power;m.Cards=[]int{x}}
  }
 }
 return m
}
