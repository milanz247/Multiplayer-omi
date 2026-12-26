package server

import (
 "crypto/rand"
 "fmt"
 "math/big"
 "net/http"
 "slices"
 "sync"
 "time"
 "omi/internal/extra"
)

type extraTables struct{
 sync.Mutex
 rooms map[string]*extraGame
}
type extraGame struct{
 extra.Game
 ids []string
 expires time.Time
}
func(s *Server)extraTable(r *http.Request,i identity)(any,error){
 var m extra.Move
 if err:=readBody(r,&m,false);err!=nil{return nil,err}
 if !s.limits.allow("extra:"+i.Player,5,15){return nil,limited}
 var name string
 if m.Action=="create"||m.Action=="join"{
  if !s.allowJoin(s.ip(r),i.Player){return nil,limited}
  p,err:=s.player(r.Context(),i.Player);if err!=nil{return nil,err};name=p.Name
 }
 h:=&s.extra;h.Lock();defer h.Unlock()
 if h.rooms==nil{h.rooms=map[string]*extraGame{}}
 now:=time.Now()
 g:=h.rooms[m.Code]
 if m.Action=="create"{
  for id,v:=range h.rooms{if now.After(v.expires){delete(h.rooms,id)}}
  if len(h.rooms)>=1024{return nil,limited}
  if !extra.ValidSize(m.Kind,m.Size){return nil,missing}
  for{v,e:=rand.Int(rand.Reader,big.NewInt(1000000));if e!=nil{return nil,e};m.Code=fmt.Sprintf("%06d",v);if h.rooms[m.Code]==nil{break}}
  g=&extraGame{Game:extra.Game{View:extra.View{Code:m.Code,Kind:m.Kind,Size:m.Size,Phase:"waiting",Turn:-1,Trump:-1}},expires:now.Add(time.Hour)}
  h.rooms[m.Code]=g
 }
 if g==nil||now.After(g.expires){return nil,missing}
 seat:=slices.Index(g.ids,i.Player)
 if seat<0{
  if g.Phase!="waiting"||(m.Action!="join"&&m.Action!="create"){return nil,missing}
  seat=len(g.ids);g.ids=append(g.ids,i.Player);g.Names=append(g.Names,name)
  if len(g.ids)==g.Size{g.Deal()}
  g.Version++
 }else if m.Action!="poll"&&m.Action!="join"{
  if !g.Apply(seat,m){return nil,invalid("illegal_move")}
  g.Version++;g.expires=now.Add(time.Hour)
 }
 return g.Snapshot(seat),nil
}
