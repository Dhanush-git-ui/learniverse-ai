"""Practice code endpoints: raw runs, example runs, submissions and algorithm notes."""
import asyncio
import json
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.requests import Request

from config import settings
from db_pool import get_db_conn, release_db_conn
from modules.identity.auth import User, get_current_user, verify_api_key
from modules.practice.test_cases import get_test_cases_for_problem
from rate_limiter import limiter
from services.code_runner import engine
from services.code_runner.compare import format_stdin_adapter, type_aware_compare
from services.code_runner.harness import _evaluate_harness_results, build_harness, detect_io_mode

logger = logging.getLogger("learniverse.backend")
router = APIRouter()

_code_execution_semaphore = None


def get_code_execution_semaphore():
    global _code_execution_semaphore
    if _code_execution_semaphore is None:
        from services.code_runner.policy import configured_semaphore_limit
        _code_execution_semaphore = asyncio.Semaphore(configured_semaphore_limit(settings))
    return _code_execution_semaphore


def reset_code_execution_semaphore():
    """Create the semaphore inside the running event loop at startup."""
    global _code_execution_semaphore
    _code_execution_semaphore = None
    return get_code_execution_semaphore()

async def generate_code_review(problem_id: str, user_code: str, language: str, passed_count: int, total_count: int) -> str:
    prompt = f"""
You are an expert technical interviewer. Review the following student code submission for accuracy, code quality, and efficiency.
Provide a constructive 2-3 sentence review of their approach.

Problem ID: {problem_id}
Submitted Code ({language}):
{user_code}

Test Cases Passed: {passed_count} / {total_count}

Write a direct, encouraging, and brief review.
"""
    try:
        from rag.generator import get_model

        model = get_model()
        response = await model.generate_content(prompt)
        return response.strip() if isinstance(response, str) else str(response).strip()
    except Exception:
        return f"Code submitted successfully. Test cases passed: {passed_count}/{total_count}. Excellent work!"

class RawExecuteRequest(BaseModel):
    language: str
    version: str = "*"
    files: List[dict] = []
    stdin: str = ""

@router.post("/api/code/execute-raw", dependencies=[Depends(verify_api_key)])
@limiter.limit("60/minute")
async def execute_raw_code(request: Request, req: RawExecuteRequest):
    from services.code_runner.policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        return JSONResponse(status_code=503, content={"detail": reason, "run": {"stdout": "", "stderr": reason, "code": 1}})

    # Basic payload protections: limit file content size to avoid memory abuse.
    code = ""
    if req.files:
        code = req.files[0].get("content", "")
        if code and len(code) > 20000:
            logger.warning("Code execution payload too large: code_len=%d", len(code))
            return JSONResponse(status_code=413, content={"detail": "Payload too large (max 20KB)"})

    try:
        validate_execution_inputs(req.language, code, req.stdin)
    except ValueError as err:
        return JSONResponse(status_code=400, content={"detail": str(err), "run": {"stdout": "", "stderr": str(err), "code": 1}})

    logger.info("Code execution: code_len=%d", len(code))

    sem = get_code_execution_semaphore()
    acquired = False
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
        acquired = True
        execution_result = await run_in_threadpool(engine.execute_code_via_piston, req.language, code, req.stdin)
    except asyncio.TimeoutError:
        return JSONResponse(
            status_code=429,
            content={"run": {"stdout": "", "stderr": "Code execution queue is full. Please retry in 30 seconds.", "code": 1}}
        )
    except Exception as exc:
        logger.error("[EXECUTE-RAW] Code execution provider failed (%s)", type(exc).__name__)
        return JSONResponse(
            status_code=200,
            content={
                "run": {
                    "stdout": "",
                    "stderr": "Execution service is temporarily unavailable.",
                    "code": 1
                }
            }
        )
    finally:
        if acquired:
            sem.release()

    if execution_result is None:
        return JSONResponse(
            status_code=200,
            content={
                "run": {
                    "stdout": "",
                    "stderr": "Code execution engine is busy. Please retry in a few moments.",
                    "code": 1
                }
            }
        )
    return execution_result

