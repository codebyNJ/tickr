package service

import (
	"context"
	"sync"
	"time"

	"tickr/internal/config"
	"tickr/internal/model"
)

// Market owns the feed and the candles. One goroutine moves it forward while many
// read from it, so every method takes the lock.
type Market struct {
	mu      sync.RWMutex
	feed    *Feed
	candles *Candles

	isLoaded bool // used only with Kafka: a saved state has been loaded
}

type Chart struct {
	Candles []model.Candle
	Trades  []model.Trade
	Stats   *model.DayStats
}

func NewMarket() *Market {
	return &Market{feed: NewFeed(config.Seed), candles: NewCandles()}
}

func (m *Market) step(time int64) ([]model.Trade, model.BookUpdate) {
	m.mu.Lock()
	defer m.mu.Unlock()
	trades, update := m.feed.Step(time)
	for _, trade := range trades {
		m.candles.Add(trade)
	}
	return trades, update
}

// BuildHistory uses the same generator and the same candle code as live data.
func (m *Market) BuildHistory() {
	now := time.Now().UnixMilli()
	steps := int64(config.HistoryHours) * 3_600_000 / config.StepMs
	for i := steps; i > 0; i-- {
		m.step(now - i*config.StepMs)
	}
}

// Run moves the market until the context ends.
func (m *Market) Run(ctx context.Context, onStep func(model.BookUpdate)) {
	ticker := time.NewTicker(config.StepMs * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, update := m.step(time.Now().UnixMilli())
			onStep(update)
		}
	}
}

func (m *Market) Book() model.BookSnapshot {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.feed.Snapshot()
}

func (m *Market) History(interval string) []model.Candle {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.candles.From(interval, 0)
}

// ChartSince returns everything that changed after the given trade and candle.
func (m *Market) ChartSince(interval string, tradeID, candleTime int64) Chart {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return Chart{
		Candles: m.candles.From(interval, candleTime),
		Trades:  m.candles.TradesAfter(tradeID),
		Stats:   m.candles.DayStats(),
	}
}
