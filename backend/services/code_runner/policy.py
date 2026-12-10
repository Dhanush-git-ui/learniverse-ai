"""
Centralized execution security policy, resource limits, and fail-closed production gates
for all practice, compiler, and assessment code-execution paths (LEV-003).
"""

import base64
import os
import re
from typing import Optional
from urllib.parse import urlparse

from config import settings

MAX_SOURCE_BYTES = 20_000
MAX_STDIN_BYTES = 64_000
MAX_OUTPUT_CHARS = 50_000
MAX_BATCH_CASES = 20

CPU_TIME_LIMIT_SECONDS = 3.0
WALL_TIME_LIMIT_SECONDS = 5.0
COMPILE_WALL_TIME_SECONDS = 10.0
MEMORY_LIMIT_KB = 262_144  # 256 MB
STACK_LIMIT_KB = 65_536    # 64 MB
MAX_PROCESSES_AND_THREADS = 20
# The JVM starts its own compiler and garbage-collector threads; 20 makes it fail.
JAVA_MAX_PROCESSES_AND_THREADS = 60
MAX_FILE_SIZE_KB = 128

LOCAL_TIMEOUT_EXIT_CODE = 124

JUDGE0_LANGUAGE_IDS: dict[str, int] = {
    "cpp": 54,
    "c++": 54,
    "java": 62,
    "python": 71,
    "py": 71,
    "javascript": 63,
    "js": 63,
}

CANONICAL_LANGUAGES: dict[str, str] = {
    "python": "python",
    "py": "python",
    "javascript": "javascript",
    "js": "javascript",
    "cpp": "cpp",
    "c++": "cpp",
    "java": "java",
}

DEFAULT_JUDGE0_URL = "https://judge0-ce.p.rapidapi.com"
_JAVA_CLASS_PATTERN = re.compile(r"\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)")


def current_env() -> str:
    env = os.environ.get("ENV")
    if env is not None and env.strip():
        return env.strip().lower()
    return str(getattr(settings, "ENV", "production") or "production").strip().lower()


def normalize_language(language: str) -> str:
    key = (language or "").strip().lower()
    canonical = CANONICAL_LANGUAGES.get(key)
    if not canonical:
        raise ValueError(f"Unsupported language '{language}'. Allowed languages: python, javascript, cpp, java.")
    return canonical


def get_judge0_language_id(language: str) -> int:
    canonical = normalize_language(language)
    return JUDGE0_LANGUAGE_IDS[canonical]


def validate_execution_inputs(language: str, code: str, stdin: str = "") -> tuple[str, int]:
    canonical = normalize_language(language)
    try:
        code_bytes = len((code or "").encode("utf-8"))
        stdin_bytes = len((stdin or "").encode("utf-8"))
    except UnicodeEncodeError as error:
        raise ValueError("Source and input must be valid UTF-8.") from error
    if code_bytes > MAX_SOURCE_BYTES:
        raise ValueError(f"Source payload exceeds maximum allowed size ({MAX_SOURCE_BYTES} bytes).")
    if stdin_bytes > MAX_STDIN_BYTES:
        raise ValueError(f"Standard input exceeds maximum allowed size ({MAX_STDIN_BYTES} bytes).")
    return canonical, JUDGE0_LANGUAGE_IDS[canonical]


def truncate_output(text: Optional[str], limit: int = MAX_OUTPUT_CHARS) -> str:
    value = str(text or "")
    if len(value) <= limit:
        return value
    return value[:limit] + "\n...[output truncated]"


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() == "true"


def is_code_execution_allowed(*, assessment: bool = False) -> tuple[bool, str]:
    """Fail closed outside development unless isolated runner verification is explicitly confirmed."""
    env = current_env()
    if env == "development":
        if "CODE_EXECUTION_ENABLED" in os.environ and not _env_bool("CODE_EXECUTION_ENABLED", True):
            return False, "Code execution is disabled by configuration."
        return True, ""

    execution_enabled = _env_bool("CODE_EXECUTION_ENABLED", bool(getattr(settings, "CODE_EXECUTION_ENABLED", False)))
    isolation_verified = _env_bool(
        "CODE_RUNNER_ISOLATION_VERIFIED",
        bool(getattr(settings, "CODE_RUNNER_ISOLATION_VERIFIED", False)),
    )
    if not (execution_enabled and isolation_verified):
        mode = "Assessment grading" if assessment else "Arbitrary code execution"
        return False, f"{mode} is disabled until isolated runner verification is confirmed."
    return True, ""


