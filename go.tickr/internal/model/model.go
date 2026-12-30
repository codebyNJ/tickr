package model

import "encoding/json"

// Prices are whole cents. Quantities are whole 0.0001 BTC units. Times are UTC milliseconds.

type Trade struct {
	ID    int64  `json:"id"`
	Time  int64  `json:"time"`
	Price int64  `json:"price"`
	Qty   int64  `json:"qty"`
	Side  string `json:"side"`
}

type Candle struct {
	Time        int64 `json:"time"`
	Open        int64 `json:"open"`
	High        int64 `json:"high"`
	Low         int64 `json:"low"`
	Close       int64 `json:"close"`
	Volume      int64 `json:"volume"`
	LastTradeID int64 `json:"lastTradeId"`
}

type DayStats struct {
	Open   int64 `json:"open"`
	High   int64 `json:"high"`
	Low    int64 `json:"low"`
	Volume int64 `json:"volume"`
}

type PriceLevel [2]int64 // price, quantity

type BookSnapshot struct {
	Symbol string       `json:"symbol"`
	Seq    int64        `json:"seq"`
	Bids   []PriceLevel `json:"bids"`
	Asks   []PriceLevel `json:"asks"`
}

// Sent as [side, price, qty] to keep messages small. A quantity of 0 removes the price.
type BookChange struct {
	Side  string
	Price int64
	Qty   int64
}

func (c BookChange) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{c.Side, c.Price, c.Qty})
}

func (c *BookChange) UnmarshalJSON(raw []byte) error {
	return json.Unmarshal(raw, &[]any{&c.Side, &c.Price, &c.Qty})
}

type BookUpdate struct {
	Type    string       `json:"type"`
	Seq     int64        `json:"seq"`
	Changes []BookChange `json:"changes"`
}
