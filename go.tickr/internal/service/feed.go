package service

import (
	"maps"
	"math"
	"slices"

	"tickr/internal/config"
	"tickr/internal/model"
)

const (
	startPrice = 6_400_000
	priceStep  = 50
	bookLevels = 20
)

// Feed makes the market: trades and the order book.
type Feed struct {
	seed      uint32
	fairPrice float64
	activity  float64 // drifts between quiet (1.2) and busy (4), so volume varies over time
	tradeID   int64
	bookSeq   int64
	bids      map[int64]int64 // price -> quantity
	asks      map[int64]int64
}

func NewFeed(seed int) *Feed {
	return &Feed{
		seed:      uint32(seed),
		fairPrice: startPrice,
		activity:  2,
		bids:      map[int64]int64{},
		asks:      map[int64]int64{},
	}
}

// Small seeded random generator (mulberry32). Same seed = same market every run.
func (f *Feed) random() float64 {
	f.seed += 0x6d2b79f5
	t := f.seed
	t = (t ^ (t >> 15)) * (1 | t)
	t = (t + (t^(t>>7))*(61|t)) ^ t
	return float64(t^(t>>14)) / (1 << 32)
}

// Small sizes are common, large ones are rare.
func (f *Feed) randomQty(max float64) int64 {
	r := f.random()
	return 1 + int64(r*r*r*max)
}

func (f *Feed) levels(side string) map[int64]int64 {
	if side == "bid" {
		return f.bids
	}
	return f.asks
}

func (f *Feed) setLevel(update *model.BookUpdate, side string, price, qty int64) {
	if qty > 0 {
		f.levels(side)[price] = qty
	} else {
		delete(f.levels(side), price)
	}
	update.Changes = append(update.Changes, model.BookChange{Side: side, Price: price, Qty: qty})
}

// Moves the book so it surrounds the fair price, and changes one size on each side.
func (f *Feed) moveBook(update *model.BookUpdate) {
	bestBid := int64(f.fairPrice/priceStep) * priceStep
	f.moveSide(update, "bid", bestBid-(bookLevels-1)*priceStep, bestBid)
	f.moveSide(update, "ask", bestBid+priceStep, bestBid+bookLevels*priceStep)
}

func (f *Feed) moveSide(update *model.BookUpdate, side string, from, to int64) {
	levels := f.levels(side)
	for price := range levels {
		if price < from || price > to {
			f.setLevel(update, side, price, 0)
		}
	}
	for price := from; price <= to; price += priceStep {
		if _, exists := levels[price]; !exists {
			f.setLevel(update, side, price, f.randomQty(30_000))
		}
	}
	changed := from + int64(f.random()*bookLevels)*priceStep
	f.setLevel(update, side, changed, f.randomQty(30_000))
}

// A buyer takes from the lowest ask, a seller takes from the highest bid.
func (f *Feed) makeTrade(update *model.BookUpdate, time int64) model.Trade {
	var side, bookSide string
	var price int64
	if f.random() < 0.5 {
		side, bookSide = "buy", "ask"
		price = slices.Min(slices.Collect(maps.Keys(f.asks)))
	} else {
		side, bookSide = "sell", "bid"
		price = slices.Max(slices.Collect(maps.Keys(f.bids)))
	}
	available := f.levels(bookSide)[price]
	qty := min(f.randomQty(8_000), available)

	f.setLevel(update, bookSide, price, available-qty)
	f.tradeID++
	return model.Trade{ID: f.tradeID, Time: time, Price: price, Qty: qty, Side: side}
}

// Step moves the market once: the price drifts, the book follows, some trades happen.
func (f *Feed) Step(time int64) ([]model.Trade, model.BookUpdate) {
	update := model.BookUpdate{Type: "book"}

	// float64(...) stops Go from joining the multiply and add into one operation,
	// which would round differently from the Node and Python versions.
	drift := float64((f.random() + f.random() + f.random() - 1.5) * 0.00004)
	f.fairPrice *= 1 + drift
	f.moveBook(&update)

	change := float64((f.random() - 0.5) * 0.06)
	f.activity = math.Min(4, math.Max(1.2, f.activity+change))

	trades := make([]model.Trade, int(f.random()*f.activity))
	for i := range trades {
		trades[i] = f.makeTrade(&update, time)
	}

	f.bookSeq++
	update.Seq = f.bookSeq
	return trades, update
}

func (f *Feed) generator() model.Generator {
	return model.Generator{Seed: f.seed, FairPrice: f.fairPrice, Activity: f.activity}
}

func (f *Feed) setGenerator(generator model.Generator) {
	f.seed = generator.Seed
	f.fairPrice = generator.FairPrice
	f.activity = generator.Activity
}

func (f *Feed) loadState(state model.LogMessage) {
	f.setGenerator(state.Generator)
	f.tradeID = state.TradeID
	f.bookSeq = state.Snapshot.Seq
	clear(f.bids)
	clear(f.asks)
	for _, level := range state.Snapshot.Bids {
		f.bids[level[0]] = level[1]
	}
	for _, level := range state.Snapshot.Asks {
		f.asks[level[0]] = level[1]
	}
}

// Repeats a step made by the engine.
func (f *Feed) applyStep(step model.LogMessage) {
	f.setGenerator(step.Generator)
	if len(step.Trades) > 0 {
		f.tradeID = step.Trades[len(step.Trades)-1].ID
	}
	f.bookSeq = step.Update.Seq
	for _, change := range step.Update.Changes {
		f.setLevel(&model.BookUpdate{}, change.Side, change.Price, change.Qty)
	}
}

func (f *Feed) Snapshot() model.BookSnapshot {
	snapshot := model.BookSnapshot{Symbol: config.Symbol, Seq: f.bookSeq, Bids: []model.PriceLevel{}, Asks: []model.PriceLevel{}}
	for _, price := range slices.Backward(slices.Sorted(maps.Keys(f.bids))) {
		snapshot.Bids = append(snapshot.Bids, model.PriceLevel{price, f.bids[price]})
	}
	for _, price := range slices.Sorted(maps.Keys(f.asks)) {
		snapshot.Asks = append(snapshot.Asks, model.PriceLevel{price, f.asks[price]})
	}
	return snapshot
}
