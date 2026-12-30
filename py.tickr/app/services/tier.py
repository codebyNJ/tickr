from app import config
from app.config import TIERS, Tier


def fits(latency: float, jitter: float, tier: Tier, margin: float = 1) -> bool:
    return latency <= tier.max_latency * margin and jitter <= tier.max_jitter * margin


class TierState:
    """Decides one connection's tier. `level` is an index into TIERS (0 = best)."""

    def __init__(self, now: int):
        self.level = 0
        self.forced_level: int | None = None
        self.bad_reports = 0
        self.good_reports = 0
        self.last_report_at = now

    def move_to(self, level: int):
        self.level = level
        self.bad_reports = 0
        self.good_reports = 0

    def add_report(self, latency: float, jitter: float, now: int):
        """Several reports in a row must agree before the tier moves, one tier at a time.

        A report between "good enough to stay" and "good enough to step up" resets both counts.
        """
        self.last_report_at = now

        is_bad = not fits(latency, jitter, TIERS[self.level])
        is_good = self.level > 0 and fits(latency, jitter, TIERS[self.level - 1], config.STEP_UP_MARGIN)
        self.bad_reports = self.bad_reports + 1 if is_bad else 0
        self.good_reports = self.good_reports + 1 if is_good else 0

        if self.bad_reports >= config.BAD_REPORTS_TO_STEP_DOWN:
            self.move_to(self.level + 1)
        elif self.good_reports >= config.GOOD_REPORTS_TO_STEP_UP:
            self.move_to(self.level - 1)

    def check_missing_reports(self, now: int):
        """No news is bad news: silence moves the connection down."""
        if now - self.last_report_at < config.REPORT_TIMEOUT_MS:
            return
        self.last_report_at = now
        self.move_to(min(self.level + 1, len(TIERS) - 1))

    def force(self, name: str | None) -> bool:
        """Pins the tier. None returns to automatic. Returns False for a tier that does not exist."""
        level = next((i for i, tier in enumerate(TIERS) if tier.name == name), None)
        if level is None and name is not None:
            return False
        self.forced_level = level
        return True

    @property
    def active(self) -> Tier:
        """The automatic level keeps running underneath a forced one."""
        return TIERS[self.level if self.forced_level is None else self.forced_level]

    def describe(self) -> dict:
        return {
            "type": "tier",
            "tier": self.active.name,
            "automaticTier": TIERS[self.level].name,
            "isForced": self.forced_level is not None,
            "updatesPerSecond": 1000 / (self.active.every_steps * config.STEP_MS),
        }
