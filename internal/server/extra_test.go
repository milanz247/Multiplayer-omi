package server

import "testing"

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
