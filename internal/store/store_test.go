package store

import (
	"strings"
	"testing"

	"omi/migrations"
)

func TestLegacyMigrationLedger(t *testing.T) {
	ledger:=map[string]bool{"001_core.sql":true,"002_duo_rooms.sql":true,"003_player_avatars.sql":true,"004_higanna_rooms.sql":true,"005_club.sql":true,"006_social.sql":true}
	entries, err:=migrations.FS.ReadDir(".")
	if err!=nil{t.Fatal(err)}
	covered:=0
	for _, file:=range entries{
		name:=file.Name()
		sql,err:=migrations.FS.ReadFile(name)
		if err!=nil || strings.Count(string(sql),"CREATE TABLE")>1{t.Fatal(name)}
		if alreadyApplied(nil,name){t.Fatal("fresh install skipped",name)}
		if alreadyApplied(ledger,name){
			covered++
			if name>="007"{t.Fatal("new migration hidden",name)}
		}
	}
	if covered!=18{t.Fatal("wrong baseline",covered)}
}
