package service

import "tickr/internal/config"

const automatic = -1

// TierState decides one connection's tier. Level is an index into config.Tiers (0 = best).
type TierState struct {
	Level        int
	forced       int
	badReports   int
	goodReports  int
	lastReportAt int64
}

type TierInfo struct {
	Type             string  `json:"type"`
	Tier             string  `json:"tier"`
	AutomaticTier    string  `json:"automaticTier"`
	IsForced         bool    `json:"isForced"`
	UpdatesPerSecond float64 `json:"updatesPerSecond"`
}

func NewTierState(now int64) *TierState {
	return &TierState{forced: automatic, lastReportAt: now}
}

func (t *TierState) moveTo(level int) {
	t.Level = level
	t.badReports = 0
	t.goodReports = 0
}

func fits(latency, jitter float64, tier config.Tier, margin float64) bool {
	return latency <= tier.MaxLatency*margin && jitter <= tier.MaxJitter*margin
}

// AddReport moves the tier only when several reports in a row agree, one tier at a time.
// A report between "good enough to stay" and "good enough to step up" resets both counts.
func (t *TierState) AddReport(latency, jitter float64, now int64) {
	t.lastReportAt = now

	if fits(latency, jitter, config.Tiers[t.Level], 1) {
		t.badReports = 0
	} else {
		t.badReports++
	}
	if t.Level > 0 && fits(latency, jitter, config.Tiers[t.Level-1], config.StepUpMargin) {
		t.goodReports++
	} else {
		t.goodReports = 0
	}

	if t.badReports >= config.BadReportsToStepDown {
		t.moveTo(t.Level + 1)
	} else if t.goodReports >= config.GoodReportsToStepUp {
		t.moveTo(t.Level - 1)
	}
}

// CheckMissingReports treats silence as bad news and moves the connection down.
func (t *TierState) CheckMissingReports(now int64) {
	if now-t.lastReportAt < config.ReportTimeoutMs {
		return
	}
	t.lastReportAt = now
	t.moveTo(min(t.Level+1, len(config.Tiers)-1))
}

// Force pins the tier. An empty name returns to automatic.
// It returns false for a tier that does not exist.
func (t *TierState) Force(name string) bool {
	if name == "" {
		t.forced = automatic
		return true
	}
	for i, tier := range config.Tiers {
		if tier.Name == name {
			t.forced = i
			return true
		}
	}
	return false
}

// Active is the tier in use. The automatic level keeps running underneath a forced one.
func (t *TierState) Active() config.Tier {
	if t.forced != automatic {
		return config.Tiers[t.forced]
	}
	return config.Tiers[t.Level]
}

func (t *TierState) Describe() TierInfo {
	active := t.Active()
	return TierInfo{
		Type:             "tier",
		Tier:             active.Name,
		AutomaticTier:    config.Tiers[t.Level].Name,
		IsForced:         t.forced != automatic,
		UpdatesPerSecond: 1000 / float64(active.EverySteps*config.StepMs),
	}
}
