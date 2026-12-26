package server

import (
	"database/sql"
	"errors"
	"net/http"
)

func (s *Server) club(r *http.Request, i identity) (any, error) {
	var in struct{ Action, Friend, Queue string }
	if err := readBody(r, &in, false); err != nil {
		return nil, err
	}
	ctx := r.Context()
	if !s.limits.allow("club:"+i.Player, 1, 8) {
		return nil, limited
	}
	switch in.Action {
	case "quick":
		if (in.Queue != "casual" && in.Queue != "ranked") || !s.allowJoin(s.ip(r), i.Player) {
			return nil, limited
		}
		s.quick.Lock()
		defer s.quick.Unlock()
		var code string
		err := s.db.QueryRowContext(ctx, `SELECT r.room_code FROM quick_tables q JOIN rooms r ON q.room_id=r.id
 WHERE q.queue_name=? AND r.status='WAITING' AND r.expires_at>UTC_TIMESTAMP(6)
 AND (SELECT COUNT(*) FROM room_members m WHERE m.room_id=r.id)<4
 ORDER BY r.created_at LIMIT 1`, in.Queue).Scan(&code)
		if errors.Is(err, sql.ErrNoRows) {
			result, err := s.execute(ctx, i, command{Kind:"room.create"}, "", "")
			if err != nil { return nil, err }
			if _, err = s.db.ExecContext(ctx, "INSERT INTO quick_tables VALUES (?,?)", result.Room, in.Queue); err != nil {
				_, _ = s.execute(ctx, i, command{Kind:"room.close", Room:result.Room}, "", "")
				return nil, err
			}
			return s.roomView(ctx, i.Player, result.Room)
		}
		if err != nil { return nil, err }
		result, err := s.execute(ctx, i, command{Kind:"room.join", Code:code}, "", "")
		if err != nil { return nil, err }
		return s.roomView(ctx, i.Player, result.Room)
	case "progress":
		rows,err:=s.db.QueryContext(ctx,`SELECT g.winning_team=p.team_number,DATE(g.completed_at)=UTC_DATE(),DATE_FORMAT(g.completed_at,"%Y-%m-%d") FROM games g JOIN game_players p ON p.game_id=g.id WHERE p.player_id=? AND g.winning_team IS NOT NULL AND g.completed_at IS NOT NULL ORDER BY g.completed_at,g.id`,i.Player)
		if err!=nil{return nil,err};defer rows.Close()
		var games,wins,streak,best,today int
		days:=map[string]bool{}
		for rows.Next(){var won,current bool;var day string;if err:=rows.Scan(&won,&current,&day);err!=nil{return nil,err};games++;if won{wins++;streak++;best=max(best,streak);days[day]=true;if current{today++}}else{streak=0}}
		return map[string]int{"games":games,"wins":wins,"streak":streak,"best":best,"today":today,"xp":games*10+wins*20+len(days)*25},rows.Err()
	case "standings","all_time":
		rows, err := s.db.QueryContext(ctx, `SELECT p.display_name,COALESCE(a.avatar_id,'auto'),p.id=?, COUNT(*), SUM(g.winning_team=gp.team_number)
 FROM quick_tables q JOIN games g ON g.room_id=q.room_id JOIN game_players gp ON gp.game_id=g.id
 JOIN players p ON p.id=gp.player_id LEFT JOIN player_avatars a ON a.player_id=p.id WHERE q.queue_name='ranked' AND g.winning_team IS NOT NULL
 AND (? OR g.completed_at>=DATE_SUB(UTC_DATE(),INTERVAL WEEKDAY(UTC_DATE()) DAY))
 GROUP BY p.id,p.display_name,a.avatar_id ORDER BY 5 DESC,4 ASC,p.id LIMIT 50`,i.Player,in.Action=="all_time")
		if err != nil { return nil, err }
		defer rows.Close()
		type score struct {
			Name, Avatar string
			Me bool
			Games, Wins int
		}
		out := []score{}
		for rows.Next() {
			var p score
			if err := rows.Scan(&p.Name,&p.Avatar,&p.Me,&p.Games,&p.Wins); err != nil { return nil, err }
			out = append(out,p)
		}
		return out,rows.Err()
	case "add","remove":
		if !idPattern.MatchString(in.Friend) || in.Friend == i.Player { return nil, missing }
		query := "DELETE FROM club_contacts WHERE owner_id=? AND friend_id=?"
		if in.Action == "add" {
			query = "INSERT IGNORE INTO club_contacts SELECT ?,id FROM players WHERE id=?"
		}
		if _, err := s.db.ExecContext(ctx, query, i.Player, in.Friend); err != nil { return nil, err }
	case "list":
	default:
		return nil, missing
	}
	rows, err := s.db.QueryContext(ctx, `SELECT p.id,p.display_name,COUNT(g.id),COALESCE(SUM(g.winning_team=gp.team_number),0),
 EXISTS(SELECT 1 FROM club_contacts c WHERE c.owner_id=? AND c.friend_id=p.id) AND EXISTS(SELECT 1 FROM club_contacts c WHERE c.owner_id=p.id AND c.friend_id=?),COALESCE(a.avatar_id,'auto')
 FROM players p LEFT JOIN player_avatars a ON a.player_id=p.id LEFT JOIN game_players gp ON p.id=gp.player_id
 LEFT JOIN games g ON g.id=gp.game_id AND g.winning_team IS NOT NULL
 WHERE p.id=? OR p.id IN (SELECT friend_id FROM club_contacts WHERE owner_id=?) OR
 p.id IN (SELECT gp2.player_id FROM game_players gp2 JOIN game_players me ON me.game_id=gp2.game_id WHERE me.player_id=?)
 GROUP BY p.id,p.display_name,a.avatar_id ORDER BY 5 DESC,4 DESC,p.id LIMIT 100`,i.Player,i.Player,i.Player,i.Player,i.Player)
	if err != nil { return nil, err }
	defer rows.Close()
	type entry struct {
		ID, Name string
		Games, Wins int
		Friend bool
		Avatar string
	}
	out := []entry{}
	for rows.Next() {
		var p entry
		if err := rows.Scan(&p.ID,&p.Name,&p.Games,&p.Wins,&p.Friend,&p.Avatar); err != nil { return nil, err }
		out = append(out,p)
	}
	return out,rows.Err()
}
