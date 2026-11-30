"""Offline synthetic Astra Commercial API v1 emulator (httpx.AsyncBaseTransport).

Matches Astra's documented specification from https://datasets.useastra.in/:
- Strictly returns 1 full record per POST request
- Supports cursor-based pagination + terminal empty page (status 200, data null, not charged)
- Enforces Authorization: Bearer astra_dev_... and Idempotency-Key header
- Enforces <= 2048 byte body and forbids 'limit' / 'offset' / unknown fields (400 invalid_input)
- Enforces idempotency replay & 409 intent_conflict
- Supports GET /api/commercial/v1/<dataset>/discovery?<filters>
- Supports fault injection for deterministic QA testing (429 Retry-After, 503 source_unavailable, etc.)
"""
from __future__ import annotations

import base64
import hashlib
import json
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

ALLOWED_FILTER_KEYS: dict[str, set[str]] = {
    "jobs": {"q", "location", "category", "level", "company", "topic", "difficulty", "kind"},
    "hiring": {"q", "location", "category", "level", "company", "topic", "source", "difficulty"},
    "study": {"q", "location", "category", "level", "company", "topic", "source", "difficulty"},
}

DATASET_PRICES_PAISE = {
    "jobs": 100,
    "study": 1_500,
    "hiring": 2_500,
}