def is_piston_fallback_allowed() -> bool:
    """External unverified public Piston fallback is prohibited outside development."""
    if current_env() != "development":
        return False
    if "PISTON_FALLBACK_ENABLED" in os.environ:
        return _env_bool("PISTON_FALLBACK_ENABLED", False)
    return bool(getattr(settings, "PISTON_FALLBACK_ENABLED", False))


def is_local_execution_allowed() -> bool:
    """Host subprocess execution is strictly development-only and opt-in."""
    if current_env() != "development":
        return False
    return _env_bool("ALLOW_LOCAL_EXECUTION", False)


def validate_runner_configuration(*, assessment: bool = False) -> tuple[bool, str]:
    """Validate runner endpoint, transport scheme, credentials, and feature gate."""
    allowed, reason = is_code_execution_allowed(assessment=assessment)
    if not allowed:
        return False, reason

    env = current_env()
    url = os.environ.get("JUDGE0_URL", "").strip() or getattr(settings, "JUDGE0_URL", "") or DEFAULT_JUDGE0_URL
    api_key = os.environ.get("JUDGE0_API_KEY", "").strip() or getattr(settings, "JUDGE0_API_KEY", "")
    if not api_key:
        return False, "JUDGE0_API_KEY is not configured."

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not host:
        return False, "Invalid JUDGE0_URL configuration."

    if env != "development":
        if parsed.scheme != "https" and not _env_bool("JUDGE0_ALLOW_INTERNAL_HTTP", False):
            return False, "JUDGE0_URL must use HTTPS outside development."
        if host in {"localhost", "127.0.0.1", "0.0.0.0"} and not _env_bool("CODE_RUNNER_ISOLATION_VERIFIED", False):
            return False, "Localhost runner targets cannot be used outside development without isolation verification."

    return True, ""


def build_judge0_submission_payload(
    language: str,
    code: str,
    stdin: str = "",
    *,
    assessment: bool = False,
) -> dict:
    """Construct a bounded, network-disabled Judge0 payload for both practice and assessment."""
    _, lang_id = validate_execution_inputs(language, code, stdin)
    return {
        "source_code": base64.b64encode((code or "").encode("utf-8")).decode("utf-8"),
        "language_id": lang_id,
        "stdin": base64.b64encode((stdin or "").encode("utf-8")).decode("utf-8"),
        "enable_network": False,
        "cpu_time_limit": CPU_TIME_LIMIT_SECONDS,
        "wall_time_limit": WALL_TIME_LIMIT_SECONDS,
        "memory_limit": MEMORY_LIMIT_KB,
        "stack_limit": STACK_LIMIT_KB,
        "max_processes_and_or_threads": (
            JAVA_MAX_PROCESSES_AND_THREADS if lang_id == JUDGE0_LANGUAGE_IDS["java"] else MAX_PROCESSES_AND_THREADS
        ),
        "max_file_size": MAX_FILE_SIZE_KB,
        "redirect_stderr_to_stdout": False,
    }


def extract_safe_java_class_name(code: str) -> str:
    match = _JAVA_CLASS_PATTERN.search(code or "")
    candidate = match.group(1) if match else "Solution"
    return candidate if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", candidate) else "Solution"


def sanitized_subprocess_env(workdir: str) -> dict[str, str]:
    """Minimal environment stripped of application secrets, pointing temp/home into isolated workdir."""
    safe_env: dict[str, str] = {}
    for var in ("PATH", "SystemRoot", "SYSTEMROOT", "SystemDrive", "SYSTEMDRIVE"):
        val = os.environ.get(var)
        if val:
            safe_env[var] = val
    safe_env["TEMP"] = workdir
    safe_env["TMP"] = workdir
    safe_env["TMPDIR"] = workdir
    safe_env["HOME"] = workdir
    safe_env["PYTHONNOUSERSITE"] = "1"
    safe_env["PYTHONDONTWRITEBYTECODE"] = "1"
    return safe_env


def configured_semaphore_limit(settings_obj=None) -> int:
    src = settings_obj or settings
    raw = os.environ.get("CODE_EXECUTION_SEMAPHORE_LIMIT")
    if raw is not None and raw.strip():
        try:
            limit = int(raw.strip())
        except ValueError:
            limit = int(getattr(src, "CODE_EXECUTION_SEMAPHORE_LIMIT", 50))
    else:
        limit = int(getattr(src, "CODE_EXECUTION_SEMAPHORE_LIMIT", 50))
    return max(1, min(limit, 500))
