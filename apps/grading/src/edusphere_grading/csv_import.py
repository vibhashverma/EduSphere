"""Question-bank CSV import.

Header: prompt,kind,points,option_1..option_N,correct   (correct = 1-based option numbers joined by '|', e.g. "1|3")
Invalid rows are reported (with line numbers) and skipped; valid rows are returned. Deterministic.
"""
import csv
import io

from .errors import ValidationFailure

MAX_ROWS = 1000
MAX_BYTES = 1_000_000


def import_questions_csv(text: str) -> dict:
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise ValidationFailure("CSV is larger than 1 MB")
    if text.startswith("﻿"):
        text = text[1:]
    reader = csv.DictReader(io.StringIO(text))
    fields = [(f or "").strip().lower() for f in (reader.fieldnames or [])]
    for need in ("prompt", "kind", "points", "correct"):
        if need not in fields:
            raise ValidationFailure(f"missing required column: {need}")
    opt_cols = [f for f in fields if f.startswith("option_")]
    if len(opt_cols) < 2:
        raise ValidationFailure("at least two option_ columns are required")
    questions, errors = [], []
    for i, raw in enumerate(reader, start=2):
        if i - 1 > MAX_ROWS:
            raise ValidationFailure(f"more than {MAX_ROWS} rows")
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items() if k}
        try:
            prompt = row.get("prompt", "")
            if not prompt:
                raise ValidationFailure("prompt is empty")
            kind = row.get("kind", "").lower()
            if kind not in ("single", "multi"):
                raise ValidationFailure("kind must be single or multi")
            if not row.get("points", "").isdigit() or int(row["points"]) <= 0:
                raise ValidationFailure("points must be a positive integer")
            options = [row.get(c, "") for c in opt_cols if row.get(c, "")]
            if len(options) < 2:
                raise ValidationFailure("at least two options required")
            correct = sorted({int(x) for x in row.get("correct", "").split("|") if x.strip().isdigit()})
            if not correct or any(c < 1 or c > len(options) for c in correct):
                raise ValidationFailure("correct must reference existing options (1-based, '|' separated)")
            if kind == "single" and len(correct) != 1:
                raise ValidationFailure("single-choice needs exactly one correct option")
            questions.append({"prompt": prompt, "kind": kind, "points": int(row["points"]),
                              "options": [{"label": o, "isCorrect": (n + 1) in correct} for n, o in enumerate(options)]})
        except ValidationFailure as e:
            errors.append({"line": i, "error": str(e)})
    return {"questions": questions, "errors": errors, "imported": len(questions), "rejected": len(errors)}