def default_synthetic_study_records() -> list[dict[str, Any]]:
    return [
        {
            "recordId": "syn_study_001",
            "source": "dsa",
            "type": "coding_problem",
            "difficulty": "Medium",
            "category": "Backend Engineering",
            "topics": ["Arrays", "Hash Table"],
            "company": {"name": "Amazon"},
            "synthetic": True,
            "question": {
                "title": "Synthetic Two Sum Indices Variant",
                "text": "Given an integer array nums and integer target, return indices of two elements summing to target.",
                "testCases": [{"input": "nums=[2,7,11,15], target=9", "output": "[0,1]"}],
            },
            "teaching": {
                "answer": "Store complements in a dictionary for O(n) single-pass lookup.",
                "explanation": "Avoid O(n^2) nested loops by mapping seen values to indices.",
                "solutions": {"python": "seen={}; ..."},
            },
        },
        {
            "recordId": "syn_study_002",
            "source": "dsa",
            "type": "coding_problem",
            "difficulty": "Hard",
            "category": "Systems & Platform",
            "topics": ["Sliding Window", "Heap"],
            "company": {"name": "Google"},
            "synthetic": True,
            "question": {
                "title": "Synthetic Sliding Window Maximum",
                "text": "Compute the maximum inside every contiguous window of size k across an array.",
                "testCases": [{"input": "nums=[1,3,-1,-3,5], k=3", "output": "[3,3,5]"}],
            },
            "teaching": {
                "answer": "Maintain a monotonic decreasing deque of candidate indices.",
                "explanation": "Pop smaller elements from back and out-of-window indices from front in O(n) total.",
                "solutions": {"python": "from collections import deque ..."},
            },
        },
        {
            "recordId": "syn_study_003",
            "source": "interview",
            "type": "interview_qa",
            "difficulty": "Medium",
            "category": "Backend Engineering",
            "topics": ["Concurrency", "Databases"],
            "company": {"name": "Razorpay"},
            "synthetic": True,
            "question": {
                "text": "How do database idempotency keys prevent double-charging during payment retries?",
            },
            "teaching": {
                "answer": "Store unique client key + request hash atomically before executing side effects.",
                "explanation": "Return cached outcome when key + payload match; reject conflicting payloads with 409.",
            },
        },
        {
            "recordId": "syn_study_004",
            "source": "aptitude",
            "type": "mcq",
            "difficulty": "Easy",
            "category": "Quantitative Aptitude",
            "topics": ["Time and Work"],
            "company": {"name": "TCS"},
            "synthetic": True,
            "question": {
                "text": "Worker A completes a task in 12 days and Worker B in 18 days. How long working together?",
                "options": ["6.2 days", "7.2 days", "8.0 days", "9.5 days"],
                "correctOption": "7.2 days",
            },
            "teaching": {
                "answer": "7.2 days",
                "explanation": "Combined rate is 1/12 + 1/18 = 5/36 per day -> 36/5 = 7.2 days.",
            },
        },
        {
            "recordId": "syn_study_005",
            "source": "sql",
            "type": "sql_query",
            "difficulty": "Medium",
            "category": "Data Engineering",
            "topics": ["Window Functions", "SQL Joins"],
            "company": {"name": "Flipkart"},
            "synthetic": True,
            "question": {
                "text": "Write an SQL query returning top 2 earners per department using DENSE_RANK().",
            },
            "teaching": {
                "answer": "Use CTE with DENSE_RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC).",
                "explanation": "DENSE_RANK avoids skipping ties unlike ROW_NUMBER.",
            },
        },
        {
            "recordId": "syn_study_006",
            "source": "core-cs",
            "type": "concept_qa",
            "difficulty": "Medium",
            "category": "Backend Engineering",
            "topics": ["Operating Systems", "Networking"],
            "company": None,
            "synthetic": True,
            "question": {
                "text": "Explain the difference between TCP three-way handshake and TLS 1.3 handshake.",
            },
            "teaching": {
                "answer": "TCP establishes reliable transport (SYN/SYN-ACK/ACK); TLS 1.3 negotiates encryption in 1-RTT.",
                "explanation": "TLS 1.3 cuts round trips compared to TLS 1.2 by sending key share in ClientHello.",
            },
        },
        {
            "recordId": "syn_study_007",
            "source": "hld",
            "type": "system_design",
            "difficulty": "Hard",
            "category": "Systems & Platform",
            "topics": ["Distributed Systems", "Rate Limiting"],
            "company": {"name": "Stripe"},
            "synthetic": True,
            "question": {
                "text": "Design a distributed token-bucket rate limiter supporting per-tenant burst quotas.",
            },
            "teaching": {
                "answer": "Use Redis Lua atomic script tracking tokens + timestamp per tenant shard.",
                "explanation": "Atomic check-and-decrement prevents race conditions under concurrent API traffic.",
            },
        },
        {
            "recordId": "syn_study_008",
            "source": "lld",
            "type": "object_design",
            "difficulty": "Medium",
            "category": "Backend Engineering",
            "topics": ["Design Patterns", "OOP"],
            "company": {"name": "Swiggy"},
            "synthetic": True,
            "question": {
                "text": "Design classes and state transitions for a multi-elevator dispatcher controller.",
            },
            "teaching": {
                "answer": "Separate DispatcherStrategy, ElevatorCar state machine, and RequestQueue.",
                "explanation": "Strategy pattern enables swapping SCAN/LOOK scheduling cleanly.",
            },
        },
        {
            "recordId": "syn_study_009",
            "source": "data-eng",
            "type": "concept_qa",
            "difficulty": "Medium",
            "category": "Data Engineering",
            "topics": ["Spark", "Partitioning"],
            "company": None,
            "synthetic": True,
            "question": {
                "text": "Why does salting skewed join keys mitigate Spark straggler tasks?",
            },
            "teaching": {
                "answer": "Appending random salt prefixes spreads hot keys evenly across executor partitions.",
                "explanation": "Replicate the smaller dimension table by N salt buckets, then aggregate twice.",
            },
        },
        {
            "recordId": "syn_study_010",
            "source": "uiux",
            "type": "concept_qa",
            "difficulty": "Easy",
            "category": "Product Design",
            "topics": ["Accessibility", "Usability"],
            "company": None,
            "synthetic": True,
            "question": {
                "text": "What WCAG contrast ratio is required for normal body text under AA compliance?",
            },
            "teaching": {
                "answer": "4.5:1 minimum contrast ratio for normal text (3:1 for large text).",
                "explanation": "Ensures readability for users with low vision or color deficiency.",
            },
        },
        {
            "recordId": "syn_study_011",
            "source": "scenario",
            "type": "scenario_qa",
            "difficulty": "Medium",
            "category": "DevOps & SRE",
            "topics": ["Incident Response", "Database Locks"],
            "company": {"name": "Zerodha"},
            "synthetic": True,
            "question": {
                "text": "Latency spikes 10x immediately after deploying a schema migration on a busy table. How do you triage?",
            },
            "teaching": {
                "answer": "Inspect pg_stat_activity for ACCESS EXCLUSIVE lock waits and roll back / kill blocking DDL.",
                "explanation": "Long lock queues stall ordinary SELECT/UPDATE queries behind waiting ALTER statements.",
            },
        },
        {
            "recordId": "syn_study_012",
            "source": "oop",
            "type": "concept_card",
            "difficulty": "Easy",
            "category": "Software Foundations",
            "topics": ["SOLID", "Polymorphism"],
            "company": None,
            "synthetic": True,
            "question": {
                "text": "Summarize Liskov Substitution Principle with an engineering counter-example.",
            },
            "teaching": {
                "answer": "Subtypes must preserve behavioral contracts of base types without unexpected exceptions.",
                "explanation": "Having ReadOnlyStream inherit WritableStream.write() violating expectations breaks LSP.",
            },
        },
    ]


