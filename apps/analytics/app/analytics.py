"""Learning analytics with TRANSPARENT, rule-based at-risk indicators (no machine learning is used).

At-risk rules (each adds to risk_score; learner is at risk when score >= AT_RISK_THRESHOLD):
  R1 inactive >= 14 days ............................ +3
  R2 average assessment score < 60% ................. +3
  R3 overdue assignments (not submitted) ............ +2 per assignment, max +4
  R4 two or more failed assessment attempts ......... +2
  R5 progress < 25% and inactive >= 7 days .......... +2
"""
from decimal import Decimal

from edusphere_grading.errors import ValidationFailure
from edusphere_grading.money import dec, pct, q2

AT_RISK_THRESHOLD = 4
BUCKETS = ["0-24", "25-49", "50-74", "75-99", "100"]


def _bucket(p: Decimal) -> str:
    if p >= 100:
        return "100"
    if p >= 75:
        return "75-99"
    if p >= 50:
        return "50-74"
    if p >= 25:
        return "25-49"
    return "0-24"


def course_analytics(total_lessons: int, learners: list[dict]) -> dict:
    if total_lessons < 0:
        raise ValidationFailure("total_lessons must be >= 0")
    ids = [l["learner_id"] for l in learners]
    if len(set(ids)) != len(ids):
        raise ValidationFailure("duplicate learner_id")
    dist = {b: 0 for b in BUCKETS}
    out, at_risk, progress_sum, completed = [], [], Decimal(0), 0
    for l in learners:
        done = int(l["lessons_completed"])
        if done > total_lessons:
            raise ValidationFailure("lessons_completed cannot exceed total_lessons")
        progress = pct(Decimal(done), Decimal(total_lessons)) if total_lessons else Decimal("0.00")
        score = None if l.get("avg_score_pct") is None else dec(l["avg_score_pct"], "avg_score_pct")
        inactive, overdue, failed = int(l["days_since_activity"]), int(l["overdue_assignments"]), int(l["failed_attempts"])
        reasons, risk = [], 0
        if inactive >= 14:
            risk += 3; reasons.append("R1: inactive for 14+ days")
        if score is not None and score < 60:
            risk += 3; reasons.append("R2: average assessment score below 60%")
        if overdue >= 1:
            risk += min(4, 2 * overdue); reasons.append(f"R3: {overdue} overdue assignment(s)")
        if failed >= 2:
            risk += 2; reasons.append("R4: two or more failed attempts")
        if progress < 25 and inactive >= 7:
            risk += 2; reasons.append("R5: low progress and inactive 7+ days")
        dist[_bucket(progress)] += 1
        progress_sum += progress
        if progress >= 100:
            completed += 1
        row = {"learner_id": l["learner_id"], "progress_pct": str(progress), "risk_score": risk, "at_risk": risk >= AT_RISK_THRESHOLD, "reasons": reasons}
        out.append(row)
        if row["at_risk"]:
            at_risk.append({"learner_id": l["learner_id"], "risk_score": risk, "reasons": reasons})
    n = len(learners)
    at_risk.sort(key=lambda r: (-r["risk_score"], r["learner_id"]))  # deterministic ordering
    return {
        "enrolled": n,
        "completion_rate_pct": str(pct(Decimal(completed), Decimal(n))) if n else "0.00",
        "average_progress_pct": str(q2(progress_sum / n)) if n else "0.00",
        "distribution": dist,
        "at_risk": at_risk,
        "learners": out,
        "rules_version": "1.0",
    }
