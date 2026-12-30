package main

import (
	"context"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"tickr/internal/config"
	"tickr/internal/handler"
	"tickr/internal/service"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	market := service.NewMarket()
	if config.Role == "engine" {
		if err := service.RunEngine(ctx, market); err != nil && ctx.Err() == nil {
			log.Fatal(err)
		}
		return
	}

	hub := handler.NewHub(market)
	if config.Role == "server" {
		if err := service.FollowEngine(ctx, market, hub.Broadcast); err != nil {
			log.Fatal(err)
		}
	} else {
		market.BuildHistory()
		go market.Run(ctx, hub.Broadcast)
	}

	server := &http.Server{
		Addr:              ":" + config.Port,
		Handler:           handler.NewRouter(market, hub),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		server.Close()
	}()

	log.Printf("REST       http://localhost:%s/api/v1/market", config.Port)
	log.Printf("WebSocket  ws://localhost:%s/ws", config.Port)
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
