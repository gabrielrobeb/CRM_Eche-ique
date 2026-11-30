FROM golang:1.27.4-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /bridge .

FROM alpine:3.23
RUN apk add --no-cache ca-certificates && addgroup -S bridge && adduser -S -G bridge bridge && mkdir /data && chown bridge:bridge /data
COPY --from=build /bridge /usr/local/bin/bridge
USER bridge
ENV WHATSMEOW_DATA_DIR=/data WHATSMEOW_LISTEN=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["bridge"]
