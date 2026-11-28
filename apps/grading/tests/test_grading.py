import json
import time
from pathlib import Path

import pytest

from edusphere_grading import aggregate_rubric, grade_mcq, import_questions_csv, prepare_certificate, process_submission_metadata
from edusphere_grading.errors import ValidationFailure

SAMPLES = Path(__file__).parent.parent / "samples"

Q = [
    {"id": "q1", "points": 2, "kind": "single", "correct_option_ids": ["a"]},
    {"id": "q2", "points": 3, "kind": "multi", "correct_option_ids": ["a", "c"]},
    {"id": "q3", "points": 1, "kind": "single", "correct_option_ids": ["b"]},
]


# ---- MCQ --------------------------------------------------------------------------------------
def test_mcq_all_correct():
    r = grade_mcq(Q, [{"question_id": "q1", "selected_option_ids": ["a"]}, {"question_id": "q2", "selected_option_ids": ["c", "a"]},
                      {"question_id": "q3", "selected_option_ids": ["b"]}], "70")
    assert r["score_pct"] == "100.00" and r["passed"] and r["points"] == "6.00"


def test_mcq_partial_multi_is_zero_and_unanswered_is_zero():
    r = grade_mcq(Q, [{"question_id": "q1", "selected_option_ids": ["a"]}, {"question_id": "q2", "selected_option_ids": ["a"]}], "70")
    assert r["points"] == "2.00" and r["score_pct"] == "33.33" and not r["passed"]
    assert [i["correct"] for i in r["items"]] == [True, False, False]


def test_mcq_rounding_half_up_is_exact():
    qs = [{"id": f"q{i}", "points": 1, "kind": "single", "correct_option_ids": ["a"]} for i in range(8)]
    ans = [{"question_id": "q0", "selected_option_ids": ["a"]}]
    assert grade_mcq(qs, ans, "10")["score_pct"] == "12.50"  # 1/8
    qs3 = qs[:3]
    assert grade_mcq(qs3, [{"question_id": "q0", "selected_option_ids": ["a"]}], "0")["score_pct"] == "33.33"
    assert grade_mcq(qs3, [{"question_id": "q0", "selected_option_ids": ["a"]}, {"question_id": "q1", "selected_option_ids": ["a"]}], "0")["score_pct"] == "66.67"


def test_mcq_passing_boundary_inclusive():
    qs = [{"id": f"q{i}", "points": 1, "kind": "single", "correct_option_ids": ["a"]} for i in range(10)]
    ans = [{"question_id": f"q{i}", "selected_option_ids": ["a"]} for i in range(7)]
    assert grade_mcq(qs, ans, "70")["passed"] is True
    assert grade_mcq(qs, ans[:6], "70")["passed"] is False


def test_mcq_is_deterministic():
    a = [{"question_id": "q1", "selected_option_ids": ["a"]}]
    assert json.dumps(grade_mcq(Q, a, "50")) == json.dumps(grade_mcq(Q, a, "50"))