def default_synthetic_hiring_records() -> list[dict[str, Any]]:
    return [
        {
            "recordId": "syn_hiring_tcs",
            "company": {"name": "TCS"},
            "hiringType": "Campus & Off-Campus NQT",
            "difficulty": "Medium",
            "testPlatform": "TCS iON",
            "overview": "Synthetic TCS Ninja/Digital/Prime fresher assessment & interview structure.",
            "eligibility": {"degrees": ["B.Tech", "M.Tech", "MCA"], "minCgpa": 6.0},
            "recruitmentRounds": ["Foundation Test", "Advanced Coding", "Technical + HR Interview"],
            "testSections": [{"name": "Numerical Ability", "minutes": 25}, {"name": "Coding", "minutes": 90}],
            "interviewRounds": ["TR + MR + HR Panel"],
            "keyTopics": ["Quantitative Aptitude", "Arrays", "SQL", "OOP"],
            "preparationTips": ["Focus on accuracy in NQT Foundation before attempting Prime coding."],
            "careersUrl": "https://example.invalid/careers/tcs-synthetic",
            "lastVerifiedAt": "2026-11-01T00:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_hiring_amazon",
            "company": {"name": "Amazon"},
            "hiringType": "SDE-1 / University Grad",
            "difficulty": "Hard",
            "testPlatform": "HackerRank",
            "overview": "Synthetic Amazon OA + Loop interview guide centered on DSA and Leadership Principles.",
            "eligibility": {"degrees": ["B.E.", "B.Tech", "M.S."], "maxBacklogs": 0},
            "recruitmentRounds": ["Online Assessment", "3x Technical Loop", "Bar Raiser"],
            "testSections": [{"name": "2 Coding Problems", "minutes": 70}, {"name": "Work Simulation", "minutes": 20}],
            "interviewRounds": ["DSA & Problem Solving", "LLD & OOD", "Bar Raiser Behavioral"],
            "keyTopics": ["Graphs", "Dynamic Programming", "Trees", "Leadership Principles"],
            "preparationTips": ["Prepare 2 STAR stories per Leadership Principle alongside clean code."],
            "careersUrl": "https://example.invalid/careers/amazon-synthetic",
            "lastVerifiedAt": "2026-11-10T00:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_hiring_razorpay",
            "company": {"name": "Razorpay"},
            "hiringType": "Backend Engineer Fintech Track",
            "difficulty": "Medium-Hard",
            "testPlatform": "HackerEarth",
            "overview": "Synthetic Razorpay backend hiring guide emphasizing machine coding and API reliability.",
            "eligibility": {"experienceYears": "0-3"},
            "recruitmentRounds": ["Machine Coding", "DSA + Concurrency", "Hiring Manager"],
            "testSections": [{"name": "Practical API Coding", "minutes": 90}],
            "interviewRounds": ["Code Walkthrough", "System Reliability"],
            "keyTopics": ["REST APIs", "Idempotency", "SQL Transactions"],
            "preparationTips": ["Write modular production-style Python/Go/Java code with unit tests."],
            "careersUrl": "https://example.invalid/careers/razorpay-synthetic",
            "lastVerifiedAt": "2026-11-12T00:00:00Z",
            "synthetic": True,
        },
    ]


