package server

import "testing"

func TestMySQLClubQueues(t *testing.T) {
	s := mysqlTest(t)
	a, b, c := s.player(t), s.player(t), s.player(t)
	var first, second, ranked RoomView
	quick := map[string]string{"Action":"quick","Queue":"casual"}
	a.http("POST","/club",quick,200,&first)
	b.http("POST","/club",quick,200,&second)
	c.http("POST","/club",map[string]string{"Action":"quick","Queue":"ranked"},200,&ranked)
	if first.ID == "" || first.ID != second.ID || first.ID == ranked.ID {
		t.Fatal("wrong public queue")
	}
	a.http("POST","/club",map[string]string{"Action":"list"},200,nil)
	a.http("POST","/club",map[string]string{"Action":"standings"},200,nil)
	a.http("POST","/club",map[string]string{"Action":"all_time"},200,nil)
}
