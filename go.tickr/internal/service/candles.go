package service

import (
	"slices"

	"tickr/internal/config"
	"tickr/internal/model"
)

// Candles turns every trade into OHLCV candles, whatever tier the clients are on.
type Candles struct {
	lists  map[string][]model.Candle // interval -> candles, oldest first
	recent []model.Trade             // newest last
}

func NewCandles() *Candles {
	lists := map[string][]model.Candle{}
	for interval := range config.Intervals {
		lists[interval] = []model.Candle{}
	}
	return &Candles{lists: lists}
}

func (c *Candles) Add(trade model.Trade) {
	c.recent = append(c.recent, trade)
	if len(c.recent) > config.MaxTrades {
		c.recent = c.recent[1:]
	}

	for interval, length := range config.Intervals {
		list := c.lists[interval]
		time := trade.Time / length * length
		if len(list) > 0 {
			// If the server clock steps back, the trade joins the newest candle instead of reopening an old one.
			time = max(time, list[len(list)-1].Time)
		}

		if len(list) > 0 && list[len(list)-1].Time == time {
			last := &list[len(list)-1]
			last.High = max(last.High, trade.Price)
			last.Low = min(last.Low, trade.Price)
			last.Close = trade.Price
			last.Volume += trade.Qty
			last.LastTradeID = trade.ID
			continue
		}

		list = append(list, model.Candle{
			Time: time, Open: trade.Price, High: trade.Price, Low: trade.Price, Close: trade.Price,
			Volume: trade.Qty, LastTradeID: trade.ID,
		})
		if len(list) > config.MaxCandles {
			list = list[1:]
		}
		c.lists[interval] = list
	}
}

// The results below are copies, so they stay safe to read after new trades arrive.

func (c *Candles) From(interval string, time int64) []model.Candle {
	result := []model.Candle{}
	for _, candle := range slices.Backward(c.lists[interval]) {
		if candle.Time < time {
			break
		}
		result = append(result, candle)
	}
	slices.Reverse(result)
	return result
}

func (c *Candles) TradesAfter(id int64) []model.Trade {
	result := []model.Trade{}
	for _, trade := range c.recent {
		if trade.ID > id {
			result = append(result, trade)
		}
	}
	return result
}

func (c *Candles) loadState(state model.LogMessage) {
	c.lists = state.Candles
	c.recent = state.Trades
}

// DayStats covers the last 24 hours, built from the 5m candles.
func (c *Candles) DayStats() *model.DayStats {
	day := c.lists["5m"]
	if len(day) == 0 {
		return nil
	}
	day = day[max(0, len(day)-288):]
	stats := &model.DayStats{Open: day[0].Open, High: day[0].High, Low: day[0].Low}
	for _, candle := range day {
		stats.High = max(stats.High, candle.High)
		stats.Low = min(stats.Low, candle.Low)
		stats.Volume += candle.Volume
	}
	return stats
}