def default_synthetic_jobs_records() -> list[dict[str, Any]]:
    return [
        {
            "recordId": "syn_job_001",
            "type": "job",
            "title": "Backend Engineer (Synthetic)",
            "company": {"name": "Acme Cloud Systems"},
            "location": "Bengaluru",
            "workMode": "Hybrid",
            "category": "Backend Engineering",
            "level": "Entry Level",
            "experience": "0-2 years",
            "skills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
            "salary": "12-16 LPA",
            "eligibility": "B.Tech/B.E. CS/IT 2025/2026 graduates",
            "description": "Build scalable REST ingestion services and telemetry workers.",
            "applyUrl": "https://example.invalid/jobs/syn_job_001",
            "postedAt": "2026-11-25T09:00:00Z",
            "deadlineAt": "2026-12-20T23:59:59Z",
            "firstSeenAt": "2026-11-25T09:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_job_002",
            "type": "job",
            "title": "Data Engineer I (Synthetic)",
            "company": {"name": "DataPulse Analytics"},
            "location": "Hyderabad",
            "workMode": "Remote",
            "category": "Data Engineering",
            "level": "Fresher",
            "experience": "0-1 years",
            "skills": ["Python", "SQL", "BigQuery", "Apache Airflow"],
            "salary": "10-14 LPA",
            "eligibility": "Strong SQL and ETL pipeline fundamentals",
            "description": "Design incremental batch ELT pipelines and staging quality monitors.",
            "applyUrl": "https://example.invalid/jobs/syn_job_002",
            "postedAt": "2026-11-26T10:00:00Z",
            "deadlineAt": "2026-12-25T23:59:59Z",
            "firstSeenAt": "2026-11-26T10:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_job_003",
            "type": "job",
            "title": "Frontend React Developer (Synthetic)",
            "company": {"name": "PixelCraft UI"},
            "location": "Pune",
            "workMode": "Onsite",
            "category": "Frontend Engineering",
            "level": "Mid Level",
            "experience": "2-4 years",
            "skills": ["TypeScript", "React", "Next.js", "TailwindCSS"],
            "salary": "15-20 LPA",
            "eligibility": "2+ years building responsive web apps",
            "description": "Lead design-system components and interactive student dashboards.",
            "applyUrl": "https://example.invalid/jobs/syn_job_003",
            "postedAt": "2026-11-24T08:00:00Z",
            "deadlineAt": "2026-12-18T23:59:59Z",
            "firstSeenAt": "2026-11-24T08:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_job_004",
            "type": "job",
            "title": "Applied AI Engineer (Synthetic)",
            "company": {"name": "LearnSphere Labs"},
            "location": "Bengaluru",
            "workMode": "Hybrid",
            "category": "AI & ML Engineering",
            "level": "Entry Level",
            "experience": "0-2 years",
            "skills": ["Python", "RAG", "LLM Evaluation", "PyTorch"],
            "salary": "16-22 LPA",
            "eligibility": "B.Tech/M.Tech with NLP/RAG project portfolio",
            "description": "Build grounded adaptive tutoring agents and retrieval evaluation suites.",
            "applyUrl": "https://example.invalid/jobs/syn_job_004",
            "postedAt": "2026-11-27T11:00:00Z",
            "deadlineAt": "2026-12-30T23:59:59Z",
            "firstSeenAt": "2026-11-27T11:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_intern_001",
            "type": "internship",
            "title": "Software Engineering Intern (Synthetic)",
            "company": {"name": "Acme Cloud Systems"},
            "location": "Bengaluru",
            "workMode": "Hybrid",
            "category": "Backend Engineering",
            "level": "Intern",
            "experience": "0 years",
            "skills": ["Python", "REST APIs", "Git"],
            "stipend": "45000 INR/month",
            "durationMonths": 6,
            "hasPpo": True,
            "eligibility": "Pre-final / final year CS undergraduates",
            "description": "Contribute to microservice observability and automated API tests.",
            "applyUrl": "https://example.invalid/jobs/syn_intern_001",
            "postedAt": "2026-11-27T12:00:00Z",
            "deadlineAt": "2026-12-15T23:59:59Z",
            "firstSeenAt": "2026-11-27T12:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
        {
            "recordId": "syn_intern_002",
            "type": "internship",
            "title": "Data Analytics Intern (Synthetic)",
            "company": {"name": "DataPulse Analytics"},
            "location": "Remote",
            "workMode": "Remote",
            "category": "Data & Business Analytics",
            "level": "Intern",
            "experience": "0 years",
            "skills": ["SQL", "Python", "Pandas"],
            "stipend": "30000 INR/month",
            "durationMonths": 3,
            "hasPpo": True,
            "eligibility": "Any quantitative discipline graduate/undergraduate",
            "description": "Clean marketplace cohorts and build weekly Funnel metrics.",
            "applyUrl": "https://example.invalid/jobs/syn_intern_002",
            "postedAt": "2026-11-28T07:00:00Z",
            "deadlineAt": "2026-12-22T23:59:59Z",
            "firstSeenAt": "2026-11-28T07:00:00Z",
            "lastSeenAt": "2026-11-29T09:00:00Z",
            "synthetic": True,
        },
    ]


class SyntheticAstraTransport(httpx.AsyncBaseTransport):
    """In-process ASGI-free HTTPX transport implementing Astra Commercial v1 contracts for development/testing."""

    def __init__(self, expected_key_prefix: str = "astra_dev_"):
        self.expected_key_prefix = expected_key_prefix
        self.datasets: dict[str, list[dict[str, Any]]] = {
            "study": default_synthetic_study_records(),
            "hiring": default_synthetic_hiring_records(),
            "jobs": default_synthetic_jobs_records(),
        }
        # Idempotency cache: (api_key, endpoint, idempotency_key) -> (request_hash, status_code, body_dict)
        self._idempotency_store: dict[tuple[str, str, str], tuple[str, int, dict[str, Any]]] = {}
        self.monthly_call_cap = 50_000
        self.calls_this_month = 0
        self.request_log: list[dict[str, Any]] = []

        # Fault-injection hooks for comprehensive QA testing
        self.inject_429_count = 0
        self.inject_503_count = 0
        self.inject_503_unconfirmed_count = 0
        self.force_too_many_matches = False
        self.fail_on_call_number: int | None = None

    def _matches_filters(self, dataset: str, rec: dict[str, Any], filters: dict[str, str]) -> bool:
        for k, v in filters.items():
            needle = v.strip().lower()
            if not needle:
                continue
            if k == "q":
                blob = json.dumps(rec, ensure_ascii=False).lower()
                if needle not in blob:
                    return False
            elif k == "kind" and dataset == "jobs":
                if str(rec.get("type", "")).lower() != needle:
                    return False
            elif k == "company":
                comp = rec.get("company")
                comp_name = comp.get("name", "") if isinstance(comp, dict) else str(comp or "")
                if needle != comp_name.lower():
                    return False
            elif k == "topic":
                topics = rec.get("topics") or rec.get("keyTopics") or rec.get("skills") or []
                if not any(needle == str(t).lower() for t in topics):
                    return False
            else:
                if needle != str(rec.get(k, "")).lower():
                    return False
        return True

    def _discovery_filters(self, dataset: str, rows: list[dict[str, Any]]) -> dict[str, list[str]]:
        def unique_vals(getter) -> list[str]:
            seen: dict[str, str] = {}
            for r in rows:
                val = getter(r)
                vals = val if isinstance(val, list) else ([val] if val else [])
                for item in vals:
                    s = str(item).strip()
                    if s and s.lower() not in seen:
                        seen[s.lower()] = s
            return sorted(seen.values())

        out: dict[str, list[str]] = {
            "category": unique_vals(lambda r: r.get("category")),
            "difficulty": unique_vals(lambda r: r.get("difficulty")),
            "company": unique_vals(
                lambda r: r["company"].get("name") if isinstance(r.get("company"), dict) else r.get("company")
            ),
        }
        if dataset == "jobs":
            out["kind"] = unique_vals(lambda r: r.get("type"))
            out["level"] = unique_vals(lambda r: r.get("level"))
            out["location"] = unique_vals(lambda r: r.get("location"))
        elif dataset == "study":
            out["source"] = unique_vals(lambda r: r.get("source"))
            out["topic"] = unique_vals(lambda r: r.get("topics"))
        elif dataset == "hiring":
            out["topic"] = unique_vals(lambda r: r.get("keyTopics"))
            out["level"] = unique_vals(lambda r: r.get("hiringType"))
        return {k: v for k, v in out.items() if v}

    @staticmethod
    def _encode_cursor(idx: int) -> str:
        payload = json.dumps({"offset": idx}).encode("utf-8")
        return base64.urlsafe_b64encode(payload).decode("ascii")

    @staticmethod
    def _decode_cursor(cursor: str) -> int:
        try:
            raw = base64.urlsafe_b64decode(cursor.encode("ascii"))
            obj = json.loads(raw.decode("utf-8"))
            offset = int(obj["offset"])
            if offset < 0:
                raise ValueError("negative offset")
            return offset
        except Exception as exc:
            raise ValueError("stale_cursor") from exc

    def _json_response(
        self,
        status_code: int,
        payload: dict[str, Any],
        extra_headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        req_id = payload.get("meta", {}).get("requestId") or str(uuid.uuid4())
        headers = {
            "content-type": "application/json",
            "x-astra-api-version": "v1",
            "x-request-id": req_id,
            "x-monthly-limit": str(self.monthly_call_cap),
            "x-monthly-remaining": str(max(0, self.monthly_call_cap - self.calls_this_month)),
            "x-monthly-reset": "2026-12-01T00:00:00Z",
        }
        if extra_headers:
            headers.update(extra_headers)
        return httpx.Response(status_code=status_code, json=payload, headers=headers)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        req_id = str(uuid.uuid4())
        parsed = urlparse(str(request.url))
        path = parsed.path.rstrip("/")
        method = request.method.upper()
        self.calls_this_month += 1
        self.request_log.append({"method": method, "path": path, "call_index": self.calls_this_month})

        # Auth check
        auth = request.headers.get("authorization", "")
        if not auth.startswith("Bearer "):
            return self._json_response(
                401,
                {"status": 401, "data": None, "error": "Missing or invalid Bearer token", "code": "inactive_key", "meta": {"requestId": req_id}},
            )
        token = auth.removeprefix("Bearer ").strip()
        if not token.startswith(self.expected_key_prefix):
            return self._json_response(
                401,
                {"status": 401, "data": None, "error": "Inactive or invalid API key for synthetic development environment", "code": "inactive_key", "meta": {"requestId": req_id}},
            )

        # Injected failures (rate limit / transient unavailability)
        if self.fail_on_call_number is not None and self.calls_this_month == self.fail_on_call_number:
            self.fail_on_call_number = None
            return self._json_response(
                503,
                {"status": 503, "data": None, "error": "Injected deterministic failure", "code": "source_unavailable", "meta": {"requestId": req_id, "outcomeUnconfirmed": False}},
            )
        if self.inject_429_count > 0:
            self.inject_429_count -= 1
            return self._json_response(
                429,
                {"status": 429, "data": None, "error": "Too many requests", "code": "rate_limited", "meta": {"requestId": req_id}},
                extra_headers={"Retry-After": "0.05"},
            )
        if self.inject_503_unconfirmed_count > 0:
            self.inject_503_unconfirmed_count -= 1
            return self._json_response(
                503,
                {"status": 503, "data": None, "error": "Upstream write outcome unconfirmed", "code": "source_unavailable", "meta": {"requestId": req_id, "outcomeUnconfirmed": True}},
            )
        if self.inject_503_count > 0:
            self.inject_503_count -= 1
            return self._json_response(
                503,
                {"status": 503, "data": None, "error": "Temporary upstream outage", "code": "source_unavailable", "meta": {"requestId": req_id, "outcomeUnconfirmed": False}},
            )

        parts = [p for p in path.split("/") if p]
        # Expect /api/commercial/v1/<dataset> or /api/commercial/v1/<dataset>/discovery
        if len(parts) not in (4, 5) or parts[:3] != ["api", "commercial", "v1"]:
            return self._json_response(404, {"status": 404, "data": None, "error": "Unknown route", "meta": {"requestId": req_id}})

        dataset = parts[3]
        if dataset not in self.datasets:
            return self._json_response(403, {"status": 403, "data": None, "error": "Dataset denied", "code": "dataset_denied", "meta": {"requestId": req_id}})

        is_discovery = len(parts) == 5 and parts[4] == "discovery"
        if is_discovery:
            if method != "GET":
                return self._json_response(405, {"status": 405, "data": None, "error": "Discovery requires GET", "meta": {"requestId": req_id}})
            qs = parse_qs(parsed.query)
            filters = {k: vals[0] for k, vals in qs.items() if vals}
            bad = set(filters) - ALLOWED_FILTER_KEYS[dataset]
            if bad:
                return self._json_response(400, {"status": 400, "data": None, "error": f"Unknown filter parameters: {sorted(bad)}", "code": "invalid_input", "meta": {"requestId": req_id}})
            matched = [r for r in self.datasets[dataset] if self._matches_filters(dataset, r, filters)]
            all_rows = self.datasets[dataset]
            return self._json_response(
                200,
                {
                    "status": 200,
                    "data": {
                        "count": len(matched),
                        "observedAt": datetime.now(timezone.utc).isoformat(),
                        "filters": self._discovery_filters(dataset, all_rows),
                    },
                    "meta": {"environment": "development", "requestId": req_id},
                },
            )

        # POST /api/commercial/v1/<dataset>
        if method != "POST":
            return self._json_response(405, {"status": 405, "data": None, "error": "Delivery requires POST", "meta": {"requestId": req_id}})

        idem_key = request.headers.get("idempotency-key", "").strip()
        if not idem_key:
            return self._json_response(400, {"status": 400, "data": None, "error": "Missing Idempotency-Key header", "code": "invalid_input", "meta": {"requestId": req_id}})

        raw_bytes = request.content or b"{}"
        if len(raw_bytes) > 2048:
            return self._json_response(400, {"status": 400, "data": None, "error": "Request body exceeds 2048 bytes", "code": "invalid_input", "meta": {"requestId": req_id}})

        try:
            body_obj = json.loads(raw_bytes.decode("utf-8") or "{}")
            if not isinstance(body_obj, dict):
                raise ValueError("not an object")
        except Exception:
            return self._json_response(400, {"status": 400, "data": None, "error": "Invalid JSON object", "code": "invalid_input", "meta": {"requestId": req_id}})

        unknown_top = set(body_obj.keys()) - {"filters", "cursor"}
        if unknown_top:
            return self._json_response(
                400,
                {"status": 400, "data": None, "error": f"Forbidden/unknown keys in request body: {sorted(unknown_top)}", "code": "invalid_input", "meta": {"requestId": req_id}},
            )

        req_hash = hashlib.sha256(json.dumps(body_obj, sort_keys=True).encode("utf-8")).hexdigest()
        cache_key = (token, path, idem_key)
        if cache_key in self._idempotency_store:
            prev_hash, prev_status, prev_body = self._idempotency_store[cache_key]
            if prev_hash != req_hash:
                return self._json_response(
                    409,
                    {"status": 409, "data": None, "error": "Idempotency key reused with different body", "code": "intent_conflict", "meta": {"requestId": req_id}},
                )
            replayed = deepcopy(prev_body)
            if isinstance(replayed.get("meta"), dict):
                replayed["meta"]["replayed"] = True
                replayed["meta"]["billedThisAttemptPaise"] = 0
                replayed["meta"]["requestId"] = req_id
            return self._json_response(prev_status, replayed)

        filters_obj = body_obj.get("filters") or {}
        if not isinstance(filters_obj, dict):
            return self._json_response(400, {"status": 400, "data": None, "error": "filters must be an object", "code": "invalid_input", "meta": {"requestId": req_id}})
        bad_filters = set(filters_obj.keys()) - ALLOWED_FILTER_KEYS[dataset]
        if bad_filters:
            return self._json_response(400, {"status": 400, "data": None, "error": f"Unknown filter keys: {sorted(bad_filters)}", "code": "invalid_input", "meta": {"requestId": req_id}})

        if self.force_too_many_matches:
            return self._json_response(
                400,
                {"status": 400, "data": None, "error": "More than 10,000 matching records; refine filters", "code": "too_many_matches", "meta": {"requestId": req_id}},
            )

        matched = [r for r in self.datasets[dataset] if self._matches_filters(dataset, r, {k: str(v) for k, v in filters_obj.items() if v is not None})]
        cursor = body_obj.get("cursor")
        idx = 0
        if cursor is not None:
            try:
                idx = self._decode_cursor(str(cursor))
            except ValueError:
                return self._json_response(
                    409,
                    {"status": 409, "data": None, "error": "Stale or invalid cursor", "code": "stale_cursor", "meta": {"requestId": req_id}},
                )

        if idx >= len(matched):
            resp_body = {
                "status": 200,
                "data": None,
                "error": None,
                "meta": {
                    "environment": "development",
                    "empty": True,
                    "replayed": False,
                    "billedThisAttemptPaise": 0,
                    "nextCursor": None,
                    "outcomeUnconfirmed": False,
                    "requestId": req_id,
                },
            }
            self._idempotency_store[cache_key] = (req_hash, 200, deepcopy(resp_body))
            return self._json_response(200, resp_body)

        record = deepcopy(matched[idx])
        next_cursor = self._encode_cursor(idx + 1)
        resp_body = {
            "status": 200,
            "data": record,
            "error": None,
            "meta": {
                "environment": "development",
                "empty": False,
                "replayed": False,
                "billedThisAttemptPaise": 0,  # Development environment is free synthetic data
                "nextCursor": next_cursor,
                "outcomeUnconfirmed": False,
                "requestId": req_id,
            },
        }
        self._idempotency_store[cache_key] = (req_hash, 200, deepcopy(resp_body))
        return self._json_response(200, resp_body)
