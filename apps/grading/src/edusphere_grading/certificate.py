"""Certificate data preparation: normalises display data and computes an integrity checksum. Pure & deterministic."""
import hashlib
import json
import re

from .errors import ValidationFailure
from .money import dec, q2


def prepare_certificate(data: dict) -> dict:
    name = " ".join(str(data.get("recipient", "")).split())
    title = " ".join(str(data.get("course_title", "")).split())
    if not name or not title:
        raise ValidationFailure("recipient and course_title are required")
    serial, code = str(data.get("serial", "")), str(data.get("verification_code", ""))
    if not re.fullmatch(r"EDU-\d{4}-[0-9A-F]{8}", serial):
        raise ValidationFailure("serial has an invalid format")
    if not re.fullmatch(r"[0-9A-F]{20}", code):
        raise ValidationFailure("verification_code has an invalid format")
    issued = str(data.get("issued_on", ""))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", issued):
        raise ValidationFailure("issued_on must be YYYY-MM-DD")
    avg = q2(dec(data.get("average_score_pct", "0"), "average_score_pct"))
    summary = (f"{data.get('lessons_completed', 0)} lessons completed, {data.get('assessments_passed', 0)} assessments passed, "
               f"{data.get('assignments_passed', 0)} assignments passed, average score {avg}%")
    core = {"recipient": name, "course_title": title, "issued_on": issued, "serial": serial, "verification_code": code, "grade_summary": summary}
    checksum = hashlib.sha256(json.dumps(core, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return {**core, "checksum": checksum}
