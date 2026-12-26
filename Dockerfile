FROM golang:1.26-bookworm AS wasm
WORKDIR /src
COPY go.mod ./
COPY cmd/higanna ./cmd/higanna
COPY internal/higanna ./internal/higanna
COPY internal/extra ./internal/extra
RUN mkdir /offline && cp /usr/local/go/lib/wasm/wasm_exec.js /offline/ && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o /offline/higanna.wasm ./cmd/higanna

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
