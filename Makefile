.PHONY: fmt vet test race integration up
fmt:
	go fmt ./...
vet:
	go vet ./...
test:
	go test ./...
race:
	go test -race ./...
integration:
	$(MAKE) profile
	test -n "$$OMI_TEST_MYSQL_DSN"
	go test -race -v -count=1 -timeout=10m ./internal/server -run '^TestMySQL'
	if [ "$$GITHUB_ACTIONS" = true ]; then bash scripts/socket-load.sh; fi
up:
	docker compose up --build -d

.PHONY: frontend-install dev backend-dev frontend-test frontend-build build run
frontend-install:
	npm --prefix frontend ci
dev:
	npm --prefix frontend run dev
backend-dev:
	go run ./cmd/server
frontend-test:
	npm --prefix frontend run test
frontend-build:
	npm --prefix frontend run build
build: frontend-build
	mkdir -p bin
	go build -trimpath -o bin/omi ./cmd/server
run:
	./bin/omi

.PHONY: profile
profile:
	bash scripts/profile.sh
