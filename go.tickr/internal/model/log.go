package model

// Generator is everything the feed needs to continue exactly where it stopped.
type Generator struct {
	Seed      uint32  `json:"seed"`
	FairPrice float64 `json:"fairPrice"`
	Activity  float64 `json:"activity"`
}

// LogMessage is one entry in Kafka. Type "step" has Book, "state" has Snapshot, Candles and TradeID.
// Every backend writes and reads the same format.
type LogMessage struct {
	Type      string              `json:"type"`
	Generator Generator           `json:"generator"`
	Trades    []Trade             `json:"trades"`
	Update    *BookUpdate         `json:"update,omitempty"`
	TradeID   int64               `json:"tradeId"`
	Snapshot  *BookSnapshot       `json:"snapshot,omitempty"`
	Candles   map[string][]Candle `json:"candles,omitempty"`
}
