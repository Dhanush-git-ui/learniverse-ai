"""Code runner service: runs untrusted code for the core API and nothing else.

Start it from the backend folder:
    uvicorn services.code_runner.app:app --port 8100

It has no database access and accepts calls only with CODE_RUNNER_SERVICE_TOKEN.
Judge0 settings (JUDGE0_URL, JUDGE0_API_KEY, CODE_EXECUTION_ENABLED,
CODE_RUNNER_ISOLATION_VERIFIED) are configured on this service, not on the core.
"""
import logging
import threading
from typing import List

from fastapi import Depends, FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from services.code_runner import engine, policy
from services.service_auth import service_token_dependency

logger = logging.getLogger("learniverse.code_runner.service")

MAX_CASES_PER_CALL = 50
_slots = threading.BoundedSemaphore(policy.configured_semaphore_limit())
require_token = service_token_dependency("CODE_RUNNER_SERVICE_TOKEN")

app = FastAPI(title="Learniverse code runner", docs_url=None, redoc_url=None, openapi_url=None)


class ExecuteRequest(BaseModel):
    language: str = Field(max_length=20)
    code: str = Field(max_length=policy.MAX_SOURCE_BYTES * 4)
    stdin: str = Field("", max_length=policy.MAX_STDIN_BYTES * 4)


class CasesRequest(BaseModel):
    language: str = Field(max_length=20)
    code: str = Field(max_length=policy.MAX_SOURCE_BYTES * 4)
    stdins: List[str] = Field(max_length=MAX_CASES_PER_CALL)


class Judge0Request(ExecuteRequest):
    assessment: bool = False


class Judge0BatchRequest(CasesRequest):
    assessment: bool = False
    poll_timeout_s: float = Field(12.0, ge=1.0, le=60.0)


def _run(fn, *args, **kwargs):
    """Bound concurrent executions; callers already retry on 429."""
    if not _slots.acquire(timeout=30):
        raise HTTPException(status_code=429, detail="Code runner is busy. Retry shortly.")
    try:
        return {"result": fn(*args, **kwargs)}
    finally:
        _slots.release()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/v1/ready", dependencies=[Depends(require_token)])
def ready(assessment: bool = Query(False)):
    allowed, allowed_reason = policy.is_code_execution_allowed(assessment=assessment)
    configured, configured_reason = policy.validate_runner_configuration(assessment=assessment)
    return {"allowed": [allowed, allowed_reason], "configured": [configured, configured_reason]}


@app.post("/v1/execute", dependencies=[Depends(require_token)])
def execute(req: ExecuteRequest):
    return _run(engine.execute_code_via_piston, req.language, req.code, req.stdin)


@app.post("/v1/execute-cases", dependencies=[Depends(require_token)])
def execute_cases(req: CasesRequest):
    return _run(engine.execute_stdin_cases, req.language, req.code, req.stdins)


@app.post("/v1/judge0", dependencies=[Depends(require_token)])
def judge0(req: Judge0Request):
    return _run(engine.execute_code_via_judge0, req.language, req.code, req.stdin, assessment=req.assessment)


@app.post("/v1/judge0-batch", dependencies=[Depends(require_token)])
def judge0_batch(req: Judge0BatchRequest):
    return _run(
        engine.execute_code_batch_via_judge0, req.language, req.code, req.stdins,
        assessment=req.assessment, poll_timeout_s=req.poll_timeout_s,
    )
