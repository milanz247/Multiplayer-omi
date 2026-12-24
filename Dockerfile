FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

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
