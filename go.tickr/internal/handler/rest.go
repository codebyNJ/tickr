package handler

import (
	"encoding/json"
	"net/http"

	"tickr/internal/config"
	"tickr/internal/service"
)

func NewRouter(market *service.Market, hub *Hub) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /api/v1/market/book", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, market.Book())
	})

	mux.HandleFunc("GET /api/v1/market/candles", func(w http.ResponseWriter, r *http.Request) {
		interval := r.URL.Query().Get("interval")
		if _, exists := config.Intervals[interval]; !exists {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "interval must be one of: 10s, 1m, 5m"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"symbol": config.Symbol, "interval": interval, "candles": market.History(interval),
		})
	})

	mux.HandleFunc("GET /ws", hub.Connect)
	return mux
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Access-Control-Allow-Origin", config.CorsOrigin)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}
