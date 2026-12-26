package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"strings"
	"time"
)

// Only signaling travels through Go. Audio travels over encrypted WebRTC connections.
// Peers must opt in, and ephemeral sessions distinguish reconnects and old messages.
type voiceMember struct {
	Player string `json:"player_id"`
	Session string `json:"session"`
}
type voiceStatus struct {
	voiceMember
	Joined bool `json:"joined"`
}
type voiceOffer struct {
	Type string `json:"type"`
	SDP string `json:"sdp"`
}
type voiceSignal struct {
	Session string `json:"session"`
	Target string `json:"target"`
	TargetSession string `json:"target_session"`
	Description voiceOffer `json:"description"`
}
type voiceICE struct {
	URLs []string `json:"urls"`
	Username string `json:"username,omitempty"`
	Credential string `json:"credential,omitempty"`
}
func (s *Server) voiceICE(player string, now time.Time) []voiceICE {
	ice := []voiceICE{}
	if len(s.cfg.VoiceSTUN)>0 { ice = append(ice, voiceICE{URLs:s.cfg.VoiceSTUN}) }
	if len(s.cfg.VoiceTURN)>0 && s.cfg.VoiceTURNSecret!="" {
		username := fmt.Sprintf("%d:%s", now.Add(2*time.Hour).Unix(), player)
		mac := hmac.New(sha1.New, []byte(s.cfg.VoiceTURNSecret))
		_,_ = mac.Write([]byte(username))
		ice = append(ice,voiceICE{URLs:s.cfg.VoiceTURN, Username:username,Credential:base64.StdEncoding.EncodeToString(mac.Sum(nil))})
	}
	return ice
}
func voiceEvent(room, kind string, payload any) event {
	e:=newEvent(kind,payload); e.Room=room;return e
}
func (h *hub) leaveVoiceLocked(p *peer) {
	if p.voiceRoom=="" {return}
	e:=voiceEvent(p.voiceRoom,"voice.peer",voiceStatus{voiceMember{p.identity.Player,p.voiceSession},false})
	for _,other:=range h.peers {
		if other!=p && other.voiceRoom==p.voiceRoom {other.enqueueVoice(e)}
	}
	p.voiceRoom,p.voiceSession="",""
}
func (h *hub) removeVoice(player, room string) {
	h.mu.Lock();defer h.mu.Unlock()
	if p:=h.peers[player]; p!=nil && p.voiceRoom==room {h.leaveVoiceLocked(p)}
}
func (h *hub) joinVoice(p *peer, room RoomView, session string, ice []voiceICE) {
	h.mu.Lock();defer h.mu.Unlock()
	if h.peers[p.identity.Player]!=p {return}
	if p.voiceRoom!=room.ID || p.voiceSession!=session {h.leaveVoiceLocked(p)}
	p.voiceRoom,p.voiceSession=room.ID,session
	p.enqueueVoice(voiceEvent(room.ID,"voice.config",map[string]any{"session":session,"ice_servers":ice}))
	for _,m:=range room.Members {
		other:=h.peers[m.ID]
		if other==nil || other==p || other.voiceRoom!=room.ID {continue}
		p.enqueueVoice(voiceEvent(room.ID,"voice.peer",voiceStatus{voiceMember{other.identity.Player,other.voiceSession},true}))
		other.enqueueVoice(voiceEvent(room.ID,"voice.peer",voiceStatus{voiceMember{p.identity.Player,session},true}))
	}
}
func (h *hub) signalVoice(p *peer, room RoomView, signal voiceSignal) bool {
	h.mu.Lock();defer h.mu.Unlock()
	target:=h.peers[signal.Target]
	if h.peers[p.identity.Player]!=p || p.voiceRoom!=room.ID || p.voiceSession!=signal.Session || target==nil || target==p || target.voiceRoom!=room.ID || target.voiceSession!=signal.TargetSession {return false}
	member:=false
	for _,m:=range room.Members { if m.ID==signal.Target {member=true;break} }
	if !member {return false}
	target.enqueueVoice(voiceEvent(room.ID,"voice.signal",map[string]any{"player_id":p.identity.Player,"session":signal.Session,"target_session":signal.TargetSession,"description":signal.Description}))
	return true
}
func validVoiceSignal(v voiceSignal) bool {
	return idPattern.MatchString(v.Session) && idPattern.MatchString(v.Target) && idPattern.MatchString(v.TargetSession) &&
		(v.Description.Type=="offer" || v.Description.Type=="answer") && len(v.Description.SDP)>0 && len(v.Description.SDP)<=6500 &&
		strings.HasPrefix(v.Description.SDP,"v=0") && strings.Contains(v.Description.SDP,"\nm=audio ") && !strings.Contains(v.Description.SDP,"\nm=video") && !strings.Contains(v.Description.SDP,"\nm=application")
}
func (s *Server) voiceCommand(ctx context.Context, p *peer, req wsRequest) {
	fail:=func(code string) {p.enqueueVoice(voiceEvent(req.Room,"voice.error",map[string]string{"code":code}))}
	if !idPattern.MatchString(req.Room) || req.Game!="" || req.Version!=0 {fail("invalid_voice_room");return}
	if req.Type=="voice.leave" {
		var v struct{ Session string `json:"session"` }
		if decode(req.Payload,&v)!=nil || !idPattern.MatchString(v.Session) {fail("invalid_voice_session");return}
		s.hub.mu.Lock()
		if s.hub.peers[p.identity.Player]==p && p.voiceRoom==req.Room && p.voiceSession==v.Session {s.hub.leaveVoiceLocked(p)}
		s.hub.mu.Unlock()
		return
	}
	if !s.limits.allow("voice:"+p.identity.Player, 4, 12) {fail("voice_rate_limited");return}
	// Keep the relevant membership lock through delivery so a leave cannot race a join.
	var room RoomView
	s.president.Lock()
	if r := s.president.voices[req.Room]; r != nil {
		defer s.president.Unlock()
		var ok bool
		room, ok = r.voiceView(p.identity.Player, time.Now())
		if !ok {fail("voice_room_unavailable");return}
	} else {
		s.president.Unlock()
		unlock := s.roomLocks.lock(req.Room)
		defer unlock()
		var err error
		room,err=s.roomView(ctx,p.identity.Player,req.Room)
		if err!=nil || (room.Status!=inProgress && room.Status!=waiting && room.Status!=ready) {fail("voice_room_unavailable");return}
	}
	if req.Type=="voice.join" {
		var v struct{ Session string `json:"session"` }
		if decode(req.Payload,&v)!=nil || !idPattern.MatchString(v.Session) {fail("invalid_voice_session");return}
		s.hub.joinVoice(p,room,v.Session,s.voiceICE(p.identity.Player,time.Now()))
		return
	}
	var v voiceSignal
	if decode(req.Payload,&v)!=nil || !validVoiceSignal(v) {fail("invalid_voice_signal");return}
	// Stale SDP during reconnect is normal. Drop it without disrupting gameplay.
	s.hub.signalVoice(p,room,v)
}
