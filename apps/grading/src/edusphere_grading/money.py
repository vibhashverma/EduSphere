"""Exact decimal helpers. Scores are never computed with binary floats."""
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation

from .errors import ValidationFailure

TWO = Decimal("0.01")


def dec(value, field: str = "value") -> Decimal:
    if isinstance(value, float):  # floats are rejected: callers must send strings/ints for exactness
        raise ValidationFailure(f"{field} must be a string or integer, not a float")
    if isinstance(value, bool) or value is None:
        raise ValidationFailure(f"{field} is required")
    try:
        d = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValidationFailure(f"{field} is not a valid number") from None
    if not d.is_finite():
        raise ValidationFailure(f"{field} must be finite")
    return d


def q2(d: Decimal) -> Decimal:
    return d.quantize(TWO, rounding=ROUND_HALF_UP)


def pct(part: Decimal, whole: Decimal) -> Decimal:
    if whole <= 0:
        return Decimal("0.00")
    return q2(part * 100 / whole)