@pytest.mark.parametrize("questions,answers,passing", [
    ([], [], "50"),
    ([{"id": "q", "points": 0, "kind": "single", "correct_option_ids": ["a"]}], [], "50"),
    ([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": []}], [], "50"),
    ([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a", "b"]}], [], "50"),
    ([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a"]}], [{"question_id": "zzz", "selected_option_ids": []}], "50"),
    ([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a"]}], [], "150"),
    ([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a"]}], [], 70.5),  # floats rejected
])
def test_mcq_invalid_input(questions, answers, passing):
    with pytest.raises(ValidationFailure):
        grade_mcq(questions, answers, passing)


def test_mcq_duplicate_answer_rejected():
    with pytest.raises(ValidationFailure):
        grade_mcq(Q, [{"question_id": "q1", "selected_option_ids": ["a"]}, {"question_id": "q1", "selected_option_ids": ["b"]}], "50")


# ---- Rubric -----------------------------------------------------------------------------------
def test_rubric_aggregation_exact_decimals():
    r = aggregate_rubric([{"id": "c1", "max_points": "10.00", "points": "7.10"}, {"id": "c2", "max_points": "5.00", "points": "2.20"}], "60")
    assert r["points"] == "9.30" and r["max_points"] == "15.00" and r["score_pct"] == "62.00" and r["passed"]


def test_rubric_no_float_drift():
    r = aggregate_rubric([{"id": f"c{i}", "max_points": "1.00", "points": "0.10"} for i in range(3)], "0")
    assert r["points"] == "0.30"  # 0.1+0.1+0.1 != 0.3 in binary floats


@pytest.mark.parametrize("criteria", [
    [], [{"id": "a", "max_points": "5", "points": "6"}], [{"id": "a", "max_points": "5", "points": "-1"}],
    [{"id": "a", "max_points": "0", "points": "0"}], [{"id": "a", "max_points": "5", "points": "1"}, {"id": "a", "max_points": "5", "points": "1"}],
    [{"id": "a", "max_points": "5", "points": "abc"}],
])
def test_rubric_invalid(criteria):
    with pytest.raises(ValidationFailure):
        aggregate_rubric(criteria, "50")


# ---- CSV --------------------------------------------------------------------------------------
def test_csv_sample_roundtrip():
    out = import_questions_csv((SAMPLES / "questions.csv").read_text(encoding="utf-8"))
    expected = json.loads((SAMPLES / "questions.expected.json").read_text(encoding="utf-8"))
    assert out == expected


def test_csv_reports_bad_rows_but_keeps_good_ones():
    text = "prompt,kind,points,option_1,option_2,option_3,correct\nOK?,single,1,a,b,c,2\n,single,1,a,b,c,1\nBad?,single,1,a,b,c,1|2\nRange?,multi,2,a,b,c,9\n"
    out = import_questions_csv(text)
    assert out["imported"] == 1 and out["rejected"] == 3
    assert [e["line"] for e in out["errors"]] == [3, 4, 5]


def test_csv_missing_column_and_size_limit():
    with pytest.raises(ValidationFailure):
        import_questions_csv("prompt,kind\nx,y\n")
    with pytest.raises(ValidationFailure):
        import_questions_csv("prompt,kind,points,option_1,option_2,correct\n" + "x" * 1_100_000)


# ---- Metadata ---------------------------------------------------------------------------------
def test_metadata_on_time_and_late():
    ok = process_submission_metadata("../../etc/report final.pdf", 1000, "2026-01-01T10:00:00Z", "2026-01-01T12:00:00Z")
    assert ok["filename"] == "report final.pdf" and not ok["is_late"]  # path traversal stripped
    late = process_submission_metadata("a.txt", 10, "2026-01-01T12:30:00Z", "2026-01-01T12:00:00Z", allow_late=True)
    assert late["is_late"] and late["late_by_minutes"] == 30


@pytest.mark.parametrize("args", [
    ("malware.exe", 10, "2026-01-01T00:00:00Z"), ("a.pdf", 0, "2026-01-01T00:00:00Z"), ("a.pdf", 6 * 1024 * 1024, "2026-01-01T00:00:00Z"),
    ("a.pdf", 10, "not-a-date"), ("..", 10, "2026-01-01T00:00:00Z"),
])
def test_metadata_invalid(args):
    with pytest.raises(ValidationFailure):
        process_submission_metadata(*args)


def test_metadata_late_not_allowed():
    with pytest.raises(ValidationFailure):
        process_submission_metadata("a.pdf", 10, "2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z", allow_late=False)


# ---- Certificate ------------------------------------------------------------------------------
CERT = {"recipient": "  Ada   Lovelace ", "course_title": "Intro to X", "issued_on": "2026-05-01", "serial": "EDU-2026-ABCDEF12",
        "verification_code": "0123456789ABCDEF0123", "average_score_pct": "91.5", "lessons_completed": 6, "assessments_passed": 2, "assignments_passed": 1}


def test_certificate_prepare_is_deterministic_and_normalised():
    a, b = prepare_certificate(CERT), prepare_certificate(dict(CERT))
    assert a == b and a["recipient"] == "Ada Lovelace" and "91.50%" in a["grade_summary"] and len(a["checksum"]) == 64
    assert prepare_certificate({**CERT, "recipient": "Someone Else"})["checksum"] != a["checksum"]


@pytest.mark.parametrize("patch", [{"serial": "bad"}, {"verification_code": "xyz"}, {"issued_on": "01/05/2026"}, {"recipient": "  "}])
def test_certificate_invalid(patch):
    with pytest.raises(ValidationFailure):
        prepare_certificate({**CERT, **patch})


# ---- Benchmark (correctness + speed sanity) -----------------------------------------------------
def test_benchmark_grade_10k_questions_under_budget():
    qs = [{"id": f"q{i}", "points": 1, "kind": "multi", "correct_option_ids": ["a", "b"]} for i in range(10_000)]
    ans = [{"question_id": f"q{i}", "selected_option_ids": ["b", "a"] if i % 2 == 0 else ["a"]} for i in range(10_000)]
    t = time.perf_counter()
    r = grade_mcq(qs, ans, "50")
    elapsed = time.perf_counter() - t
    assert r["points"] == "5000.00" and r["score_pct"] == "50.00" and r["passed"]
    assert elapsed < 2.0, f"too slow: {elapsed:.2f}s"
    print(f"\nBENCH grade_mcq 10,000 questions: {elapsed * 1000:.1f} ms")
