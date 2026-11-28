"""Rubric score aggregation with exact decimal arithmetic."""
from decimal import Decimal

from .errors import ValidationFailure
from .money import dec, pct, q2


def aggregate_rubric(criteria: list[dict], passing_pct) -> dict:
    if not criteria:
        raise ValidationFailure("at least one criterion is required")
    ids = [str(c.get("id", "")) for c in criteria]
    if len(set(ids)) != len(ids) or "" in ids:
        raise ValidationFailure("criterion ids must be unique and non-empty")
    total, max_total, items = Decimal(0), Decimal(0), []
    for c in criteria:
        mx, pts = dec(c.get("max_points"), "max_points"), dec(c.get("points"), "points")
        if mx <= 0:
            raise ValidationFailure("max_points must be positive")
        if pts < 0 or pts > mx:
            raise ValidationFailure(f"points for criterion {c.get('id')} must be between 0 and {mx}")
        total += pts
        max_total += mx
        items.append({"id": str(c["id"]), "points": str(q2(pts)), "max_points": str(q2(mx))})
    threshold = dec(passing_pct, "passing_pct")
    if not (0 <= threshold <= 100):
        raise ValidationFailure("passing_pct must be between 0 and 100")
    score = pct(total, max_total)
    return {"items": items, "points": str(q2(total)), "max_points": str(q2(max_total)), "score_pct": str(score), "passed": score >= threshold}
