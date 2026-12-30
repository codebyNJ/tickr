package service

import (
	"context"
	"log"
	"time"

	"tickr/internal/config"
	"tickr/internal/model"
)

// The market can be split in two: one engine moves it and writes every step to Kafka,
// and any number of servers read those steps and serve browsers.

func (m *Market) StateMessage() model.LogMessage {
	m.mu.RLock()
	defer m.mu.RUnlock()
	snapshot := m.feed.Snapshot()
	return model.LogMessage{
		Type: "state", Generator: m.feed.generator(), TradeID: m.feed.tradeID,
		Snapshot: &snapshot, Candles: m.candles.lists, Trades: m.candles.TradesAfter(0),
	}
}

func (m *Market) StepMessage(time int64) model.LogMessage {
	trades, update := m.step(time)
	return model.LogMessage{Type: "step", Generator: m.feed.generator(), Trades: trades, Update: &update}
}

// Apply takes one message from the log. It returns nil if there is nothing new:
// Kafka may deliver a message twice, and steps before the first state cannot be used.
func (m *Market) Apply(message model.LogMessage) *model.BookUpdate {
	m.mu.Lock()
	defer m.mu.Unlock()

	if message.Type == "state" {
		if !m.isLoaded {
			m.feed.loadState(message)
			m.candles.loadState(message)
			m.isLoaded = true
		}
		return nil
	}
	if !m.isLoaded || message.Update.Seq <= m.feed.bookSeq {
		return nil
	}
	m.feed.applyStep(message)
	for _, trade := range message.Trades {
		m.candles.Add(trade)
	}
	return message.Update
}

// RunEngine continues the stored market, or starts a new one. Only one engine may run per symbol.
// It waits for Kafka to store each step before making the next one, so browsers never see
// something that could be lost.
func RunEngine(ctx context.Context, market *Market) error {
	if err := replay(ctx, market); err != nil {
		return err
	}
	if market.isLoaded {
		log.Printf("Engine continues after step %d", market.Book().Seq)
	} else {
		market.BuildHistory()
		log.Print("Engine starts a new market")
	}

	writer := newWriter()
	defer writer.Close()
	ticker := time.NewTicker(config.StepMs * time.Millisecond)
	defer ticker.Stop()
	for i := 0; ; i++ {
		if i%config.StepsBetweenStates == 0 {
			if err := appendLog(ctx, writer, market.StateMessage()); err != nil {
				return err
			}
		}
		if err := appendLog(ctx, writer, market.StepMessage(time.Now().UnixMilli())); err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

// replay reads what is already stored, then stops.
func replay(ctx context.Context, market *Market) error {
	low, high, err := openLog(ctx)
	if err != nil || low == high {
		return err
	}
	reader, err := newReader(low, high)
	if err != nil {
		return err
	}
	defer reader.Close()
	for {
		message, offset, err := readLog(ctx, reader)
		if err != nil {
			return err
		}
		market.Apply(message)
		if offset >= high-1 {
			return nil
		}
	}
}

// FollowEngine returns once the market is loaded, so the server never answers with an empty one.
// After that it keeps following in the background.
func FollowEngine(ctx context.Context, market *Market, onStep func(model.BookUpdate)) error {
	low, high, err := openLog(ctx)
	if err != nil {
		return err
	}
	reader, err := newReader(low, high)
	if err != nil {
		return err
	}

	next := func() error {
		message, _, err := readLog(ctx, reader)
		if err != nil {
			return err
		}
		if update := market.Apply(message); update != nil {
			onStep(*update)
		}
		return nil
	}
	for !market.isLoaded {
		if err := next(); err != nil {
			return err
		}
	}
	go func() {
		defer reader.Close()
		for {
			if err := next(); err != nil {
				if ctx.Err() == nil {
					log.Fatal(err) // Docker starts the process again and it continues from the log
				}
				return
			}
		}
	}()
	return nil
}
