package tests

import (
	"encoding/json"
	"slices"
	"testing"

	"tickr/internal/model"
	"tickr/internal/service"
)

const start = 1_800_000_000_000

func sendReports(state *service.TierState, latency float64, count int) {
	for range count {
		state.AddReport(latency, 5, start)
	}
}

func expectTier(t *testing.T, state *service.TierState, want string) {
	t.Helper()
	if got := state.Active().Name; got != want {
		t.Fatalf("tier is %s, want %s", got, want)
	}
}

func TestTierStepsDownOnlyAfterThreeBadReportsInARow(t *testing.T) {
	state := service.NewTierState(start)
	sendReports(state, 300, 2)
	sendReports(state, 20, 1)
	sendReports(state, 300, 2)
	expectTier(t, state, "full")
	sendReports(state, 300, 1)
	expectTier(t, state, "degraded")
}

func TestTierStepsUpOnlyAfterFiveClearlyGoodReports(t *testing.T) {
	state := service.NewTierState(start)
	sendReports(state, 300, 3)
	sendReports(state, 140, 20) // under the 150 ms limit, but not by enough
	expectTier(t, state, "degraded")
	sendReports(state, 20, 4)
	expectTier(t, state, "degraded")
	sendReports(state, 20, 1)
	expectTier(t, state, "full")
}

func TestMissingReportsStepTheTierDownEveryFiveSeconds(t *testing.T) {
	state := service.NewTierState(start)
	state.CheckMissingReports(start + 4999)
	expectTier(t, state, "full")
	state.CheckMissingReports(start + 5000)
	expectTier(t, state, "degraded")
	state.CheckMissingReports(start + 10_000)
	expectTier(t, state, "minimal")
}

func TestForcedTierHidesTheAutomaticOne(t *testing.T) {
	state := service.NewTierState(start)
	state.Force("minimal")
	expectTier(t, state, "minimal")
	if state.Force("turbo") {
		t.Fatal("an unknown tier was accepted")
	}
	expectTier(t, state, "minimal")
	state.Force("")
	expectTier(t, state, "full")
}

func TestCandlesAddUpEvenWhenTheClockStepsBack(t *testing.T) {
	candles := service.NewCandles()
	candles.Add(model.Trade{ID: 1, Time: start + 60_100, Price: 100, Qty: 1})
	candles.Add(model.Trade{ID: 2, Time: start + 60_200, Price: 130, Qty: 2})
	candles.Add(model.Trade{ID: 3, Time: start + 59_900, Price: 90, Qty: 3}) // clock stepped back over the minute
	candles.Add(model.Trade{ID: 4, Time: start + 60_300, Price: 110, Qty: 4})

	got := candles.From("1m", 0)
	want := []model.Candle{{Time: start + 60_000, Open: 100, High: 130, Low: 90, Close: 110, Volume: 10, LastTradeID: 4}}
	if !slices.Equal(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestSeed42AlwaysMakesTheSameMarketInEveryLanguage(t *testing.T) {
	feed := service.NewFeed(42)
	var last model.Trade
	for range 10_000 {
		if trades, _ := feed.Step(start); len(trades) > 0 {
			last = trades[len(trades)-1]
		}
	}
	want := model.Trade{ID: 5897, Time: start, Price: 6411100, Qty: 1388, Side: "buy"}
	if last != want {
		t.Fatalf("got %+v, want %+v", last, want)
	}
}

func TestServerRebuildsTheSameMarketFromTheLog(t *testing.T) {
	send := func(message model.LogMessage) (received model.LogMessage) {
		raw, _ := json.Marshal(message)
		if err := json.Unmarshal(raw, &received); err != nil {
			t.Fatal(err)
		}
		return received
	}
	engine, server := service.NewMarket(), service.NewMarket()
	engine.StepMessage(start)

	if server.Apply(send(engine.StepMessage(start))) != nil {
		t.Fatal("a step was used before the state")
	}
	server.Apply(send(engine.StateMessage()))
	var last model.LogMessage
	for i := range int64(700) {
		last = send(engine.StepMessage(start + i*100))
		server.Apply(last)
	}
	if server.Apply(last) != nil {
		t.Fatal("a repeated step was used")
	}

	want, _ := json.Marshal(engine.StateMessage())
	got, _ := json.Marshal(server.StateMessage())
	if string(got) != string(want) {
		t.Fatal("the server's market is different from the engine's")
	}
}
