"""FSRS-5 (Free Spaced Repetition Scheduler) engine for Finna.

Implements the standard 19-parameter FSRS-5 memory model (Stability, Difficulty,
Retrievability) with:
  - 4-grade ratings: 1=Again, 2=Hard, 3=Good, 4=Easy
  - Boolean compatibility: correct=False -> 1 (Again), correct=True -> 3 (Good)
  - Smooth legacy Leitner seeding so existing cards keep their progress
  - Optional exam-date clamping so high-priority cards resurface before exam day
  - Backward-compatible box projections (1..4 for Vault, 1..5 for Review Queue)
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import math

# Official FSRS-5 default weights (19 parameters)
W: tuple[float, ...] = (
    0.40255,   # w0: initial stability for Again
    1.18385,   # w1: initial stability for Hard
    3.173,     # w2: initial stability for Good
    15.69105,  # w3: initial stability for Easy
    7.1949,    # w4: initial difficulty mean
    0.5345,    # w5: initial difficulty slope
    1.4604,    # w6: difficulty update delta
    0.0046,    # w7: mean reversion weight
    1.54575,   # w8: recall stability factor
    0.1192,    # w9: recall stability decay
    1.01925,   # w10: recall retrievability factor
    1.9395,    # w11: forget stability base
    0.11,      # w12: forget difficulty exponent
    0.29605,   # w13: forget stability exponent
    2.2698,    # w14: forget retrievability factor
    0.2315,    # w15: hard penalty
    2.9898,    # w16: easy bonus
    0.51655,   # w17: short-term stability factor
    0.6621,    # w18: short-term stability offset
)

FSRS_FACTOR = 19.0 / 81.0
FSRS_DECAY = -0.5
DEFAULT_RETENTION = 0.90
MIN_DIFFICULTY = 1.0
MAX_DIFFICULTY = 10.0
MIN_STABILITY = 0.25
MAX_INTERVAL_DAYS = 365

LEGACY_VAULT_BOX_STABILITY = {1: 1.0, 2: 3.0, 3: 7.0, 4: 14.0}
LEGACY_QUEUE_BOX_STABILITY = {1: 1.0, 2: 3.0, 3: 7.0, 4: 16.0, 5: 35.0}


@dataclass(frozen=True)
class FsrsCard:
    stability: float | None = None
    difficulty: float | None = None
    reps: int = 0
    lapses: int = 0
    state: str = "new"  # 'new' | 'learning' | 'review' | 'relearning'
    last_reviewed_at: datetime | None = None


@dataclass(frozen=True)
class FsrsResult:
    stability: float
    difficulty: float
    reps: int
    lapses: int
    state: str
    interval_days: int
    retrievability: float
    next_review_at: datetime
    vault_box: int   # 1..4 projection
    queue_box: int   # 1..5 projection


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def retrievability(elapsed_days: float, stability: float) -> float:
    """Power forgetting curve R(t, S) = (1 + (19/81) * t / S)^(-0.5)."""
    if stability <= 0:
        return 0.0
    if elapsed_days <= 0:
        return 1.0
    return (1.0 + FSRS_FACTOR * (elapsed_days / stability)) ** FSRS_DECAY


def _init_stability(rating: int) -> float:
    return max(MIN_STABILITY, W[rating - 1])


def _init_difficulty(rating: int) -> float:
    d0 = W[4] - math.exp(W[5] * (rating - 1)) + 1.0
    return _clamp(d0, MIN_DIFFICULTY, MAX_DIFFICULTY)


def _next_difficulty(d: float, rating: int) -> float:
    d0_easy = _init_difficulty(4)
    delta = -W[6] * (rating - 3)
    d_next = d + delta * ((10.0 - d) / 9.0)
    # Mean reversion toward D0(4)
    d_reverted = W[7] * d0_easy + (1.0 - W[7]) * d_next
    return _clamp(d_reverted, MIN_DIFFICULTY, MAX_DIFFICULTY)


def _short_term_stability(s: float, rating: int) -> float:
    return max(MIN_STABILITY, s * math.exp(W[17] * (rating - 3 + W[18])))


def _next_recall_stability(d: float, s: float, r: float, rating: int) -> float:
    hard_penalty = W[15] if rating == 2 else 1.0
    easy_bonus = W[16] if rating == 4 else 1.0
    inc = (
        math.exp(W[8])
        * (11.0 - d)
        * (s ** (-W[9]))
        * (math.exp((1.0 - r) * W[10]) - 1.0)
        * hard_penalty
        * easy_bonus
    )
    return max(MIN_STABILITY, s * (1.0 + inc))


def _next_forget_stability(d: float, s: float, r: float) -> float:
    s_new = (
        W[11]
        * (d ** (-W[12]))
        * (((s + 1.0) ** W[13]) - 1.0)
        * math.exp((1.0 - r) * W[14])
    )
    return _clamp(s_new, MIN_STABILITY, max(MIN_STABILITY, s))


def _next_interval(
    stability: float,
    target_retention: float = DEFAULT_RETENTION,
    exam_date: date | None = None,
    today: date | None = None,
) -> int:
    retention = _clamp(target_retention, 0.70, 0.97)
    # Tighten retention slightly if user has an upcoming exam within 30 days
    days_to_exam: int | None = None
    if exam_date is not None and today is not None:
        days_to_exam = (exam_date - today).days
        if 1 <= days_to_exam <= 30:
            retention = max(retention, 0.93)

    raw = (stability / FSRS_FACTOR) * ((retention ** (1.0 / FSRS_DECAY)) - 1.0)
    ivl = max(1, min(MAX_INTERVAL_DAYS, int(round(raw))))

    # Ensure cards scheduled past an imminent exam resurface at least 2 days prior
    if days_to_exam is not None and 3 <= days_to_exam <= 45:
        cap = max(1, days_to_exam - 2)
        if ivl > cap:
            ivl = cap
    return ivl


def stability_to_vault_box(stability: float) -> int:
    """Map FSRS stability (days) to Finna's 4-stage Vault box (1..4)."""
    if stability < 2.0:
        return 1
    if stability < 7.0:
        return 2
    if stability < 21.0:
        return 3
    return 4


