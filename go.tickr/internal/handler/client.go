package handler

import (
	"context"
	"encoding/json"
	"time"

	"github.com/coder/websocket"

	"tickr/internal/config"
	"tickr/internal/model"
	"tickr/internal/service"
)

// client is one connection. Only run() touches its state, so it needs no lock:
// the other goroutines talk to it through channels.
type client struct {
	market *service.Market
	socket *websocket.Conn
	stop   context.CancelFunc

	steps    chan marketStep
	messages chan []byte
	pongs    chan json.RawMessage

	tier               *service.TierState
	lastTierSent       service.TierInfo
	interval           string
	lastTradeID        int64
	lastCandleTime     int64
	skipNextBookUpdate bool
	pongDelay          time.Duration
	countingSince      time.Time
	messageCount       int
}

type clientMessage struct {
	Type     string          `json:"type"`
	ID       json.RawMessage `json:"id"`
	Interval string          `json:"interval"`
	Latency  *float64        `json:"latency"`
	Jitter   *float64        `json:"jitter"`
	Tier     string          `json:"tier"`
	Action   string          `json:"action"`
	Ms       float64         `json:"ms"`
}

type pongMessage struct {
	Type string          `json:"type"`
	ID   json.RawMessage `json:"id"`
}

type errorMessage struct {
	Type  string `json:"type"`
	Error string `json:"error"`
}

type chartMessage struct {
	Type     string          `json:"type"`
	Interval string          `json:"interval"`
	Candles  []model.Candle  `json:"candles,omitempty"`
	Trades   []model.Trade   `json:"trades"`
	Stats    *model.DayStats `json:"stats"`
}

func newClient(market *service.Market, socket *websocket.Conn, stop context.CancelFunc) *client {
	return &client{
		market:   market,
		socket:   socket,
		stop:     stop,
		steps:    make(chan marketStep, maxWaitingSteps),
		messages: make(chan []byte),
		pongs:    make(chan json.RawMessage),
		tier:     service.NewTierState(time.Now().UnixMilli()),
	}
}

func (c *client) read(ctx context.Context) {
	defer c.stop()
	for {
		_, raw, err := c.socket.Read(ctx)
		if err != nil {
			return
		}
		select {
		case c.messages <- raw:
		case <-ctx.Done():
			return
		}
	}
}

// Drops connections that died without closing. Browsers answer these pings by themselves.
func (c *client) checkAlive(ctx context.Context) {
	defer c.stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(heartbeat):
		}
		pingCtx, cancel := context.WithTimeout(ctx, heartbeat)
		err := c.socket.Ping(pingCtx)
		cancel()
		if err != nil {
			return
		}
	}
}

func (c *client) run(ctx context.Context) {
	c.sendTierIfChanged(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case raw := <-c.messages:
			c.handleMessage(ctx, raw)
		case id := <-c.pongs:
			c.send(ctx, pongMessage{Type: "pong", ID: id})
		case step := <-c.steps:
			c.handleStep(ctx, step)
		}
	}
}

func (c *client) handleStep(ctx context.Context, step marketStep) {
	if c.skipNextBookUpdate {
		c.skipNextBookUpdate = false
	} else {
		c.write(ctx, step.book)
	}

	c.tier.CheckMissingReports(time.Now().UnixMilli())
	c.sendTierIfChanged(ctx)

	if c.interval != "" && step.number%c.tier.Active().EverySteps == 0 {
		c.sendChart(ctx)
	}
}

func (c *client) isSendingTooMuch() bool {
	if time.Since(c.countingSince) >= time.Second {
		c.countingSince = time.Now()
		c.messageCount = 0
	}
	c.messageCount++
	return c.messageCount > config.MaxMessagesPerSecond
}

