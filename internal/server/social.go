package server

import (
 "net/http"
 "strings"
)

func (s *Server) social(r *http.Request, i identity) (any,error) {
 var m struct{Action, Peer, Text string}
 if err:=readBody(r,&m,false);err!=nil{return nil,err}
 if !s.limits.allow("social:"+i.Player,2,12){return nil,limited}
 ctx,a,b:=r.Context(),i.Player,m.Peer
 if b!="" && (!idPattern.MatchString(b)||a==b){return nil,missing}
 if m.Action!="list"&&m.Action!="invites"&&b==""{return nil,missing}
 var err error
 switch m.Action {
 case "invites":
  var count int
  err=s.db.QueryRowContext(ctx,`SELECT COUNT(DISTINCT n.sender) FROM private_notes n
  JOIN rooms r ON r.id=n.invitation AND r.status='WAITING' AND r.expires_at>UTC_TIMESTAMP(6)
  JOIN club_contacts c ON c.owner_id=n.recipient AND c.friend_id=n.sender
  JOIN club_contacts d ON d.owner_id=n.sender AND d.friend_id=n.recipient
  WHERE n.recipient=? AND n.sent>UTC_TIMESTAMP()-INTERVAL 1 HOUR
  AND NOT EXISTS (SELECT 1 FROM social_preferences x WHERE (x.owner_id=n.recipient AND x.peer_id=n.sender AND (x.muted OR x.blocked)) OR (x.owner_id=n.sender AND x.peer_id=n.recipient AND x.blocked))`,a).Scan(&count)
  return map[string]int{"count":count},err
 case "list":
 case "remove","reject":
  _,err=s.db.ExecContext(ctx,"DELETE FROM club_contacts WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?)",a,b,b,a)
 case "request","accept":
  _,err=s.db.ExecContext(ctx,`INSERT IGNORE INTO club_contacts SELECT ?,id FROM players WHERE id=? AND NOT EXISTS
 (SELECT 1 FROM social_preferences WHERE blocked AND ((owner_id=? AND peer_id=?) OR (owner_id=? AND peer_id=?)))`,a,b,a,b,b,a)
 case "mute","unmute","block","unblock":
  field:="muted"
  if strings.HasSuffix(m.Action,"block"){field="blocked"}
  _,err=s.db.ExecContext(ctx,"INSERT INTO social_preferences(owner_id,peer_id,"+field+") VALUES (?,?,?) ON DUPLICATE KEY UPDATE "+field+"=?",a,b,!strings.HasPrefix(m.Action,"un"),!strings.HasPrefix(m.Action,"un"))
  if err==nil&&m.Action=="block"{_,err=s.db.ExecContext(ctx,"DELETE FROM club_contacts WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?)",a,b,b,a)}
 case "send","invite":
  var invitation any
  if m.Action=="invite" {
   var id string
   if s.db.QueryRowContext(ctx,"SELECT r.id FROM rooms r JOIN room_members m ON m.room_id=r.id WHERE m.player_id=? AND r.status='WAITING'",a).Scan(&id)!=nil{return nil,missing}
   invitation=id
   m.Text="Omi"
  }
  if strings.TrimSpace(m.Text)==""||len([]rune(m.Text))>300{return nil,invalid("message")}
  res,e:=s.db.ExecContext(ctx,`INSERT INTO private_notes(sender,recipient,body,invitation)
 SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM club_contacts WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?))=2
 AND NOT EXISTS(SELECT 1 FROM social_preferences WHERE blocked AND ((owner_id=? AND peer_id=?) OR (owner_id=? AND peer_id=?)))`,a,b,m.Text,invitation,a,b,b,a,a,b,b,a)
  if e!=nil{return nil,e}
  if n,_:=res.RowsAffected();n!=1{return nil,missing}
 default:return nil,missing
 }
 if err!=nil{return nil,err}
 type person struct{ID,Name,Avatar string; Recent,Chat,Invite bool; Sent,Incoming,Muted,Blocked,Online bool}
 people:=[]person{}
 rows,err:=s.db.QueryContext(ctx,`WITH recent AS (
 SELECT gp.player_id AS pid, MAX(g.started_at) AS played
 FROM game_players me JOIN games g ON g.id=me.game_id JOIN game_players gp ON gp.game_id=me.game_id
 WHERE me.player_id=? GROUP BY gp.player_id
 ), candidates AS (
 SELECT pid FROM recent
 UNION SELECT friend_id FROM club_contacts WHERE owner_id=?
 UNION SELECT owner_id FROM club_contacts WHERE friend_id=?
 UNION SELECT peer_id FROM social_preferences WHERE owner_id=? AND (blocked OR muted)
 )
 SELECT p.id,p.display_name,c.friend_id IS NOT NULL,d.friend_id IS NOT NULL,COALESCE(x.muted,0),COALESCE(x.blocked,0),COALESCE(av.avatar_id,'auto'),recent.pid IS NOT NULL,
 EXISTS(SELECT 1 FROM private_notes n WHERE (n.recipient=? AND n.sender=p.id) OR (n.recipient=p.id AND n.sender=?)),
 EXISTS(SELECT 1 FROM private_notes n JOIN rooms r ON r.id=n.invitation AND r.status='WAITING' AND r.expires_at>UTC_TIMESTAMP(6)
 WHERE n.recipient=? AND n.sender=p.id AND n.sent>UTC_TIMESTAMP()-INTERVAL 1 HOUR)
 FROM candidates k JOIN players p ON p.id=k.pid
 LEFT JOIN player_avatars av ON av.player_id=p.id
 LEFT JOIN recent ON recent.pid=p.id
 LEFT JOIN club_contacts c ON c.owner_id=? AND c.friend_id=p.id
 LEFT JOIN club_contacts d ON d.owner_id=p.id AND d.friend_id=?
 LEFT JOIN social_preferences x ON x.owner_id=? AND x.peer_id=p.id
 WHERE p.id<>? AND NOT EXISTS(SELECT 1 FROM social_preferences WHERE owner_id=p.id AND peer_id=? AND blocked)
 AND NOT EXISTS(SELECT 1 FROM bot_players WHERE player_id=p.id)
 ORDER BY d.friend_id IS NOT NULL DESC,c.friend_id IS NOT NULL DESC,recent.played DESC,p.id LIMIT 100`,a,a,a,a,a,a,a,a,a,a,a,a)
 if err!=nil{return nil,err}
 defer rows.Close()
 mutual:=false
 for rows.Next(){
  var p person
  if err=rows.Scan(&p.ID,&p.Name,&p.Sent,&p.Incoming,&p.Muted,&p.Blocked,&p.Avatar,&p.Recent,&p.Chat,&p.Invite);err!=nil{return nil,err}
  if !p.Sent||!p.Incoming||p.Blocked{p.Chat=false;p.Invite=false}
  if p.Muted{p.Invite=false}
  if p.Sent&&p.Incoming&&!p.Blocked{p.Online=s.hub.connection(p.ID)!="";if p.ID==b{mutual=true}}
  people=append(people,p)
 }
 if err=rows.Err();err!=nil{return nil,err}
 type note struct{Mine bool; Text,Code string}
 notes:=[]note{}
 if mutual{
  messages,e:=s.db.QueryContext(ctx,`SELECT n.sender=?,n.body,COALESCE(r.active_code,'') FROM (
 (SELECT id,sender,body,invitation,sent FROM private_notes WHERE recipient=? AND sender=? ORDER BY id DESC LIMIT 40)
 UNION ALL
 (SELECT id,sender,body,invitation,sent FROM private_notes WHERE recipient=? AND sender=? ORDER BY id DESC LIMIT 40)
 ) n LEFT JOIN rooms r ON r.id=n.invitation AND r.status='WAITING' AND n.sent>UTC_TIMESTAMP()-INTERVAL 1 HOUR

 ORDER BY n.id DESC LIMIT 40`,a,a,b,b,a)
  if e!=nil{return nil,e}
  defer messages.Close()
  for messages.Next(){var n note;if e=messages.Scan(&n.Mine,&n.Text,&n.Code);e!=nil{return nil,e};notes=append(notes,n)}
  if e=messages.Err();e!=nil{return nil,e}
 }
 return map[string]any{"people":people,"notes":notes},nil
}
