"""EduSphere processing service (FastAPI). STATELESS: owns no data and never touches PostgreSQL.
The Express API (system of record) sends inputs; this service returns deterministic results."""
import hmac
import logging
import os
import time
import uuid
from decimal import Decimal
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from edusphere_grading import aggregate_rubric, grade_mcq, import_questions_csv, prepare_certificate, process_submission_metadata
from edusphere_grading.errors import ValidationFailure

from .analytics import course_analytics

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","msg":"%(message)s"}')
log = logging.getLogger("edusphere.processing")
START = time.time()

app = FastAPI(title="EduSphere Processing Service", version="1.0.0",
              description="Deterministic grading utilities, CSV import, certificate preparation and rule-based learning analytics.")


def service_token() -> str:
    return os.environ.get("PYTHON_SERVICE_TOKEN", "dev-service-token")


def require_token(authorization: Optional[str] = Header(default=None)):
    expected = f"Bearer {service_token()}"
    if not authorization or not hmac.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="invalid service credentials")


def err(status: int, code: str, message: str, request: Request, details=None):
    body = {"error": {"code": code, "message": message, "requestId": getattr(request.state, "request_id", None)}}
    if details:
        body["error"]["details"] = details
    return JSONResponse(status_code=status, content=body)


@app.middleware("http")
async def request_id_mw(request: Request, call_next):
    request.state.request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    t0 = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = request.state.request_id
    log.info("%s %s -> %s (%.1f ms) rid=%s", request.method, request.url.path, response.status_code, (time.perf_counter() - t0) * 1000, request.state.request_id)
    return response


@app.exception_handler(ValidationFailure)
async def validation_failure_handler(request: Request, exc: ValidationFailure):
    return err(422, "VALIDATION_ERROR", str(exc), request)


@app.exception_handler(RequestValidationError)
async def request_validation_handler(request: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return err(422, "VALIDATION_ERROR", "Invalid input", request, details)


@app.exception_handler(HTTPException)
async def http_exc_handler(request: Request, exc: HTTPException):
    return err(exc.status_code, "UNAUTHENTICATED" if exc.status_code == 401 else "ERROR", str(exc.detail), request)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("unhandled error")  # stack trace goes to logs only, never to the client
    return err(500, "INTERNAL_ERROR", "Something went wrong", request)


# --- health -------------------------------------------------------------------------------------------
@app.get("/health", tags=["ops"])
def health():
    return {"status": "ok", "uptime_sec": int(time.time() - START)}


@app.get("/ready", tags=["ops"])
def ready():
    # Stateless service: ready when the grading library imports and a known case grades correctly.
    probe = grade_mcq([{"id": "q", "points": 1, "kind": "single", "correct_option_ids": ["a"]}], [{"question_id": "q", "selected_option_ids": ["a"]}], "50")
    return {"status": "ready" if probe["passed"] else "not_ready"}


# --- schemas ------------------------------------------------------------------------------------------
class McqQuestion(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    points: int = Field(gt=0, le=1000)
    kind: str = Field(pattern="^(single|multi)$")
    correct_option_ids: list[str] = Field(min_length=1, max_length=20)


class McqAnswer(BaseModel):
    question_id: str
    selected_option_ids: list[str] = Field(max_length=20)


class McqRequest(BaseModel):
    questions: list[McqQuestion] = Field(min_length=1, max_length=500)
    answers: list[McqAnswer] = Field(max_length=500)
    passing_pct: Decimal = Field(ge=0, le=100)


class Criterion(BaseModel):
    id: str
    max_points: Decimal = Field(gt=0, le=1000)
    points: Decimal = Field(ge=0)


class RubricRequest(BaseModel):
    criteria: list[Criterion] = Field(min_length=1, max_length=50)
    passing_pct: Decimal = Field(ge=0, le=100)


class CsvRequest(BaseModel):
    csv_text: str = Field(max_length=1_000_000)


class MetadataRequest(BaseModel):
    filename: str = Field(max_length=300)
    size_bytes: int
    submitted_at: str
    due_at: Optional[str] = None
    allow_late: bool = False


class CertificateRequest(BaseModel):
    recipient: str
    course_title: str
    issued_on: str
    serial: str
    verification_code: str
    average_score_pct: Decimal = Decimal("0")
    lessons_completed: int = 0
    assessments_passed: int = 0
    assignments_passed: int = 0


class LearnerStats(BaseModel):
    learner_id: str
    lessons_completed: int = Field(ge=0)
    avg_score_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)
    days_since_activity: int = Field(ge=0)
    overdue_assignments: int = Field(ge=0)
    failed_attempts: int = Field(ge=0)


class CourseAnalyticsRequest(BaseModel):
    total_lessons: int = Field(ge=0)
    learners: list[LearnerStats] = Field(max_length=20000)


# --- endpoints ----------------------------------------------------------------------------------------
@app.post("/v1/grading/mcq", dependencies=[Depends(require_token)], tags=["grading"])
def mcq(req: McqRequest):
    return grade_mcq([q.model_dump() for q in req.questions], [a.model_dump() for a in req.answers], req.passing_pct)


@app.post("/v1/grading/rubric", dependencies=[Depends(require_token)], tags=["grading"])
def rubric(req: RubricRequest):
    return aggregate_rubric([c.model_dump() for c in req.criteria], req.passing_pct)


@app.post("/v1/imports/csv", dependencies=[Depends(require_token)], tags=["content"])
def csv_import(req: CsvRequest):
    return import_questions_csv(req.csv_text)


@app.post("/v1/assignments/metadata", dependencies=[Depends(require_token)], tags=["content"])
def metadata(req: MetadataRequest):
    return process_submission_metadata(req.filename, req.size_bytes, req.submitted_at, req.due_at, req.allow_late)


@app.post("/v1/certificates/prepare", dependencies=[Depends(require_token)], tags=["certificates"])
def certificate(req: CertificateRequest):
    return prepare_certificate(req.model_dump())


@app.post("/v1/analytics/course", dependencies=[Depends(require_token)], tags=["analytics"])
def analytics_course(req: CourseAnalyticsRequest):
    return course_analytics(req.total_lessons, [l.model_dump() for l in req.learners])
