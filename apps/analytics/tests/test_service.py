import time

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app, raise_server_exceptions=False)
AUTH = {"Authorization": "Bearer dev-service-token"}


def learner(i, done=5, avg="80.00", inactive=1, overdue=0, failed=0):
    return {"learner_id": f"l{i}", "lessons_completed": done, "avg_score_pct": avg, "days_since_activity": inactive, "overdue_assignments": overdue, "failed_attempts": failed}


def test_health_and_ready_need_no_auth():
    assert client.get("/health").json()["status"] == "ok"
    assert client.get("/ready").json()["status"] == "ready"


def test_endpoints_require_service_token():
    assert client.post("/v1/grading/mcq", json={}).status_code == 401
    assert client.post("/v1/grading/mcq", json={}, headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_mcq_endpoint_success_and_request_id():
    body = {"questions": [{"id": "q1", "points": 2, "kind": "single", "correct_option_ids": ["a"]}],
            "answers": [{"question_id": "q1", "selected_option_ids": ["a"]}], "passing_pct": "70"}
    r = client.post("/v1/grading/mcq", json=body, headers={**AUTH, "x-request-id": "req-test-123"})
    assert r.status_code == 200 and r.json()["passed"] is True and r.json()["score_pct"] == "100.00"
    assert r.headers["x-request-id"] == "req-test-123"


def test_mcq_invalid_input_is_safe_422():
    r = client.post("/v1/grading/mcq", json={"questions": [], "answers": [], "passing_pct": "70"}, headers=AUTH)
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR" and "Traceback" not in r.text
    r2 = client.post("/v1/grading/mcq", json={"questions": [{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a", "b"]}], "answers": [], "passing_pct": "70"}, headers=AUTH)
    assert r2.status_code == 422 and "exactly one" in r2.json()["error"]["message"]


def test_rubric_endpoint():
    r = client.post("/v1/grading/rubric", json={"criteria": [{"id": "a", "max_points": "10.00", "points": "9.50"}], "passing_pct": "60"}, headers=AUTH)
    assert r.json() == {"items": [{"id": "a", "points": "9.50", "max_points": "10.00"}], "points": "9.50", "max_points": "10.00", "score_pct": "95.00", "passed": True}
    bad = client.post("/v1/grading/rubric", json={"criteria": [{"id": "a", "max_points": "10", "points": "11"}], "passing_pct": "60"}, headers=AUTH)
    assert bad.status_code == 422


def test_csv_and_metadata_and_certificate_endpoints():
    assert client.post("/v1/imports/csv", json={"csv_text": "prompt,kind,points,option_1,option_2,correct\nQ?,single,1,a,b,1\n"}, headers=AUTH).json()["imported"] == 1
    assert client.post("/v1/assignments/metadata", json={"filename": "x.exe", "size_bytes": 10, "submitted_at": "2026-01-01T00:00:00Z"}, headers=AUTH).status_code == 422
    cert = {"recipient": "A B", "course_title": "C", "issued_on": "2026-01-01", "serial": "EDU-2026-ABCDEF12", "verification_code": "0123456789ABCDEF0123"}
    assert client.post("/v1/certificates/prepare", json=cert, headers=AUTH).status_code == 200


def test_analytics_course_rules_and_ordering():
    learners = [
        learner(1, done=10, avg="95.00"),                                  # completed
        learner(2, done=2, avg="40.00", inactive=20, overdue=1, failed=2),  # R1+R2+R3+R4 = 10
        learner(3, done=1, avg=None, inactive=8),                           # R5 only = 2 -> not at risk
        learner(4, done=5, avg="55.00", overdue=1),                         # R2+R3 = 5
    ]
    r = client.post("/v1/analytics/course", json={"total_lessons": 10, "learners": learners}, headers=AUTH).json()
    assert r["enrolled"] == 4 and r["completion_rate_pct"] == "25.00" and r["average_progress_pct"] == "45.00"
    assert [a["learner_id"] for a in r["at_risk"]] == ["l2", "l4"]
    assert r["distribution"] == {"0-24": 2, "25-49": 0, "50-74": 1, "75-99": 0, "100": 1}
    l3 = next(x for x in r["learners"] if x["learner_id"] == "l3")
    assert l3["risk_score"] == 2 and not l3["at_risk"] and l3["reasons"] == ["R5: low progress and inactive 7+ days"]


def test_analytics_validation():
    over = client.post("/v1/analytics/course", json={"total_lessons": 2, "learners": [learner(1, done=3)]}, headers=AUTH)
    assert over.status_code == 422
    dup = client.post("/v1/analytics/course", json={"total_lessons": 5, "learners": [learner(1), learner(1)]}, headers=AUTH)
    assert dup.status_code == 422
    empty = client.post("/v1/analytics/course", json={"total_lessons": 0, "learners": []}, headers=AUTH).json()
    assert empty["enrolled"] == 0 and empty["completion_rate_pct"] == "0.00"


def test_benchmark_analytics_5000_learners():
    learners = [learner(i, done=i % 11, avg=str(30 + i % 70) + ".00", inactive=i % 30, overdue=i % 3, failed=i % 4) for i in range(5000)]
    t = time.perf_counter()
    r = client.post("/v1/analytics/course", json={"total_lessons": 10, "learners": learners}, headers=AUTH)
    ms = (time.perf_counter() - t) * 1000
    assert r.status_code == 200 and r.json()["enrolled"] == 5000 and ms < 3000
    print(f"\nBENCH analytics 5,000 learners (incl. HTTP+validation): {ms:.0f} ms")
