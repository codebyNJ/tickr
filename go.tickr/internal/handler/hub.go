package handler

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"tickr/internal/config"
	"tickr/internal/model"
	"tickr/internal/service"
)

const (
	maxMessageBytes = 4096
	maxWaitingSteps = 100 // 10 seconds of updates
	heartbeat       = 30 * time.Second
)

// One market step, already encoded once for everyone.
type marketStep struct {
	number int
	book   []byte
}

// Hub keeps the list of connected clients and hands every market step to each of them.
type Hub struct {
	market  *service.Market
	mu      sync.Mutex
	clients map[*client]struct{}
	steps   int
}

func NewHub(market *service.Market) *Hub {
	return &Hub{market: market, clients: map[*client]struct{}{}}
}

// Connect runs one client. It uses three goroutines: one reads messages, one checks that
// the browser is still there, and run() owns all of the client's state and does the writing.
func (h *Hub) Connect(w http.ResponseWriter, r *http.Request) {
	socket, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{"*"}})
	if err != nil {
		return
	}
	defer socket.CloseNow()
	socket.SetReadLimit(maxMessageBytes)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	c := newClient(h.market, socket, cancel)

	if !h.add(c) {
		socket.Close(websocket.StatusTryAgainLater, "Server is full")
		return
	}
	defer func() {
		h.mu.Lock()
		delete(h.clients, c)
		h.mu.Unlock()
	}()

	go c.read(ctx)
	go c.checkAlive(ctx)
	c.run(ctx)
}

func (h *Hub) add(c *client) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= config.MaxClients {
		return false
	}
	h.clients[c] = struct{}{}
	return true
}

// Broadcast never waits for a slow client. If a client's queue is full it is dropped,
// and it reconnects and starts from a fresh snapshot.
func (h *Hub) Broadcast(update model.BookUpdate) {
	book, err := json.Marshal(update)
	if err != nil {
		log.Printf("book update not sent: %v", err)
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	h.steps++
	for c := range h.clients {
		select {
		case c.steps <- marketStep{number: h.steps, book: book}:
		default:
			c.stop()
		}
	}
}
