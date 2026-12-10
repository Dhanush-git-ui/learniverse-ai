"""Run code: Judge0 first, then the development-only Piston and local runners."""
import logging
import os
import sys
from typing import Any, Optional

from config import settings
from services.code_runner.compare import format_stdin_adapter

logger = logging.getLogger("learniverse.code_runner")

def _run_sandboxed_dev_subprocess(cmd: list[str], *, workdir: str, safe_env: dict[str, str], stdin: str = "", timeout_s: float = 5.0, preexec=None):
    import signal
    import subprocess
    from services.code_runner.policy import LOCAL_TIMEOUT_EXIT_CODE, truncate_output

    popen_kwargs: dict[str, Any] = {
        "cwd": workdir,
        "env": safe_env,
        "stdin": subprocess.PIPE,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
    }
    if sys.platform != "win32":
        popen_kwargs["preexec_fn"] = preexec
        popen_kwargs["start_new_session"] = True

    proc = subprocess.Popen(cmd, **popen_kwargs)
    try:
        out, err = proc.communicate(input=stdin, timeout=timeout_s)
        return truncate_output(out), truncate_output(err), proc.returncode
    except subprocess.TimeoutExpired:
        try:
            if sys.platform != "win32":
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            else:
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=5)
        except Exception:
            proc.kill()
        try:
            proc.communicate(timeout=2)
        except Exception:
            pass
        return "", f"Time Limit Exceeded (Timeout > {int(timeout_s)}s)", LOCAL_TIMEOUT_EXIT_CODE