class AlgorithmPersistRequest(BaseModel):
    student_id: Optional[str] = Field(None, max_length=100)
    problem_id: str = Field(min_length=1, max_length=200)
    context_type: str = Field("coding_challenge", min_length=1, max_length=100)
    context_id: Optional[str] = Field(None, max_length=200)
    algorithm: str = Field(max_length=20000)
    time_complexity: Optional[str] = Field("", max_length=200)
    space_complexity: Optional[str] = Field("", max_length=200)


def _check_note_owner_hint(user: User, student_id: str | None) -> None:
    # Old clients may still send an owner hint. It must never select a storage owner.
    if student_id is not None and student_id not in {user.id, user.record_key}:
        raise HTTPException(403, "Cannot access another account's algorithm notes.")


@router.post("/api/code/algorithm")
def save_algorithm(req: AlgorithmPersistRequest, current_user: User = Depends(get_current_user)):
    from modules.identity.store import save_algorithm_note

    _check_note_owner_hint(current_user, req.student_id)
    save_algorithm_note(current_user.role, current_user.id, req.problem_id, req.context_type, req.context_id or "",
                        req.algorithm, req.time_complexity or "", req.space_complexity or "")
    return {"status": "success", "message": "Algorithm saved successfully."}


@router.get("/api/code/algorithm")
def get_algorithm(problem_id: str = Query(min_length=1, max_length=200),
                  context_type: str = Query("coding_challenge", min_length=1, max_length=100),
                  context_id: Optional[str] = Query(None, max_length=200),
                  student_id: Optional[str] = Query(None, max_length=100),
                  current_user: User = Depends(get_current_user)):
    from modules.identity.store import get_algorithm_note

    _check_note_owner_hint(current_user, student_id)
    algo_data = get_algorithm_note(current_user.role, current_user.id, problem_id, context_type, context_id or "")
    if algo_data:
        return {"exists": True, **algo_data}
    return {"exists": False, "algorithm": "", "time_complexity": "", "space_complexity": ""}

class CodeRunRequest(BaseModel):
    code: str
    language: str
    problemId: str
    studentId: Optional[str] = "student_default"
    contextType: Optional[str] = "coding_challenge"
    contextId: Optional[str] = None
    algorithm: Optional[str] = None



def _format_memory_usage(max_memory_kb: Optional[int]) -> str:
    if max_memory_kb is None:
        return "N/A"
    if max_memory_kb >= 1024:
        return f"{max_memory_kb / 1024:.1f} MB"
    return f"{max_memory_kb} KB"


def _optional_authenticated_user(request: Request) -> Optional[User]:
    from modules.identity.auth import _decode_access_token
    from jose import JWTError

    scheme, _, raw_token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        return None
    try:
        payload = _decode_access_token(raw_token.strip())
    except (JWTError, ValueError, TypeError) as error:
        raise HTTPException(401, "Invalid or expired token") from error
    return User(
        id=payload["sub"],
        email=payload.get("email"),
        role=payload["role"],
        student_record_key=payload.get("student_record_key") if payload["role"] == "student" else None,
    )


def _issue_execution_receipt(
    current_user: Optional[User],
    *,
    problem_id: str,
    language: str,
    code: str,
    verdict: str,
    passed: int,
    total: int,
    runtime_ms: int = 0,
    memory_kb: int = 0,
) -> dict:
    if not current_user or not current_user.id or current_user.id == "service":
        return {}
    from modules.practice.receipts import PRACTICE_EXAMPLES_SCOPE, record_execution_attempt

    receipt = record_execution_attempt(
        principal_id=current_user.id,
        problem_id=problem_id,
        language=language,
        code=code,
        verification_scope=PRACTICE_EXAMPLES_SCOPE,
        verdict=verdict,
        passed=passed,
        total=total,
        runtime_ms=runtime_ms,
        memory_kb=memory_kb,
    )

    return {**receipt, "verification_scope": "practice_examples"}