def stability_to_queue_box(stability: float) -> int:
    """Map FSRS stability (days) to Finna's 5-stage Review Queue box (1..5)."""
    if stability < 2.0:
        return 1
    if stability < 6.0:
        return 2
    if stability < 15.0:
        return 3
    if stability < 35.0:
        return 4
    return 5


def seed_from_legacy_box(
    box: int,
    *,
    is_queue: bool = False,
    review_count: int = 0,
    last_reviewed_at: datetime | None = None,
) -> FsrsCard:
    """Seed an FSRS card cleanly from an existing Leitner box."""
    table = LEGACY_QUEUE_BOX_STABILITY if is_queue else LEGACY_VAULT_BOX_STABILITY
    s = table.get(box, 1.0)
    reps = max(review_count, max(0, box - 1))
    state = "review" if reps > 0 else "new"
    return FsrsCard(
        stability=s if reps > 0 else None,
        difficulty=5.0 if reps > 0 else None,
        reps=reps,
        lapses=0,
        state=state,
        last_reviewed_at=last_reviewed_at,
    )


def schedule_fsrs(
    card: FsrsCard | None,
    *,
    rating: int | None = None,
    correct: bool | None = None,
    now: datetime | None = None,
    target_retention: float = DEFAULT_RETENTION,
    exam_date: date | None = None,
) -> FsrsResult:
    """Compute next FSRS-5 state and interval for a single review."""
    ts = now or datetime.now(timezone.utc)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)

    if rating is None:
        if correct is None:
            raise ValueError("Either rating (1..4) or correct (bool) is required")
        grade = 3 if correct else 1
    else:
        grade = int(_clamp(rating, 1, 4))

    c = card or FsrsCard()
    is_first = c.stability is None or c.difficulty is None or c.reps <= 0

    if is_first:
        new_s = _init_stability(grade)
        new_d = _init_difficulty(grade)
        new_reps = 1
        new_lapses = c.lapses + (1 if grade == 1 else 0)
        new_state = "learning" if grade == 1 else "review"
        r = 1.0
    else:
        assert c.stability is not None and c.difficulty is not None
        if c.last_reviewed_at is not None:
            last_ts = (
                c.last_reviewed_at
                if c.last_reviewed_at.tzinfo is not None
                else c.last_reviewed_at.replace(tzinfo=timezone.utc)
            )
            elapsed = max(0.0, (ts - last_ts).total_seconds() / 86_400.0)
        else:
            elapsed = c.stability  # assume reviewed around due date for migrated cards

        r = retrievability(elapsed, c.stability)
        new_d = _next_difficulty(c.difficulty, grade)
        new_reps = c.reps + 1

        if grade == 1:
            new_s = _next_forget_stability(new_d, c.stability, r)
            new_lapses = c.lapses + 1
            new_state = "relearning"
        else:
            if elapsed < 1.0:
                new_s = _short_term_stability(c.stability, grade)
            else:
                new_s = _next_recall_stability(new_d, c.stability, r, grade)
            new_lapses = c.lapses
            new_state = "review"

    if grade == 1:
        ivl = 1
    else:
        ivl = _next_interval(
            new_s,
            target_retention=target_retention,
            exam_date=exam_date,
            today=ts.date(),
        )
        # Ensure Easy always gives at least a slight bump over 1 day on first pass
        if grade == 4 and ivl < 4:
            ivl = 4

    next_due = ts + timedelta(days=ivl)
    return FsrsResult(
        stability=round(new_s, 4),
        difficulty=round(new_d, 4),
        reps=new_reps,
        lapses=new_lapses,
        state=new_state,
        interval_days=ivl,
        retrievability=round(r, 4),
        next_review_at=next_due,
        vault_box=1 if grade == 1 else stability_to_vault_box(new_s),
        queue_box=1 if grade == 1 else stability_to_queue_box(new_s),
    )
