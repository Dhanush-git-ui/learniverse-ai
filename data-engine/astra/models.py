"""Pydantic v2 contracts, strict Commercial API validation, PII blocking, and content hashing."""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ComplianceViolationError(ValueError):
    """Raised when restricted PII / recruiter contact data is encountered."""


FORBIDDEN_PII_KEYS_NORMALIZED = {
    "recruiteremail",
    "recruiterphone",
    "hremail",
    "hrphone",
    "whatsappnumber",
    "candidateemail",
    "candidatephone",
    "personalemail",
    "personalphone",
    "phonenumber",
    "contactemail",
    "contactphone",
}

EMAIL_PATTERN = re.compile(r"[A-Za-z0-9._%+-]+@(?!example\.invalid\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_PATTERN = re.compile(r"(?:\+\d{1,3}[\s-]?\d{8,12}|\b[6-9]\d{9}\b)")


def assert_no_pii_payload(payload: Any, path: str = "root") -> None:
    """Reject any recruiter/candidate PII accidentally present in API payloads."""
    if isinstance(payload, dict):
        for k, v in payload.items():
            norm_key = re.sub(r"[^a-z]", "", k.lower())
            if norm_key in FORBIDDEN_PII_KEYS_NORMALIZED:
                raise ComplianceViolationError(f"Blocked forbidden PII field '{path}.{k}'")
            assert_no_pii_payload(v, f"{path}.{k}")
    elif isinstance(payload, list):
        for idx, item in enumerate(payload):
            assert_no_pii_payload(item, f"{path}[{idx}]")
    elif isinstance(payload, str):
        if EMAIL_PATTERN.search(payload):
            raise ComplianceViolationError(f"Blocked email PII in '{path}'")
        if PHONE_PATTERN.search(payload):
            raise ComplianceViolationError(f"Blocked phone number PII in '{path}'")


def canonical_content_hash(obj: Any) -> str:
    """Compute deterministic SHA-256 hash for change detection & deduplication."""
    encoded = json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


# ---------------------------------------------------------------------------
# Commercial API v1 Request Contracts
# ---------------------------------------------------------------------------

class CommercialQueryFilters(BaseModel):
    """Strict allowlist matching Astra Commercial v1 documented filter keys (<= 80 chars each)."""

    model_config = ConfigDict(extra="forbid")

    q: Optional[str] = Field(default=None, max_length=80)
    location: Optional[str] = Field(default=None, max_length=80)
    category: Optional[str] = Field(default=None, max_length=80)
    level: Optional[str] = Field(default=None, max_length=80)
    company: Optional[str] = Field(default=None, max_length=80)
    topic: Optional[str] = Field(default=None, max_length=80)
    source: Optional[str] = Field(default=None, max_length=80)
    difficulty: Optional[str] = Field(default=None, max_length=80)
    kind: Optional[Literal["job", "internship"]] = None

    @field_validator("*", mode="before")
    @classmethod
    def strip_blank(cls, v: Any) -> Any:
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v

    def to_query_params(self, dataset: str) -> dict[str, str]:
        data = self.model_dump(exclude_none=True)
        if dataset == "jobs" and "source" in data:
            raise ValueError("Filter 'source' is only supported on 'study' and 'hiring' datasets, not 'jobs'.")
        if dataset != "jobs" and "kind" in data:
            raise ValueError(f"Filter 'kind' is only supported on 'jobs' dataset, not '{dataset}'.")
        return {k: str(v) for k, v in data.items()}


class CommercialDeliveryRequest(BaseModel):
    """Strict POST body validator enforcing <= 2,048 bytes and no disallowed pagination fields."""

    model_config = ConfigDict(extra="forbid")

    filters: Optional[CommercialQueryFilters] = None
    cursor: Optional[str] = None

    @model_validator(mode="after")
    def check_payload_size(self) -> "CommercialDeliveryRequest":
        raw = self.model_dump(exclude_none=True)
        if raw.get("filters") == {}:
            raw.pop("filters", None)
        serialized = json.dumps(raw, separators=(",", ":")).encode("utf-8")
        if len(serialized) > 2048:
            raise ValueError(
                f"Commercial API POST body exceeds 2,048 byte limit ({len(serialized)} bytes)."
            )
        return self

    def to_api_dict(self, dataset: str) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        if self.filters:
            cleaned_filters = self.filters.to_query_params(dataset)
            if cleaned_filters:
                payload["filters"] = cleaned_filters
        if self.cursor:
            payload["cursor"] = self.cursor
        raw_bytes = len(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        if raw_bytes > 2048:
            raise ValueError(f"POST body exceeds 2,048 byte limit ({raw_bytes} bytes).")
        return payload


# ---------------------------------------------------------------------------
# Commercial API v1 Response Envelopes
# ---------------------------------------------------------------------------

class CommercialMeta(BaseModel):
    model_config = ConfigDict(extra="allow")

    environment: Optional[str] = None
    empty: bool = False
    replayed: bool = False
    billedThisAttemptPaise: int = 0
    nextCursor: Optional[str] = None
    outcomeUnconfirmed: bool = False
    requestId: Optional[str] = None


class CommercialDiscoveryData(BaseModel):
    model_config = ConfigDict(extra="allow")

    count: int = 0
    observedAt: Optional[str] = None
    filters: dict[str, list[Any]] = Field(default_factory=dict)


class CommercialDiscoveryResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    status: int = 200
    data: Optional[CommercialDiscoveryData] = None
    error: Optional[str] = None
    code: Optional[str] = None
    meta: CommercialMeta = Field(default_factory=CommercialMeta)


class CommercialDeliveryResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    status: int = 200
    data: Optional[dict[str, Any]] = None
    error: Optional[str] = None
    code: Optional[str] = None
    meta: CommercialMeta = Field(default_factory=CommercialMeta)


# ---------------------------------------------------------------------------
# Normalized Record Models (Validation & Staging Transformation)
# ---------------------------------------------------------------------------

class NormalizedQuestion(BaseModel):
    """Normalized representation of a Commercial API /study question pack."""

    record_id: str = Field(min_length=1)
    source: str = "astra"
    question_type: str = "concept"
    difficulty: str = "Medium"
    category: str = "General"
    topics: list[str] = Field(default_factory=list)
    company_name: Optional[str] = None
    question_text: str = Field(min_length=1)
    answer_text: Optional[str] = None
    explanation_text: Optional[str] = None
    options: Optional[list[str]] = None
    solutions: Any = None
    test_cases: Any = None
    teaching_payload: dict[str, Any] = Field(default_factory=dict)
    synthetic: bool = False
    content_hash: str = ""

    @classmethod
    def from_commercial_payload(cls, data: dict[str, Any]) -> "NormalizedQuestion":
        assert_no_pii_payload(data)
        record_id = str(data.get("recordId") or "").strip()
        if not record_id:
            raise ValueError("Missing required 'recordId' in study payload")

        raw_q = data.get("question")
        if isinstance(raw_q, dict):
            q_text = str(raw_q.get("text") or raw_q.get("title") or raw_q.get("prompt") or "").strip()
            options = raw_q.get("options") if isinstance(raw_q.get("options"), list) else None
            test_cases = raw_q.get("testCases") or raw_q.get("examples")
        else:
            q_text = str(raw_q or "").strip()
            options = None
            test_cases = None

        if not q_text:
            raise ValueError(f"Study record {record_id} missing question text")

        raw_t = data.get("teaching") if isinstance(data.get("teaching"), dict) else {}
        answer_text = (
            raw_t.get("answer")
            or raw_t.get("modelAnswer")
            or (raw_q.get("correctOption") if isinstance(raw_q, dict) else None)
        )
        explanation_text = raw_t.get("explanation") or raw_t.get("concept") or raw_t.get("notes")
        solutions = raw_t.get("solutions") or raw_t.get("solution")

        raw_comp = data.get("company")
        company_name = raw_comp.get("name") if isinstance(raw_comp, dict) else (str(raw_comp) if raw_comp else None)

        topics = [str(t).strip() for t in (data.get("topics") or []) if str(t).strip()]
        normalized = cls(
            record_id=record_id,
            source=str(data.get("source") or "astra"),
            question_type=str(data.get("type") or "concept"),
            difficulty=str(data.get("difficulty") or "Medium"),
            category=str(data.get("category") or "General"),
            topics=topics,
            company_name=company_name,
            question_text=q_text,
            answer_text=str(answer_text) if answer_text is not None else None,
            explanation_text=str(explanation_text) if explanation_text is not None else None,
            options=options,
            solutions=solutions,
            test_cases=test_cases,
            teaching_payload=raw_t,
            synthetic=bool(data.get("synthetic", False)),
        )
        normalized.content_hash = canonical_content_hash(
            normalized.model_dump(exclude={"content_hash"})
        )
        return normalized


class NormalizedHiringGuide(BaseModel):
    """Normalized representation of a Commercial API /hiring recruitment process guide."""

    record_id: str = Field(min_length=1)
    company_name: str = Field(min_length=1)
    hiring_type: Optional[str] = None
    difficulty: Optional[str] = None
    test_platform: Optional[str] = None
    overview: str = ""
    eligibility: Any = Field(default_factory=dict)
    recruitment_rounds: list[Any] = Field(default_factory=list)
    test_sections: list[Any] = Field(default_factory=list)
    interview_rounds: list[Any] = Field(default_factory=list)
    key_topics: list[Any] = Field(default_factory=list)
    preparation_tips: list[Any] | str = Field(default_factory=list)
    careers_url: Optional[str] = None
    last_verified_at: Optional[str] = None
    synthetic: bool = False
    content_hash: str = ""

    @classmethod
    def from_commercial_payload(cls, data: dict[str, Any]) -> "NormalizedHiringGuide":
        assert_no_pii_payload(data)
        record_id = str(data.get("recordId") or "").strip()
        if not record_id:
            raise ValueError("Missing required 'recordId' in hiring payload")

        raw_comp = data.get("company")
        if isinstance(raw_comp, dict):
            company_name = str(raw_comp.get("name") or "").strip()
        else:
            company_name = str(raw_comp or "").strip()
        if not company_name:
            raise ValueError(f"Hiring guide {record_id} missing company name")

        prep_tips = data.get("preparationTips")
        if prep_tips is None:
            prep_tips = []

        normalized = cls(
            record_id=record_id,
            company_name=company_name,
            hiring_type=data.get("hiringType"),
            difficulty=data.get("difficulty"),
            test_platform=data.get("testPlatform"),
            overview=str(data.get("overview") or ""),
            eligibility=data.get("eligibility") or {},
            recruitment_rounds=list(data.get("recruitmentRounds") or []),
            test_sections=list(data.get("testSections") or []),
            interview_rounds=list(data.get("interviewRounds") or []),
            key_topics=list(data.get("keyTopics") or []),
            preparation_tips=prep_tips,
            careers_url=data.get("careersUrl"),
            last_verified_at=data.get("lastVerifiedAt"),
            synthetic=bool(data.get("synthetic", False)),
        )
        normalized.content_hash = canonical_content_hash(
            normalized.model_dump(exclude={"content_hash"})
        )
        return normalized


class NormalizedOpening(BaseModel):
    """Normalized representation of a Commercial API /jobs opening (job or internship)."""

    record_id: str = Field(min_length=1)
    opening_type: Literal["job", "internship"] = "job"
    title: str = Field(min_length=1)
    company_name: str = Field(min_length=1)
    location: Optional[str] = None
    work_mode: Optional[str] = None
    category: Optional[str] = None
    level: Optional[str] = None
    description: str = ""
    apply_url: Optional[str] = None
    experience: Optional[str] = None
    skills: list[str] = Field(default_factory=list)
    salary: Optional[str] = None
    stipend: Optional[str] = None
    duration_months: Optional[int] = None
    has_ppo: Optional[bool] = None
    eligibility: Optional[str] = None
    posted_at: Optional[str] = None
    deadline_at: Optional[str] = None
    fresher_eligible: bool = False
    first_seen_at: Optional[str] = None
    last_seen_at: Optional[str] = None
    synthetic: bool = False
    content_hash: str = ""

    @classmethod
    def from_commercial_payload(cls, data: dict[str, Any]) -> "NormalizedOpening":
        assert_no_pii_payload(data)
        record_id = str(data.get("recordId") or "").strip()
        if not record_id:
            raise ValueError("Missing required 'recordId' in jobs payload")

        title = str(data.get("title") or "").strip()
        if not title:
            raise ValueError(f"Opening {record_id} missing title")

        raw_comp = data.get("company")
        company_name = raw_comp.get("name") if isinstance(raw_comp, dict) else str(raw_comp or "")
        company_name = company_name.strip()
        if not company_name:
            raise ValueError(f"Opening {record_id} missing company name")

        raw_type = str(data.get("type") or "job").strip().lower()
        opening_type: Literal["job", "internship"] = "internship" if "intern" in raw_type else "job"

        level = str(data.get("level") or "").strip() or None
        exp = str(data.get("experience") or "").strip() or None
        fresher = bool(
            (level and any(k in level.lower() for k in ("entry", "fresher", "intern", "graduate")))
            or (exp and any(k in exp.lower() for k in ("0", "fresher", "0-1")))
            or opening_type == "internship"
        )

        salary_val = data.get("salary")
        salary_str = json.dumps(salary_val) if isinstance(salary_val, dict) else (str(salary_val) if salary_val is not None else None)
        stipend_val = data.get("stipend")
        stipend_str = json.dumps(stipend_val) if isinstance(stipend_val, dict) else (str(stipend_val) if stipend_val is not None else None)

        skills = [str(s).strip() for s in (data.get("skills") or []) if str(s).strip()]

        normalized = cls(
            record_id=record_id,
            opening_type=opening_type,
            title=title,
            company_name=company_name,
            location=data.get("location"),
            work_mode=data.get("workMode"),
            category=data.get("category"),
            level=level,
            description=str(data.get("description") or ""),
            apply_url=data.get("applyUrl"),
            experience=exp,
            skills=skills,
            salary=salary_str,
            stipend=stipend_str,
            duration_months=data.get("durationMonths"),
            has_ppo=data.get("hasPpo"),
            eligibility=data.get("eligibility"),
            posted_at=data.get("postedAt") or data.get("firstSeenAt"),
            deadline_at=data.get("deadlineAt") or data.get("applicationDeadline"),
            fresher_eligible=fresher,
            first_seen_at=data.get("firstSeenAt"),
            last_seen_at=data.get("lastSeenAt"),
            synthetic=bool(data.get("synthetic", False)),
        )
        normalized.content_hash = canonical_content_hash(
            normalized.model_dump(exclude={"content_hash"})
        )
        return normalized
