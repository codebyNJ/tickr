FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -o /tickr ./cmd/tickr

FROM alpine:3.22
COPY --from=build /tickr /usr/local/bin/tickr
USER nobody
EXPOSE 4100
CMD ["tickr"]
