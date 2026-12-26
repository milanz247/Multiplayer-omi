package server

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"

	"omi/internal/store"
)

func TestMySQLGuestPhoto(t *testing.T) {
	s := mysqlTest(t)
	p, peer := s.player(t), s.player(t)
	upload := func(size int) []byte {
		var data bytes.Buffer
		if err := jpeg.Encode(&data, image.NewGray(image.Rect(0,0,size,size)), nil); err != nil { t.Fatal(err) }
		return append(data.Bytes(), []byte("private metadata")...)
	}
	p.http("PATCH", "/players/me", map[string]any{"display_name":"Nila","photo":upload(32)}, 400, nil)
	p.http("PATCH", "/players/me", map[string]any{"display_name":"Nila","photo":[]byte("not JPEG")}, 400, nil)
	var got profile
	p.http("PATCH", "/players/me", map[string]any{"display_name":"Nila","photo":upload(192)}, 200, &got)
	if got.ID != p.auth.Player.ID || !photoKey.MatchString(got.Avatar) { t.Fatal("guest identity changed") }
	url := "/players/photos/"+got.Avatar
	var data []byte
	peer.http("GET", url, nil, 200, &data)
	if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil || bytes.Contains(data, []byte("private metadata")) { t.Fatal("photo not normalized") }
	peer.http("PATCH", "/players/me", map[string]string{"display_name":"Imposter","avatar_id":got.Avatar}, 400, nil)
	if err := store.Migrate(t.Context(),s.db); err != nil { t.Fatal(err) }
	var after profile
	p.http("GET", "/players/me", nil, 200, &after)
	if got != after { t.Fatal("profile changed after migration") }
	p.http("PATCH", "/players/me", map[string]string{"display_name":"Nila","avatar_id":"auto"}, 200,nil)
	peer.http("GET", url,nil,404,nil)
}
