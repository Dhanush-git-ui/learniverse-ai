"""/api/readiness: a student's own readiness, and the placement staff's view and settings."""
from __future__ import annotations

from typing import Literal, Optional
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from modules.identity import User, get_current_user, require_admin
from modules.readiness import engine, service, settings as settings_store
from rate_limiter import limiter

router = APIRouter(prefix="/api/readiness", tags=["Placement readiness"])


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class TargetInput(_Input):
    company: Optional[str] = Field(None, max_length=60)


class EvidenceInput(_Input):
    kind: Literal["project", "experience", "resume"]
    title: str = Field(min_length=3, max_length=150)
    description: str = Field("", max_length=3000)
    link: str = Field("", max_length=500)

    @field_validator("link")
    @classmethod
    def _web_link(cls, value):
        if value and (urlsplit(value).scheme != "https" or not urlsplit(value).netloc):
            raise ValueError("The link must start with https://")
        return value

    @model_validator(mode="after")
    def _reviewable(self):
        if not self.link and len(self.description) < 30:
            raise ValueError("Add a link, or describe it in at least 30 characters, so staff can review it.")
        return self


class EvidenceReview(_Input):
    accepted: bool
    score: Optional[int] = Field(None, ge=0, le=100)
    feedback: str = Field("", max_length=1000)

    @model_validator(mode="after")
    def _scored(self):
        if self.accepted and self.score is None:
            raise ValueError("Give a score from 0 to 100.")
        return self


class InterviewReview(_Input):
    criteria: dict[str, int]
    notes: str = Field("", max_length=2000)

    @field_validator("criteria")
    @classmethod
    def _known(cls, value):
        if len(value) < 3 or set(value) - set(engine.INTERVIEW_CRITERIA):
            raise ValueError("Score at least three of the interview criteria.")
        if any(not 0 <= score <= 100 for score in value.values()):
            raise ValueError("Scores go from 0 to 100.")
        return value


def _student(user: User = Depends(get_current_user)) -> tuple[str, str]:
    """(record key, email) from the sign-in token. A student can never name another student."""
    if user.role != "student":
        raise HTTPException(403, "This page is for student accounts.")
    return user.record_key.strip().upper(), (user.email or "").strip().lower()


def _author(user: User) -> str:
    return user.email or user.id


@router.get("/me")
@service.guarded
def my_readiness(refresh: bool = False, me: tuple = Depends(_student)):
    return service.student_view(*me, refresh=refresh)


@router.put("/me/target", status_code=204)
@service.guarded
def choose_target(body: TargetInput, me: tuple = Depends(_student)):
    service.set_target(me[0], body.company)


@router.get("/me/history")
@service.guarded
def my_history(me: tuple = Depends(_student)):
    return service.history(me[0])


@router.get("/me/interviews")
@service.guarded
def my_interviews(me: tuple = Depends(_student)):
    return service.interview_summary(*me)


@router.get("/me/evidence")
@service.guarded
def my_evidence(me: tuple = Depends(_student)):
    return {"items": service.list_evidence(me[0])}


@router.post("/me/evidence", status_code=201)
@limiter.limit("20/hour")
@service.guarded
def add_my_evidence(request: Request, body: EvidenceInput, me: tuple = Depends(_student)):
    return service.add_evidence(me[0], body.model_dump())


@router.delete("/me/evidence/{evidence_id}", status_code=204)
@service.guarded
def delete_my_evidence(evidence_id: str, me: tuple = Depends(_student)):
    service.delete_evidence(me[0], evidence_id)


admin = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


@admin.get("/students")
@service.guarded
def class_readiness():
    return service.class_view()


@admin.post("/recalculate")
@limiter.limit("6/hour")
@service.guarded
def recalculate(request: Request):
    return {"students": service.calculate_all()}


@admin.get("/students/{key}")
@service.guarded
def one_student(key: str):
    return service.admin_student(key)


@admin.post("/students/{key}/interviews", status_code=204)
@service.guarded
def review_interview(key: str, body: InterviewReview, user: User = Depends(get_current_user)):
    service.add_interview_review(key, body.criteria, body.notes, _author(user))


@admin.get("/evidence")
@service.guarded
def evidence_to_review(status: Literal["pending", "verified", "rejected"] = Query("pending")):
    return {"items": service.review_queue(status)}


@admin.post("/evidence/{evidence_id}/review", status_code=204)
@service.guarded
def review_evidence(evidence_id: str, body: EvidenceReview, user: User = Depends(get_current_user)):
    service.review_evidence(evidence_id, body.accepted, body.score, body.feedback, _author(user))


@admin.get("/settings")
@service.guarded
def read_settings():
    with service.transaction() as cur:
        version = settings_store.current(cur)
        cur.execute("SELECT version_id, note, created_by, created_at FROM pri_settings_versions ORDER BY version_id DESC LIMIT 100")
        versions = [dict(row) for row in cur.fetchall()]
    return {**version, "versions": versions,
            "parameters": [{"key": k, "label": label} for k, (label, _) in engine.PARAMETERS.items()],
            "benchmark_skills": [{"key": k, "label": engine.SKILLS[k]} for k in engine.BENCHMARK_SKILLS]}


@admin.get("/settings/{version_id}")
@service.guarded
def read_settings_version(version_id: int):
    with service.transaction() as cur:
        cur.execute("SELECT * FROM pri_settings_versions WHERE version_id = %s", (version_id,))
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "That version does not exist.")
    return row


@admin.put("/settings")
@service.guarded
def save_settings(body: settings_store.SettingsUpdate, user: User = Depends(get_current_user)):
    with service.transaction() as cur:
        return {"version_id": settings_store.save(cur, body, _author(user))}


router.include_router(admin)