def execute_code_locally(language: str, code: str, stdin: str = "") -> dict:
    from services.code_runner.policy import (
        COMPILE_WALL_TIME_SECONDS,
        MAX_FILE_SIZE_KB,
        WALL_TIME_LIMIT_SECONDS,
        extract_safe_java_class_name,
        is_local_execution_allowed,
        sanitized_subprocess_env,
        truncate_output,
        validate_execution_inputs,
    )

    # Local execution is strictly development-only and opt-in.
    if not is_local_execution_allowed():
        return {
            "run": {
                "stdout": "",
                "stderr": "Local execution is disabled on this host. Enable ALLOW_LOCAL_EXECUTION=true and ENV=development to allow it (development only).",
                "code": 1,
            }
        }

    try:
        lang, _ = validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        return {"run": {"stdout": "", "stderr": str(err), "code": 1}}

    import tempfile

    preexec = None
    if sys.platform != "win32":
        def set_resource_limits():
            try:
                import resource
                resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
                # CPU limit is only a backstop: it must stay above the wall-clock limit so the
                # wall-clock timeout always wins and reports the deterministic exit code 124.
                cpu_backstop = int(WALL_TIME_LIMIT_SECONDS) + 3
                resource.setrlimit(resource.RLIMIT_CPU, (cpu_backstop, cpu_backstop))
                resource.setrlimit(resource.RLIMIT_NPROC, (20, 20))
                resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_FILE_SIZE_KB * 1024, MAX_FILE_SIZE_KB * 1024))
            except Exception as limit_err:
                logger.warning("[LOCAL RUNNER] Failed to apply rlimits (%s)", type(limit_err).__name__)
        preexec = set_resource_limits

    with tempfile.TemporaryDirectory(prefix="lv_exec_") as workdir:
        safe_env = sanitized_subprocess_env(workdir)
        try:
            if lang == "python":
                script_path = os.path.join(workdir, "main.py")
                with open(script_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                py_bin = sys.executable or "python"
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    [py_bin, "-I", script_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "javascript":
                script_path = os.path.join(workdir, "main.js")
                with open(script_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    ["node", script_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "cpp":
                src_path = os.path.join(workdir, "main.cpp")
                bin_name = "main.exe" if sys.platform == "win32" else "main.out"
                exe_path = os.path.join(workdir, bin_name)
                with open(src_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                _, comp_err, comp_code = _run_sandboxed_dev_subprocess(
                    ["g++", src_path, "-o", exe_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    timeout_s=COMPILE_WALL_TIME_SECONDS,
                    preexec=preexec,
                )
                if comp_code != 0:
                    return {
                        "run": {
                            "stdout": "",
                            "stderr": truncate_output("Compilation Error:\n" + comp_err),
                            "code": comp_code,
                        }
                    }
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    [exe_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "java":
                class_name = extract_safe_java_class_name(code)
                java_file = os.path.join(workdir, f"{class_name}.java")
                with open(java_file, "w", encoding="utf-8") as handle:
                    handle.write(code)
                _, comp_err, comp_code = _run_sandboxed_dev_subprocess(
                    ["javac", f"{class_name}.java"],
                    workdir=workdir,
                    safe_env=safe_env,
                    timeout_s=COMPILE_WALL_TIME_SECONDS,
                    preexec=preexec,
                )
                if comp_code != 0:
                    return {
                        "run": {
                            "stdout": "",
                            "stderr": truncate_output("Compilation Error:\n" + comp_err),
                            "code": comp_code,
                        }
                    }
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    ["java", class_name],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            else:
                return {"run": {"stdout": "", "stderr": f"Local execution for '{language}' is not supported.", "code": 1}}
        except FileNotFoundError:
            stdout, stderr, exit_code = "", f"Runtime for '{lang}' is not installed or not in PATH.", 1
        except Exception as exc:
            stdout, stderr, exit_code = "", f"Local execution failed: {type(exc).__name__}", 1

    return {"run": {"stdout": stdout, "stderr": stderr, "code": exit_code}}


from services.code_runner.policy import JUDGE0_LANGUAGE_IDS

_JUDGE0_BATCH_UNSUPPORTED_HOSTS: set[str] = set()


def classify_judge0_status(status_id: Optional[int], exit_code: int = 0, stderr: str = "") -> str:
    """Map Judge0 status IDs and runtime signals into canonical verdict labels."""
    if status_id == 3 and exit_code == 0:
        return "Accepted"
    if status_id == 4:
        return "Wrong Answer"
    if status_id == 5:
        return "Time Limit Exceeded"
    if status_id == 6:
        return "Compilation Error"
    if status_id in (7, 8, 9, 10, 11, 12):
        lower_err = stderr.lower()
        if exit_code == 137 or "memoryerror" in lower_err or "bad_alloc" in lower_err or "outofmemory" in lower_err:
            return "Memory Limit Exceeded"
        return "Runtime Error"
    if status_id == 13:
        return "Internal Error"
    if status_id == 14:
        return "Exec Format Error"
    return "Accepted" if exit_code == 0 else "Runtime Error"


def _resolve_judge0_target(*, assessment: bool = False) -> Optional[tuple[str, dict[str, str]]]:
    from services.code_runner.policy import DEFAULT_JUDGE0_URL, validate_runner_configuration

    valid, reason = validate_runner_configuration(assessment=assessment)
    if not valid:
        logger.warning("[JUDGE0] Runner validation blocked execution: %s", reason)
        return None

    judge0_url = os.environ.get("JUDGE0_URL", "").strip() or getattr(settings, "JUDGE0_URL", "")
    judge0_api_key = os.environ.get("JUDGE0_API_KEY", "").strip() or getattr(settings, "JUDGE0_API_KEY", "")
    default_url = DEFAULT_JUDGE0_URL
    url = judge0_url
    if not url or (not assessment and ("nginx" in url)):
        url = default_url
    if not judge0_api_key:
        logger.error("[JUDGE0] JUDGE0_API_KEY is not configured; refusing unauthenticated execution")
        return None

    headers = {"Content-Type": "application/json"}
    is_rapidapi = not url or "rapidapi.com" in url
    base_url = url.rstrip("/") if url else default_url
    if is_rapidapi:
        headers["x-rapidapi-key"] = judge0_api_key
        headers["x-rapidapi-host"] = "judge0-ce.p.rapidapi.com"
    else:
        headers["X-Auth-Token"] = judge0_api_key
    return base_url, headers


def _parse_judge0_result(data: dict, *, assessment: bool = False) -> Optional[dict]:
    import base64
    from services.code_runner.policy import truncate_output

    status_id = (data.get("status") or {}).get("id", None if assessment else 3)
    if assessment and status_id not in range(3, 13) and status_id != 14:
        return None

    stdout = ""
    if data.get("stdout"):
        stdout = base64.b64decode(data["stdout"].encode("utf-8")).decode("utf-8", errors="replace")

    stderr = ""
    if data.get("stderr"):
        stderr = base64.b64decode(data["stderr"].encode("utf-8")).decode("utf-8", errors="replace")
    if data.get("compile_output"):
        stderr += "\n" + base64.b64decode(data["compile_output"].encode("utf-8")).decode("utf-8", errors="replace")

    exit_code = 0 if status_id == 3 else 1
    if status_id == 5:
        stderr = "Time Limit Exceeded (Timeout > 5s)"
        exit_code = 124

    time_ms = None
    if data.get("time") is not None:
        try:
            time_ms = round(float(data["time"]) * 1000, 1)
        except (TypeError, ValueError):
            time_ms = None

    memory_kb = None
    if data.get("memory") is not None:
        try:
            memory_kb = int(data["memory"])
        except (TypeError, ValueError):
            memory_kb = None

    verdict = classify_judge0_status(status_id, exit_code, stderr)
    run_payload = {
        "stdout": truncate_output(stdout),
        "stderr": truncate_output(stderr.strip()),
        "code": exit_code,
        "verdict": verdict,
    }
    if time_ms is not None:
        run_payload["time_ms"] = time_ms
    if memory_kb is not None:
        run_payload["memory_kb"] = memory_kb
    if assessment:
        run_payload["status_id"] = status_id
    return {"run": run_payload}


def execute_code_via_judge0(language: str, code: str, stdin: str = "", *, assessment: bool = False) -> Optional[dict]:
    import requests
    from services.code_runner.policy import build_judge0_submission_payload

    target = _resolve_judge0_target(assessment=assessment)
    if target is None:
        return None
    base_url, headers = target

    try:
        payload = build_judge0_submission_payload(language, code, stdin, assessment=assessment)
        endpoint = f"{base_url}/submissions?base64_encoded=true&wait=true"
        for attempt in range(2):
            resp = requests.post(endpoint, json=payload, headers=headers, timeout=10 if assessment else 25)
            if resp.status_code == 429 and attempt == 0:
                import time
                time.sleep(0.8)
                continue
            break
        if resp.status_code in [200, 201]:
            return _parse_judge0_result(resp.json(), assessment=assessment)
        logger.info("[JUDGE0] API call returned status %s", resp.status_code)
        return None
    except ValueError as e:
        logger.warning("[JUDGE0] Rejected execution input: %s", e)
        return None
    except Exception as e:
        logger.error("[JUDGE0] Exception occurred: %s", e)
        return None


def execute_code_batch_via_judge0(
    language: str,
    code: str,
    stdins: list[str],
    *,
    assessment: bool = False,
    poll_timeout_s: float = 12.0,
) -> Optional[list[dict]]:
    """Submit multiple stdin test cases in a single Judge0 /submissions/batch round-trip."""
    import time
    import requests
    from services.code_runner.policy import MAX_BATCH_CASES, build_judge0_submission_payload

    if not stdins:
        return []
    target = _resolve_judge0_target(assessment=assessment)
    if target is None:
        return None
    base_url, headers = target
    if base_url in _JUDGE0_BATCH_UNSUPPORTED_HOSTS:
        return None

    results: list[dict] = []
    chunk_size = MAX_BATCH_CASES
    try:
        for offset in range(0, len(stdins), chunk_size):
            batch_stdins = stdins[offset : offset + chunk_size]
            submissions = [
                build_judge0_submission_payload(language, code, item_stdin, assessment=assessment)
                for item_stdin in batch_stdins
            ]

            create_resp = requests.post(
                f"{base_url}/submissions/batch?base64_encoded=true",
                json={"submissions": submissions},
                headers=headers,
                timeout=10 if assessment else 20,
            )
            if create_resp.status_code not in (200, 201):
                if create_resp.status_code in (400, 403, 404, 405):
                    _JUDGE0_BATCH_UNSUPPORTED_HOSTS.add(base_url)
                logger.info("[JUDGE0] Batch submit returned status %s", create_resp.status_code)
                return None

            created = create_resp.json()
            if not isinstance(created, list) or len(created) != len(batch_stdins):
                return None
            tokens = [str(item.get("token") or "") for item in created]
            if any(not tok for tok in tokens):
                return None

            deadline = time.monotonic() + poll_timeout_s
            interval = 0.25
            final_items = None
            while time.monotonic() < deadline:
                poll_resp = requests.get(
                    f"{base_url}/submissions/batch?tokens={','.join(tokens)}&base64_encoded=true&fields=stdout,stderr,compile_output,status,time,memory",
                    headers=headers,
                    timeout=10,
                )
                if poll_resp.status_code != 200:
                    return None
                poll_payload = poll_resp.json()
                raw_items = poll_payload.get("submissions") if isinstance(poll_payload, dict) else poll_payload
                if not isinstance(raw_items, list) or len(raw_items) != len(tokens):
                    return None
                if all(((item.get("status") or {}).get("id") not in (1, 2)) for item in raw_items):
                    final_items = raw_items
                    break
                time.sleep(interval)
                interval = min(0.75, interval + 0.1)

            if final_items is None:
                return None

            for raw_item in final_items:
                parsed = _parse_judge0_result(raw_item, assessment=assessment)
                if parsed is None:
                    return None
                results.append(parsed)
        return results
    except ValueError as e:
        logger.warning("[JUDGE0] Batch execution rejected: %s", e)
        return None
    except Exception as e:
        logger.error("[JUDGE0] Batch execution exception occurred: %s", e)
        return None

def execute_code_via_piston_api(language: str, code: str, stdin: str = "") -> Optional[dict]:
    import requests
    from services.code_runner.policy import is_piston_fallback_allowed, truncate_output, validate_execution_inputs

    if not is_piston_fallback_allowed():
        logger.warning("[PISTON API] Refused unverified public Piston execution in non-development or disabled config.")
        return None

    try:
        lang, _ = validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        logger.warning("[PISTON API] Input validation rejected execution: %s", err)
        return None

    version_map = {
        "python": "3.10.0",
        "javascript": "18.15.0",
        "java": "15.0.2",
        "cpp": "10.2.0",
    }
    version = version_map.get(lang, "*")

    payload = {
        "language": lang,
        "version": version,
        "files": [{"content": code}],
        "stdin": stdin,
        "run_timeout": 5000,
        "compile_timeout": 10000,
    }
    try:
        resp = requests.post("https://emkc.org/api/v2/piston/execute", json=payload, timeout=10)
        resp.raise_for_status()
        data = resp.json()
        run = data.get("run", {})
        compile_res = data.get("compile", {})

        stdout = run.get("stdout", "")
        stderr = run.get("stderr", "")
        if compile_res and compile_res.get("stderr"):
            stderr = compile_res.get("stderr") + "\n" + stderr

        return {
            "run": {
                "stdout": truncate_output(stdout),
                "stderr": truncate_output(stderr.strip()),
                "code": run.get("code", 0),
            }
        }
    except Exception as e:
        logger.error("[PISTON API] Exception occurred: %s", e)
        return None

def execute_code_via_piston(language: str, code: str, stdin: str = "") -> Optional[dict]:
    from services.code_runner.policy import (
        is_code_execution_allowed,
        is_local_execution_allowed,
        is_piston_fallback_allowed,
        validate_execution_inputs,
    )

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        logger.warning("[EXECUTION] %s", reason)
        return None

    try:
        validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        logger.warning("[EXECUTION] Rejected execution request: %s", err)
        return {"run": {"stdout": "", "stderr": str(err), "code": 1}}

    # 1. Prefer Judge0 whenever configured and validated
    judge0_res = execute_code_via_judge0(language, code, stdin)
    if judge0_res is not None:
        return judge0_res

    # 2. Piston is strictly disabled outside development
    if is_piston_fallback_allowed() and settings.PISTON_FALLBACK_ENABLED:
        piston_res = execute_code_via_piston_api(language, code, stdin)
        if piston_res is not None:
            return piston_res

    # 3. Local subprocess fallback is strictly development-only and opt-in
    if is_local_execution_allowed() and settings.IS_DEV:
        logger.info("[EXECUTION] Falling back to development local runner.")
        return execute_code_locally(language, code, stdin)

    logger.info("[EXECUTION] No verified code execution backend available in this environment.")
    return None

def execute_stdin_cases(language: str, code: str, stdins: list[str]) -> list[Optional[dict]]:
    """Run one program against several stdin inputs; stop after the first case on a compile error."""
    from concurrent.futures import ThreadPoolExecutor

    if not stdins:
        return []
    first_res = execute_code_via_piston(language, code, stdins[0])
    if len(stdins) == 1:
        return [first_res]

    first_run = (first_res or {}).get("run", {}) if isinstance(first_res, dict) else {}
    if first_res is None or first_run.get("verdict") == "Compilation Error":
        return [first_res] * len(stdins)

    with ThreadPoolExecutor(max_workers=min(4, len(stdins) - 1)) as pool:
        rest = list(pool.map(lambda s: execute_code_via_piston(language, code, s), stdins[1:]))
    return [first_res, *rest]


def _execute_io_cases(language: str, code: str, test_cases: list) -> list[Optional[dict]]:
    """Run multiple stdin test cases concurrently with first-case compile short-circuit."""
    return execute_stdin_cases(language, code, [format_stdin_adapter(tc) for tc in test_cases])
