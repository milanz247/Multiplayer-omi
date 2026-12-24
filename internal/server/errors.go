package server

import (
	"errors"
	"net/http"
)

type fault struct {
	Code   string `json:"code"`
	Status int    `json:"-"`
}

func (e *fault) Error() string { return e.Code }

func invalid(code string) error  { return &fault{code, http.StatusBadRequest} }
func conflict(code string) error { return &fault{code, http.StatusConflict} }

var (
	unauthorized     = &fault{"unauthorized", http.StatusUnauthorized}
	originNotAllowed = &fault{"origin_not_allowed", http.StatusForbidden}
	forbidden        = &fault{"forbidden", http.StatusForbidden}
	missing          = &fault{"not_found", http.StatusNotFound}
	limited          = &fault{"rate_limited", http.StatusTooManyRequests}
	unavailable      = &fault{"unavailable", http.StatusServiceUnavailable}
	internal         = &fault{"internal_error", http.StatusInternalServerError}
)

func asFault(err error) *fault {
	var result *fault
	if errors.As(err, &result) {
		return result
	}
	return internal
}
