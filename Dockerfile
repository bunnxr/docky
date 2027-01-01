# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund && node node_modules/esbuild/install.js
COPY web/ ./
RUN node build.mjs

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS app
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd cmd
COPY internal internal
COPY web/embed.go web/
COPY --from=web /web/dist web/dist
ARG TARGETOS TARGETARCH VERSION=dev
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-s -w -X main.version=$VERSION" -o /docky ./cmd/docky

# Docky runs Compose itself. The checksum is the one Docker publishes next to the file.
FROM --platform=$BUILDPLATFORM alpine:3.25 AS compose
ARG TARGETARCH COMPOSE=v5.8.1
RUN case $TARGETARCH in amd64) a=x86_64 ;; arm64) a=aarch64 ;; *) exit 1 ;; esac \
  && u=https://github.com/docker/compose/releases/download/$COMPOSE \
  && wget -q "$u/docker-compose-linux-$a" "$u/docker-compose-linux-$a.sha256" \
  && sha256sum -c "docker-compose-linux-$a.sha256" \
  && install -m 755 "docker-compose-linux-$a" /docker-compose

FROM alpine:3.25
COPY --from=compose /docker-compose /usr/local/bin/docker-compose
COPY --from=app /docky /usr/local/bin/docky
VOLUME /data
ENTRYPOINT ["docky"]