@router.post("/api/code/run", dependencies=[Depends(verify_api_key)])
@limiter.limit("6/minute")
async def run_user_code(request: Request, code_req: CodeRunRequest):
    from services.code_runner.policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        raise HTTPException(status_code=503, detail=reason)
    if code_req.code and len(code_req.code) > 20000:
        raise HTTPException(status_code=413, detail="Payload too large")
    try:
        canonical_lang, _ = validate_execution_inputs(code_req.language, code_req.code)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    current_user = await run_in_threadpool(_optional_authenticated_user, request)
    test_cases = []
    
    # 1. First, check if it's a placement assessment question (code_0001, etc.) in the database
    if code_req.problemId.startswith("code_"):
        def fetch_db_test_cases():
            import psycopg2
            from psycopg2.extras import RealDictCursor
            db_conn = None
            try:
                db_conn = get_db_conn()
                if db_conn:
                    db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
                    db_cur.execute("SELECT examples FROM questions WHERE id = %s", (code_req.problemId,))
                    row = db_cur.fetchone()
                    db_cur.close()
                    if row and row["examples"]:
                        return json.loads(row["examples"]) if isinstance(row["examples"], str) else row["examples"]
            except Exception as e:
                print("[ERROR] Database check in run_user_code:", e)
            finally:
                if db_conn:
                    release_db_conn(db_conn)
            return []
            
        test_cases = await run_in_threadpool(fetch_db_test_cases)
            
    # 2. Otherwise fallback to preloaded topic files
    if not test_cases:
        test_cases, _, _ = get_test_cases_for_problem(code_req.problemId)
        
    free_run = code_req.problemId in {"free_run", "playground", "general", "free"}
    if not test_cases and not free_run:
        raise HTTPException(status_code=404, detail="No test cases configured for this problem.")
    if free_run:
        sem = get_code_execution_semaphore()
        acquired = False
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
            acquired = True
            execution_result = await run_in_threadpool(engine.execute_code_via_piston, code_req.language, code_req.code, "")
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Code execution queue is full. Please retry in 30 seconds.")
        except Exception as exec_err:
            execution_result = {"run": {"stdout": "", "stderr": str(exec_err), "code": 1}}
        finally:
            if acquired:
                sem.release()
            
        run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
        stdout = str(run_data.get("stdout", "") or "").strip()
        stderr = str(run_data.get("stderr", "") or "").strip() if execution_result else "Execution service unavailable"
        code = run_data.get("code", 0) if execution_result else 1
        
        passed = (code == 0 and not stderr)
        return {
            "status": "success" if passed else "failed",
            "passed": passed,
            "results": [{
                "testcase": "Free Program Execution",
                "expected": "Clean execution",
                "actual": stdout if stdout else (stderr if stderr else "Program finished with no output."),
                "passed": passed
            }]
        }
        
    is_io_mode = code_req.problemId.startswith("code_") or detect_io_mode(code_req.code, code_req.language)
    if is_io_mode:
        results = []
        passed_cases = 0
        total_cases = len(test_cases)

        sem = get_code_execution_semaphore()
        acquired = False
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
            acquired = True
            execution_results = await run_in_threadpool(engine._execute_io_cases, code_req.language, code_req.code, test_cases)
            if execution_results and all(res is None for res in execution_results):
                return {
                    "status": "failed",
                    "passed": False,
                    "providerError": True,
                    "error": "Code execution server offline. Please try again.",
                    "results": [{"testcase": "Sandbox check", "expected": "Compiler response", "actual": "Code execution server offline. Please try again.", "passed": False}],
                }
            for idx, (tc, execution_result) in enumerate(zip(test_cases, execution_results)):
                stdin_data = format_stdin_adapter(tc)
                out_type = tc.get("outputType") or tc.get("output_type") or "auto"
                run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
                stdout = str(run_data.get("stdout", "") or "").strip()
                stderr = str(run_data.get("stderr", "") or "").strip()
                code = run_data.get("code", 0) if execution_result else 1

                if code != 0 or stderr:
                    error_msg = stderr if stderr else f"Execution failed with exit code {code}"
                    results.append({
                        "testcase": f"Case {idx+1}",
                        "input": tc.get("displayInput") or str(tc.get("input", "")),
                        "stdin": stdin_data,
                        "expected": str(tc.get("expected", "")),
                        "actual": None,
                        "error": error_msg,
                        "passed": False,
                    })
                else:
                    passed = type_aware_compare(tc["expected"], stdout, out_type)
                    if passed:
                        passed_cases += 1
                    results.append({
                        "testcase": f"Case {idx+1}",
                        "input": tc.get("displayInput") or str(tc.get("input", "")),
                        "stdin": stdin_data,
                        "expected": str(tc.get("expected", "")),
                        "actual": stdout,
                        "error": None,
                        "passed": passed,
                    })
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Code execution queue is full. Please retry in 30 seconds.")
        finally:
            if acquired:
                sem.release()

        all_passed = (passed_cases == total_cases and total_cases > 0)
        verdict = "examples_passed" if all_passed else "examples_failed"
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict=verdict,
            passed=passed_cases,
            total=total_cases,
        )
        return {
            "status": "success" if all_passed else "failed",
            "passed": all_passed,
            "passed_cases": passed_cases,
            "total_cases": total_cases,
            "best_verdict": verdict,
            "results": results,
            **receipt,
        }
        
    # For standard function-style topic questions, use the legacy wrapper harness
    harness_code = build_harness(code_req.code, code_req.language, test_cases)
    
    sem = get_code_execution_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
    try:
        execution_result = await run_in_threadpool(engine.execute_code_via_piston, code_req.language, harness_code)
    finally:
        sem.release()
        
    if not execution_result:
        return {
            "status": "failed",
            "passed": False,
            "providerError": True,
            "error": "Code execution server offline. Please try again.",
            "results": [{"testcase": "Sandbox check", "expected": "Compiler response", "actual": "Code execution server offline. Please try again.", "passed": False}]
        }
        
    run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
    stdout = str(run_data.get("stdout", "") or "").strip()
    stderr = str(run_data.get("stderr", "") or "").strip()
    code = run_data.get("code", 0)
    
    if code != 0 or stderr:
        error_msg = stderr if stderr else f"Execution failed with exit code {code}"
        verdict = "examples_failed"
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict=verdict,
            passed=0,
            total=len(test_cases),
        )
        return {
            "status": "failed",
            "passed": False,
            "passed_cases": 0,
            "total_cases": len(test_cases),
            "best_verdict": verdict,
            "results": [{"testcase": "Compilation/Runtime check", "expected": "Clean execution", "actual": error_msg, "passed": False}],
            **receipt,
        }
        
    results, passed_cases, total_cases, all_passed = _evaluate_harness_results(stdout, test_cases)
    verdict = "examples_passed" if all_passed else "examples_failed"
    receipt = _issue_execution_receipt(
        current_user,
        problem_id=code_req.problemId,
        language=canonical_lang,
        code=code_req.code,
        verdict=verdict,
        passed=passed_cases,
        total=total_cases,
    )
    return {
        "status": "success" if all_passed else "failed",
        "passed": all_passed,
        "passed_cases": passed_cases,
        "total_cases": total_cases,
        "best_verdict": verdict,
        "results": results,
        **receipt,
    }

