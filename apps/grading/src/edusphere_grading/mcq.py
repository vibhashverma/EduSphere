"""Deterministic MCQ grading.

Rule: a question earns full points only if the selected option set EXACTLY equals the correct set
(single and multi choice alike); otherwise 0. Unanswered = 0. Duplicate selections are de-duplicated.
"""
from decimal import Decimal

from .errors import ValidationFailure
from .money import dec, pct, q2


def grade_mcq(questions: list[dict], answers: list[dict], passing_pct) -> dict:
    if not questions:
        raise ValidationFailure("at least one question is required")
    qmap: dict[str, dict] = {}
    for q in questions:
        qid = str(q.get("id", ""))
        if not qid or qid in qmap:
            raise ValidationFailure("question ids must be unique and non-empty")
        points = dec(q.get("points"), "points")
        if points <= 0:
            raise ValidationFailure("question points must be positive")
        correct = set(map(str, q.get("correct_option_ids") or []))
        if not correct:
            raise ValidationFailure(f"question {qid} has no correct option")
        if q.get("kind") == "single" and len(correct) != 1:
            raise ValidationFailure(f"single-choice question {qid} must have exactly one correct option")
        qmap[qid] = {"points": points, "correct": correct}

    given: dict[str, set[str]] = {}
    for a in answers:
        qid = str(a.get("question_id", ""))
        if qid not in qmap:
            raise ValidationFailure("answer refers to an unknown question")
        if qid in given:
            raise ValidationFailure("duplicate answer for a question")
        given[qid] = set(map(str, a.get("selected_option_ids") or []))

    threshold = dec(passing_pct, "passing_pct")
    if not (0 <= threshold <= 100):
        raise ValidationFailure("passing_pct must be between 0 and 100")

    items, total, max_total = [], Decimal(0), Decimal(0)
    for qid, q in qmap.items():  # dict preserves input order -> deterministic output
        ok = given.get(qid, set()) == q["correct"]
        awarded = q["points"] if ok else Decimal(0)
        total += awarded
        max_total += q["points"]
        items.append({"question_id": qid, "points_awarded": str(q2(awarded)), "max_points": str(q2(q["points"])), "correct": ok})
    score = pct(total, max_total)
    return {"items": items, "points": str(q2(total)), "max_points": str(q2(max_total)), "score_pct": str(score), "passed": score >= threshold}
