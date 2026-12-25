package config

import (
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env, Port, Host, DBPort, Socket, Database, User, Password, DBTLS string
	Origins                                                          []string
	AccessTTL, RefreshTTL, RoomTTL, Turn, Grace, Heartbeat           time.Duration
	Target, MaxConnections, DBPool                                   int
	LogLevel                                                         slog.Level
	MetricsToken                                                     string
	VoiceSTUN, VoiceTURN []string
	VoiceTURNSecret string
	TrustProxy                                                       bool
}

func Load() (Config, error) {
	var c Config
	value := func(key, fallback string) string {
		if v, ok := os.LookupEnv(key); ok {
			return v
		}
		return fallback
	}
	c.Env = value("APP_ENV", "development")
	c.Port = value("SERVER_PORT", "8080")
	c.Host = value("MYSQL_HOST", "127.0.0.1")
	c.DBPort = value("MYSQL_PORT", "3306")
	c.Socket = os.Getenv("MYSQL_SOCKET")
	c.Database = value("MYSQL_DATABASE", "omi_game")
	c.User = value("MYSQL_USER", "omi_user")
	c.Password = os.Getenv("MYSQL_PASSWORD")
	c.DBTLS = value("MYSQL_TLS", "false")
	c.MetricsToken = os.Getenv("METRICS_TOKEN")
	c.VoiceTURNSecret = os.Getenv("VOICE_TURN_SECRET")
	for _, item := range []struct{ list string; dest *[]string; turn bool }{
		{value("VOICE_STUN_URLS", "stun:stun.l.google.com:19302"), &c.VoiceSTUN, false},
		{os.Getenv("VOICE_TURN_URLS"), &c.VoiceTURN, true},
	} {
		for _, address := range strings.Split(item.list, ",") {
			address = strings.TrimSpace(address)
			if address == "" { continue }
			parsed, e := url.Parse(address)
			if e != nil || parsed.Opaque == "" || parsed.Fragment != "" || parsed.User != nil || strings.ContainsAny(parsed.Opaque, " /@") ||
				(!item.turn && parsed.Scheme != "stun" && parsed.Scheme != "stuns") ||
				(item.turn && parsed.Scheme != "turn" && parsed.Scheme != "turns") { return c, fmt.Errorf("invalid voice ICE URL") }
			*item.dest = append(*item.dest,address)
			if len(*item.dest)>8 {return c,fmt.Errorf("too many voice ICE URLs")}
		}
	}
	if len(c.VoiceTURN)>0 && len(c.VoiceTURNSecret)<32 {return c,fmt.Errorf("VOICE_TURN_SECRET must be at least 32 characters")}
	var err error
	if c.TrustProxy, err = strconv.ParseBool(value("TRUST_PROXY", "false")); err != nil {
		return c, fmt.Errorf("invalid TRUST_PROXY")
	}
	if err = c.LogLevel.UnmarshalText([]byte(value("LOG_LEVEL", "info"))); err != nil {
		return c, fmt.Errorf("invalid LOG_LEVEL")
	}
	for _, item := range []struct {
		key, fallback string
		dest          *time.Duration
		min, max      time.Duration
	}{
		{"ACCESS_TOKEN_TTL", "15m", &c.AccessTTL, time.Second, 24 * time.Hour},
		{"REFRESH_TOKEN_TTL", "720h", &c.RefreshTTL, time.Second, 365 * 24 * time.Hour},
		{"ROOM_IDLE_TTL", "30m", &c.RoomTTL, time.Second, 24 * time.Hour},
		{"TURN_TIMEOUT", "30s", &c.Turn, time.Second, 10 * time.Minute},
		{"RECONNECT_GRACE_PERIOD", "120s", &c.Grace, time.Second, time.Hour},
		{"WS_HEARTBEAT_INTERVAL", "15s", &c.Heartbeat, time.Second, time.Minute},
	} {
		*item.dest, err = time.ParseDuration(value(item.key, item.fallback))
		if err != nil || *item.dest < item.min || *item.dest > item.max {
			return c, fmt.Errorf("invalid %s", item.key)
		}
	}
	for _, item := range []struct {
		key, fallback string
		dest          *int
		min, max      int
	}{
		{"DEFAULT_TARGET_TOKENS", "10", &c.Target, 5, 10},
		{"MAX_WS_CONNECTIONS", "1024", &c.MaxConnections, 4, 20000},
		{"MYSQL_MAX_CONNECTIONS", "24", &c.DBPool, 4, 256},
	} {
		*item.dest, err = strconv.Atoi(value(item.key, item.fallback))
		if err != nil || *item.dest < item.min || *item.dest > item.max {
			return c, fmt.Errorf("invalid %s", item.key)
		}
	}
	for _, port := range []string{c.Port, c.DBPort} {
		n, e := strconv.Atoi(port)
		if e != nil || n < 1 || n > 65535 {
			return c, fmt.Errorf("invalid port")
		}
	}
	if list := os.Getenv("ALLOWED_ORIGINS"); list != "" {
		for _, origin := range strings.Split(list, ",") {
			origin = strings.TrimSpace(origin)
			u, e := url.Parse(origin)
			if e != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.Path != "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery {
				return c, fmt.Errorf("invalid ALLOWED_ORIGINS")
			}
			c.Origins = append(c.Origins, origin)
		}
	}
	if c.Env != "development" && c.Env != "test" && c.Env != "production" {
		return c, fmt.Errorf("invalid APP_ENV")
	}
	if c.Target != 5 && c.Target != 10 || c.AccessTTL > c.RefreshTTL || c.Database == "" || c.User == "" ||
		(c.DBTLS != "true" && c.DBTLS != "false") || value("ROOM_CODE_LENGTH", "6") != "6" || value("MAX_ROOM_PLAYERS", "4") != "4" {
		return c, fmt.Errorf("invalid game, session or database configuration")
	}
	if c.Env == "production" && (len(c.Password) < 16 || c.User == "root" ||
		strings.Contains(strings.ToLower(c.Password), "change") || (c.MetricsToken != "" && len(c.MetricsToken) < 32)) {
		return c, fmt.Errorf("production credentials do not meet minimum requirements")
	}
	return c, nil
}
