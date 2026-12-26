FROM golang:1.26-bookworm AS wasm
WORKDIR /src
COPY go.mod ./
COPY cmd/president ./cmd/president
COPY internal/president ./internal/president
RUN mkdir /offline && cp /usr/local/go/lib/wasm/wasm_exec.js /offline/ && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o /offline/president.wasm ./cmd/president

FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
COPY --from=wasm /offline ./src/generated
RUN npm run typecheck && npx vite build

FROM golang:1.26-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /web/embed/dist ./frontend/embed/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/omi ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/omi /omi
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/omi"]
