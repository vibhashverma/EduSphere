"""Assignment submission metadata processing (file contents are never read)."""
import os
import re
from datetime import datetime, timezone

from .errors import ValidationFailure

ALLOWED_EXT = {".pdf", ".txt", ".md", ".png", ".jpg", ".jpeg", ".zip"}
MAX_SIZE = 5 * 1024 * 1024


def _parse(ts, field: str):
    if ts is None:
        return None
    try:
        d = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        raise ValidationFailure(f"{field} is not a valid ISO-8601 timestamp") from None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def process_submission_metadata(filename: str, size_bytes: int, submitted_at: str, due_at=None, allow_late: bool = False) -> dict:
    base = os.path.basename(str(filename).replace("\\", "/")).strip()
    if not base or base in (".", ".."):
        raise ValidationFailure("filename is invalid")
    clean = re.sub(r"[^\w.\- ]", "_", base)[:120]
    ext = os.path.splitext(clean)[1].lower()
    if ext not in ALLOWED_EXT:
        raise ValidationFailure(f"file type {ext or '(none)'} is not allowed")
    if not isinstance(size_bytes, int) or size_bytes <= 0 or size_bytes > MAX_SIZE:
        raise ValidationFailure("file size must be between 1 byte and 5 MB")
    sub, due = _parse(submitted_at, "submitted_at"), _parse(due_at, "due_at")
    late_min = 0
    if due and sub > due:
        late_min = int((sub - due).total_seconds() // 60) or 1
    if late_min and not allow_late:
        raise ValidationFailure("submission is past the deadline and late work is not allowed")
    return {"filename": clean, "extension": ext, "size_bytes": size_bytes, "is_late": late_min > 0, "late_by_minutes": late_min}
