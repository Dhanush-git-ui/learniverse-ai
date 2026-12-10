"""How the core API runs code.

With CODE_RUNNER_URL empty (the default) code runs in this process, exactly as
before the service existed. With CODE_RUNNER_URL set, every call goes to the code
runner service with CODE_RUNNER_SERVICE_TOKEN and a timeout. If the service cannot
be reached the functions return None (or a list of None), which the callers
already report as "code execution is temporarily unavailable"; exams and the
rest of the site keep working. Unset CODE_RUNNER_URL to roll back.
"""
import logging
import threading
import time
from typing import Optional

import requests

from config import settings
from services.service_auth import SERVICE_TOKEN_HEADER

logger = logging.getLogger("learniverse.code_runner.client")

READY_CACHE_SECONDS = 15.0
_ready_cache: dict[bool, tuple[float, dict]] = {}
_ready_lock = threading.Lock()


def remote_url() -> str:
    return (settings.CODE_RUNNER_URL or "").rstrip("/")


def is_remote() -> bool:
    return bool(remote_url())


def _headers() -> dict[str, str]:
    return {SERVICE_TOKEN_HEADER: settings.CODE_RUNNER_SERVICE_TOKEN}


def _post(path: str, payload: dict, timeout: float):
    try:
        resp = requests.post(f"{remote_url()}{path}", json=payload, headers=_headers(), timeout=timeout)
    except requests.RequestException as exc:
        logger.warning("Code runner service unreachable (%s)", type(exc).__name__)
        return None
    if resp.status_code != 200:
        logger.warning("Code runner service returned HTTP %s for %s", resp.status_code, path)
        return None
    try:
        return resp.json().get("result")
    except ValueError:
        logger.warning("Code runner service sent a response that is not JSON")
        return None


def _remote_ready(assessment: bool) -> dict:
    now = time.monotonic()
    with _ready_lock:
        cached = _ready_cache.get(assessment)
        if cached and now - cached[0] < READY_CACHE_SECONDS:
            return cached[1]
    unavailable = {"allowed": [False, "Code execution service is unavailable."],
                   "configured": [False, "Code execution service is unavailable."]}
    try:
        resp = requests.get(f"{remote_url()}/v1/ready", params={"assessment": str(assessment).lower()},
                            headers=_headers(), timeout=5)
        data = resp.json() if resp.status_code == 200 else unavailable
    except (requests.RequestException, ValueError):
        data = unavailable
    with _ready_lock:
        _ready_cache[assessment] = (now, data)
    return data


def execution_allowed(*, assessment: bool = False) -> tuple[bool, str]:
    """Whether code may run now: policy.is_code_execution_allowed, here or on the service."""
    if not is_remote():
        from services.code_runner import policy
        return policy.is_code_execution_allowed(assessment=assessment)
    allowed, reason = _remote_ready(assessment)["allowed"]
    return bool(allowed), str(reason)


def runner_configured(*, assessment: bool = False) -> tuple[bool, str]:
    """Whether the runner is configured: policy.validate_runner_configuration, here or on the service."""
    if not is_remote():
        from services.code_runner import policy
        return policy.validate_runner_configuration(assessment=assessment)
    configured, reason = _remote_ready(assessment)["configured"]
    return bool(configured), str(reason)


def execute(language: str, code: str, stdin: str = "") -> Optional[dict]:
    """Practice run: Judge0, then the development-only fallbacks."""
    if not is_remote():
        from services.code_runner import engine
        return engine.execute_code_via_piston(language, code, stdin)
    return _post("/v1/execute", {"language": language, "code": code, "stdin": stdin},
                 settings.CODE_RUNNER_TIMEOUT_SECONDS)


def execute_cases(language: str, code: str, stdins: list[str]) -> list[Optional[dict]]:
    """Run one program against several inputs. Same length as `stdins`."""
    if not is_remote():
        from services.code_runner import engine
        return engine.execute_stdin_cases(language, code, stdins)
    result = _post("/v1/execute-cases", {"language": language, "code": code, "stdins": stdins},
                   settings.CODE_RUNNER_TIMEOUT_SECONDS * 2)
    if not isinstance(result, list) or len(result) != len(stdins):
        return [None] * len(stdins)
    return result


def execute_judge0(language: str, code: str, stdin: str = "", *, assessment: bool = False) -> Optional[dict]:
    if not is_remote():
        from services.code_runner import engine
        return engine.execute_code_via_judge0(language, code, stdin, assessment=assessment)
    return _post("/v1/judge0", {"language": language, "code": code, "stdin": stdin, "assessment": assessment},
                 settings.CODE_RUNNER_TIMEOUT_SECONDS)


def execute_judge0_batch(language: str, code: str, stdins: list[str], *, assessment: bool = False,
                         poll_timeout_s: float = 12.0) -> Optional[list[dict]]:
    if not is_remote():
        from services.code_runner import engine
        return engine.execute_code_batch_via_judge0(language, code, stdins, assessment=assessment,
                                                    poll_timeout_s=poll_timeout_s)
    result = _post("/v1/judge0-batch", {"language": language, "code": code, "stdins": stdins,
                                        "assessment": assessment, "poll_timeout_s": poll_timeout_s},
                   poll_timeout_s + settings.CODE_RUNNER_TIMEOUT_SECONDS)
    return result if isinstance(result, list) else None