func (c *client) handleMessage(ctx context.Context, raw []byte) {
	if c.isSendingTooMuch() {
		c.socket.Close(websocket.StatusPolicyViolation, "Too many messages")
		c.stop()
		return
	}

	var message clientMessage
	if err := json.Unmarshal(raw, &message); err != nil {
		c.sendError(ctx, "Message is not valid JSON")
		return
	}

	switch message.Type {
	case "subscribe":
		if _, exists := config.Intervals[message.Interval]; !exists {
			c.sendError(ctx, "Unknown interval")
			return
		}
		c.subscribe(ctx, message.Interval)

	case "ping":
		if c.pongDelay == 0 {
			c.send(ctx, pongMessage{Type: "pong", ID: message.ID})
			return
		}
		time.AfterFunc(c.pongDelay, func() {
			select {
			case c.pongs <- message.ID:
			case <-ctx.Done():
			}
		})

	case "report":
		if message.Latency == nil || message.Jitter == nil || *message.Latency < 0 || *message.Jitter < 0 {
			c.sendError(ctx, "latency and jitter must be numbers")
			return
		}
		c.tier.AddReport(*message.Latency, *message.Jitter, time.Now().UnixMilli())
		c.sendTierIfChanged(ctx)

	case "forceTier":
		if !c.tier.Force(message.Tier) {
			c.sendError(ctx, "Unknown tier")
			return
		}
		c.sendTierIfChanged(ctx)

	case "debug":
		c.runDebugAction(ctx, message)

	default:
		c.sendError(ctx, "Unknown message type")
	}
}

// Debug actions only touch the connection that asked for them.
func (c *client) runDebugAction(ctx context.Context, message clientMessage) {
	switch message.Action {
	case "skipBookUpdate":
		c.skipNextBookUpdate = true
	case "sendMalformed":
		c.write(ctx, []byte(`{"type":"chart","candles":[{"time":"oops"`))
	case "disconnect":
		c.stop()
	case "delayPongs":
		c.pongDelay = time.Duration(min(max(message.Ms, 0), 5000)) * time.Millisecond
	default:
		c.sendError(ctx, "Unknown debug action")
	}
}

func (c *client) subscribe(ctx context.Context, interval string) {
	chart := c.market.ChartSince(interval, 0, 0)
	c.interval = interval
	c.remember(chart)
	c.send(ctx, chartMessage{Type: "subscribed", Interval: interval, Trades: chart.Trades, Stats: chart.Stats})
}

// Sends every candle touched since the last update. If a candle closed in between,
// its final values go out together with the new one, so slow tiers lose nothing.
func (c *client) sendChart(ctx context.Context) {
	chart := c.market.ChartSince(c.interval, c.lastTradeID, c.lastCandleTime)
	if len(chart.Trades) == 0 {
		return
	}
	c.remember(chart)
	c.send(ctx, chartMessage{
		Type: "chart", Interval: c.interval, Candles: chart.Candles, Trades: chart.Trades, Stats: chart.Stats,
	})
}

func (c *client) remember(chart service.Chart) {
	if len(chart.Trades) > 0 {
		c.lastTradeID = chart.Trades[len(chart.Trades)-1].ID
	}
	if len(chart.Candles) > 0 {
		c.lastCandleTime = chart.Candles[len(chart.Candles)-1].Time
	} else {
		c.lastCandleTime = 0
	}
}

// Tells the client about its tier, but only when something changed.
func (c *client) sendTierIfChanged(ctx context.Context) {
	info := c.tier.Describe()
	if info != c.lastTierSent {
		c.lastTierSent = info
		c.send(ctx, info)
	}
}

func (c *client) sendError(ctx context.Context, text string) {
	c.send(ctx, errorMessage{Type: "error", Error: text})
}

func (c *client) send(ctx context.Context, message any) {
	raw, err := json.Marshal(message)
	if err != nil {
		c.stop()
		return
	}
	c.write(ctx, raw)
}

func (c *client) write(ctx context.Context, raw []byte) {
	if err := c.socket.Write(ctx, websocket.MessageText, raw); err != nil {
		c.stop()
	}
}
