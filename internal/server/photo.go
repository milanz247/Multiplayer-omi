package server

import (
	"bytes"
	"database/sql"
	"image/jpeg"
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"
)

var photoKey = regexp.MustCompile(`^pic_[A-Za-z0-9_-]{12}$`)

// Check dimensions before allocation and store a fresh JPEG without metadata.
func cleanPhoto(input []byte) ([]byte, error) {
	if len(input) == 0 || len(input) > 60*1024 {
		return nil, invalid("invalid_avatar")
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(input))
	if err != nil || cfg.Width != 192 || cfg.Height != 192 {
		return nil, invalid("invalid_avatar")
	}
	img, err := jpeg.Decode(bytes.NewReader(input))
	if err != nil {
		return nil, invalid("invalid_avatar")
	}
	var out bytes.Buffer
	if err = jpeg.Encode(&out, img, &jpeg.Options{Quality: 85}); err != nil || out.Len() > 65535 {
		return nil, invalid("invalid_avatar")
	}
	return out.Bytes(), nil
}

func (s *Server) photo(r *http.Request, _ identity) (any, error) {
	key := chi.URLParam(r, "key")
	if !photoKey.MatchString(key) {
		return nil, missing
	}
	var data []byte
	err := s.db.QueryRowContext(r.Context(), "SELECT jpeg FROM player_photos WHERE photo_id=?", key).Scan(&data)
	if err == sql.ErrNoRows {
		return nil, missing
	}
	return data, err
}