@router.post("/api/code/submit", dependencies=[Depends(verify_api_key)])
@limiter.limit("3/minute")
async def submit_user_code(request: Request, code_req: CodeRunRequest):
    from services.code_runner.policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        raise HTTPException(status_code=503, detail=reason)
    if code_req.code and len(code_req.code) > 20000:
        raise HTTPException(status_code=413, detail="Payload too large")
    try:
        canonical_lang, _ = validate_execution_inputs(code_req.language, code_req.code)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    import time
    current_user = await run_in_threadpool(_optional_authenticated_user, request)
    
    test_cases = []
    reg_sol = {}
    opt_sol = {}
    
    if code_req.problemId.startswith("code_"):
        def fetch_db_submit_info():
            import psycopg2
            from psycopg2.extras import RealDictCursor
            db_conn = None
            try:
                db_conn = get_db_conn()
                if db_conn:
                    db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
                    db_cur.execute("SELECT examples, answer, explanation FROM questions WHERE id = %s", (code_req.problemId,))
                    row = db_cur.fetchone()
                    db_cur.close()
                    if row:
                        tc = json.loads(row["examples"]) if isinstance(row["examples"], str) else (row["examples"] or [])
                        try:
                            sols = json.loads(row["answer"]) if row["answer"] else {}
                        except:
                            sols = {}
                        rs = {
                            "approach": "Standard brute force approach.",
                            "code": sols.get("brute_code", ""),
                            "time": sols.get("time_complexity", "O(N)"),
                            "space": sols.get("space_complexity", "O(N)")
                        }
                        osol = {
                            "approach": row["explanation"] or "Optimal approach.",
                            "code": sols.get("optimal_code", ""),
                            "time": sols.get("time_complexity", "O(N)"),
                            "space": sols.get("space_complexity", "O(N)")
                        }
                        return tc, rs, osol
            except Exception as e:
                print("[ERROR] Database check in submit_user_code:", e)
            finally:
                if db_conn:
                    release_db_conn(db_conn)
            return [], {}, {}
        
        test_cases, reg_sol, opt_sol = await run_in_threadpool(fetch_db_submit_info)
            
    if not test_cases:
        test_cases, raw_reg, raw_opt = get_test_cases_for_problem(code_req.problemId)
        reg_sol = {
            "approach": raw_reg.get("approach", "Standard approach."),
            "code": raw_reg.get("code", "// Solution code"),
            "time": raw_reg.get("time", "O(N^2)"),
            "space": raw_reg.get("space", "O(1)")
        }
        opt_sol = {
            "approach": raw_opt.get("approach", "Optimal approach."),
            "code": raw_opt.get("code", "// Optimal solution code"),
            "time": raw_opt.get("time", "O(N log N)"),
            "space": raw_opt.get("space", "O(N)")
        }
        
    if not test_cases:
        raise HTTPException(status_code=404, detail="No test cases configured for this problem.")

    # Persist optional algorithm notes strictly under the verified authenticated principal
    if code_req.algorithm and code_req.algorithm.strip() and current_user and current_user.id != "service":
        from modules.identity.store import save_algorithm_note
        await run_in_threadpool(
            save_algorithm_note,
            current_user.role,
            current_user.id,
            code_req.problemId,
            code_req.contextType or "coding_challenge",
            code_req.contextId or "",
            code_req.algorithm,
            "",
            "",
        )

    passed_cases = 0
    total_cases = len(test_cases)
    
    is_io_mode = code_req.problemId.startswith("code_") or detect_io_mode(code_req.code, code_req.language)
    if is_io_mode:
        start_time = time.perf_counter()
        max_time_ms = None
        max_memory_kb = None
        failure_verdict = None
        sem = get_code_execution_semaphore()
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
        try:
            execution_results = await run_in_threadpool(engine._execute_io_cases, code_req.language, code_req.code, test_cases)
            for tc, execution_result in zip(test_cases, execution_results):
                out_type = tc.get("outputType") or tc.get("output_type") or "auto"
                run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
                stdout = str(run_data.get("stdout", "") or "").strip()
                stderr = str(run_data.get("stderr", "") or "").strip()
                code = run_data.get("code", 0) if execution_result else 1
                if run_data.get("time_ms") is not None:
                    max_time_ms = max(max_time_ms or 0.0, float(run_data["time_ms"]))
                if run_data.get("memory_kb") is not None:
                    max_memory_kb = max(max_memory_kb or 0, int(run_data["memory_kb"]))

                if code == 0 and not stderr:
                    if type_aware_compare(tc["expected"], stdout, out_type):
                        passed_cases += 1
                    elif failure_verdict is None:
                        failure_verdict = "Wrong Answer"
                elif failure_verdict is None:
                    failure_verdict = run_data.get("verdict") or "Runtime Error"
        finally:
            sem.release()

        elapsed_ms = round((time.perf_counter() - start_time) * 1000, 1)
        run_time_str = f"{max_time_ms:.1f}ms" if max_time_ms is not None else f"{elapsed_ms}ms"
        memory_str = _format_memory_usage(max_memory_kb)

        review = await generate_code_review(code_req.problemId, code_req.code, code_req.language, passed_cases, total_cases)

        all_passed = (passed_cases == total_cases and total_cases > 0)
        verdict = "Accepted" if all_passed else (failure_verdict or "Wrong Answer")
        is_live_assessment = code_req.problemId.startswith("code_") or code_req.problemId.startswith("exam_")
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict="examples_passed" if all_passed else "examples_failed",
            passed=passed_cases,
            total=total_cases,
            runtime_ms=int(round(max_time_ms if max_time_ms is not None else elapsed_ms)),
            memory_kb=int(max_memory_kb or 0),
        )

        return {
            "passed_cases": passed_cases,
            "total_cases": total_cases,
            "runtime": run_time_str,
            "memory": memory_str,
            "approach_review": review,
            "regular_solution": reg_sol if (all_passed and not is_live_assessment) else None,
            "optimal_solution": opt_sol if (all_passed and not is_live_assessment) else None,
            **receipt,
            "verdict": verdict,
            "verification_scope": "practice_examples",
        }

        
    # Legacy execution logic for function-style questions
    harness_code = build_harness(code_req.code, code_req.language, test_cases)
    
    start_time = time.perf_counter()
    sem = get_code_execution_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
    try:
        execution_result = await run_in_threadpool(engine.execute_code_via_piston, code_req.language, harness_code)
    finally:
        sem.release()
        
    elapsed_ms = round((time.perf_counter() - start_time) * 1000, 1)
    run_time_str = f"{elapsed_ms}ms"
    
    stdout = ""
    failure_verdict = None
    if execution_result:
        run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
        stdout = str(run_data.get("stdout", "") or "").strip()
        stderr = str(run_data.get("stderr", "") or "").strip()
        code = run_data.get("code", 0)
        if code == 0 and not stderr:
            _, passed_cases, total_cases, _ = _evaluate_harness_results(stdout, test_cases)
        else:
            failure_verdict = run_data.get("verdict") or "Runtime Error"
    else:
        failure_verdict = "Service Unavailable"
                
    review = await generate_code_review(code_req.problemId, code_req.code, code_req.language, passed_cases, total_cases)
    
    all_passed = (passed_cases == total_cases and total_cases > 0)
    verdict = "Accepted" if all_passed else (failure_verdict or "Wrong Answer")
    is_live_assessment = code_req.problemId.startswith("code_") or code_req.problemId.startswith("exam_")
    receipt = _issue_execution_receipt(
        current_user,
        problem_id=code_req.problemId,
        language=canonical_lang,
        code=code_req.code,
        verdict="examples_passed" if all_passed else "examples_failed",
        passed=passed_cases,
        total=total_cases,
        runtime_ms=int(round(elapsed_ms)),
        memory_kb=0,
    )

    return {
        "passed_cases": passed_cases,
        "total_cases": total_cases,
        "runtime": run_time_str,
        "memory": "N/A",
        "approach_review": review,
        "regular_solution": reg_sol if (all_passed and not is_live_assessment) else None,
        "optimal_solution": opt_sol if (all_passed and not is_live_assessment) else None,
        **receipt,
        "verdict": verdict,
        "verification_scope": "practice_examples",
    }
