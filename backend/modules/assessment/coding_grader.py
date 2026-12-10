"""Run frozen assessment test cases in the remote judge and compare output on the server."""

from concurrent.futures import ThreadPoolExecutor
import json
from functools import lru_cache
from itertools import accumulate, pairwise
from secrets import SystemRandom
from threading import BoundedSemaphore


MAX_CASES = 6
MAX_CODE_LENGTH = 20_000
GRADING_LEASE_SECONDS = 90
GRADING_SLOT_WAIT_SECONDS = 3
MAX_SUBMISSIONS_PER_QUESTION = 5
grading_slots = BoundedSemaphore(8)


class GraderUnavailable(Exception):
    """The provider could not produce a valid result."""


@lru_cache(maxsize=1)
def assessment_coding_questions():
    # Hidden test cases are answer keys: the suite is read from QUESTION_BANK_DIR.
    from modules.assessment.bank_files import bank_file

    return json.loads(bank_file("assessment_coding_suite.json").read_text(encoding="utf-8"))


def _array_case(values, expected):
    return {"stdin": f"{len(values)}\n{' '.join(map(str, values))}\n", "expected": str(expected)}


def _rise_cases(rng):
    inputs = [
        [rng.randint(-100, 100)],
        [value for value in range(rng.randint(3, 9)) for _ in range(2)],
        sorted(rng.sample(range(-10000, 10000), rng.randint(10, 40))),
        [rng.randint(-1000, 1000) for _ in range(8192)],
        rng.sample(range(1, 1000), 5) + sorted(rng.sample(range(-1000, 0), rng.randint(9, 30))),
    ]
    cases = []
    for values in inputs:
        longest = current = 1
        for previous, value in pairwise(values):
            current = current + 1 if value > previous else 1
            longest = max(longest, current)
        cases.append(_array_case(values, longest))
    return cases


def _handoff_cases(rng):
    magnitudes = [rng.randint(1, 1000) for _ in range(rng.randint(5, 25))]
    inputs = [
        [0, 0, 0],
        [0] * rng.randint(4, 30),
        [value for amount in magnitudes for value in (amount, -amount)],
        [rng.randint(-20, 20) for _ in range(8192)],
        [rng.randint(900_000_000, 1_000_000_000)] * 12,
    ]
    cases = []
    for values in inputs:
        total = sum(values)
        expected = sum(2 * subtotal == total for subtotal in accumulate(values[:-1]))
        cases.append(_array_case(values, expected))
    return cases


def _overlap_cases(rng):
    point = rng.randint(100, 1_000_000)
    starts = [rng.randint(0, 2500) for _ in range(2500)]
    sizes = [
        [(point, point + rng.randint(1, 100))],
        [(point + 2 * i, point + 2 * i + 3) for i in range(rng.randint(4, 40))],
        [(point, point + rng.randint(1, 100)) for _ in range(rng.randint(5, 25))],
        [(start, start + rng.randint(1, 200)) for start in starts],
        [(point - i, point + i) for i in range(1, 1 + rng.randint(5, 30))],
    ]
    cases = []
    for intervals in sizes:
        rng.shuffle(intervals)
        events = sorted(event for start, end in intervals for event in ((start, 1), (end, -1)))
        expected = max(accumulate(delta for _, delta in events))
        stdin = f"{len(intervals)}\n" + "".join(f"{start} {end}\n" for start, end in intervals)
        cases.append({"stdin": stdin, "expected": str(expected)})
    return cases


def _distinct_cases(generator, rng):
    for _ in range(50):
        cases = generator(rng)
        if len({case["expected"] for case in cases}) == len(cases):
            break
    return cases


def sample_assessment_coding_questions(count=2):
    generators = {
        "placement-coding-longest-rise": _rise_cases,
        "placement-coding-balanced-handoff": _handoff_cases,
        "placement-coding-busy-minute": _overlap_cases,
    }
    rng = SystemRandom()
    # A question added to the JSON file can carry its own fixed "test_cases".
    return [
        {**question, "test_cases": _distinct_cases(generators[question["id"]], rng)
         if question["id"] in generators else question["test_cases"]}
        for question in rng.sample(assessment_coding_questions(), count)
    ]


def coding_cases(question):
    cases = question.get("test_cases")
    if not isinstance(cases, list) or not 1 <= len(cases) <= MAX_CASES:
        return []
    if not all(isinstance(case, dict) and isinstance(case.get("stdin"), str)
               and isinstance(case.get("expected"), str) for case in cases):
        return []
    return cases


def run_case(code, language, stdin):
    from services.code_runner import client as runner

    result = runner.execute_judge0(language, code, stdin, assessment=True)
    if result is None:
        raise GraderUnavailable
    return result["run"]


_DEFAULT_RUN_CASE = run_case


def run_cases_batch(code, language, stdins):
    """Run multiple stdin inputs via Judge0 batching when available, else bounded concurrency."""
    if not stdins:
        return []
    if run_case is _DEFAULT_RUN_CASE and len(stdins) > 1:
        try:
            from services.code_runner import client as runner

            batched = runner.execute_judge0_batch(language, code, stdins, assessment=True)
            if isinstance(batched, list) and len(batched) == len(stdins):
                return [item["run"] for item in batched]
        except Exception:
            pass

    first_run = run_case(code, language, stdins[0])
    if len(stdins) == 1:
        return [first_run]
    if first_run.get("status_id") == 6:
        return [first_run] * len(stdins)

    with ThreadPoolExecutor(max_workers=min(4, len(stdins) - 1)) as pool:
        rest = list(pool.map(lambda item_stdin: run_case(code, language, item_stdin), stdins[1:]))
    return [first_run, *rest]


def compare_output(expected, actual, comparator="exact_tokens"):
    mode = (comparator or "exact_tokens").strip().lower()
    if mode == "exact_text":
        return expected.strip() == actual.strip()
    if mode == "unordered_tokens":
        return sorted(expected.split()) == sorted(actual.split())
    if mode == "float_tolerance":
        exp_tokens = expected.split()
        act_tokens = actual.split()
        if len(exp_tokens) != len(act_tokens) or not exp_tokens:
            return exp_tokens == act_tokens
        try:
            for exp_tok, act_tok in zip(exp_tokens, act_tokens):
                a = float(exp_tok)
                b = float(act_tok)
                if abs(a - b) > 1e-6 * max(1.0, abs(a), abs(b)):
                    return False
            return True
        except ValueError:
            return False
    if mode == "unordered_json":
        try:
            exp_val = json.loads(expected)
            act_val = json.loads(actual)
            if isinstance(exp_val, list) and isinstance(act_val, list):
                key_fn = lambda item: json.dumps(item, sort_keys=True)
                return sorted(exp_val, key=key_fn) == sorted(act_val, key=key_fn)
            return exp_val == act_val
        except Exception:
            return False
    return expected.split() == actual.split()


def classify_case_verdict(run: dict, matched: bool) -> str:
    status_id = run.get("status_id")
    if status_id == 6:
        return "Compilation Error"
    if status_id == 5:
        return "Time Limit Exceeded"
    if status_id in (7, 8, 9, 10, 11, 12):
        stderr = str(run.get("stderr") or "").lower()
        if run.get("code") == 137 or "memoryerror" in stderr or "bad_alloc" in stderr or "outofmemory" in stderr:
            return "Memory Limit Exceeded"
        return "Runtime Error"
    if run.get("code") == 0:
        return "Accepted" if matched else "Wrong Answer"
    return str(run.get("verdict") or "Runtime Error")


def grade_code_detailed(code, language, cases, comparator="exact_tokens"):
    if not cases:
        return {
            "passed_cases": 0,
            "total_cases": 0,
            "verdict": "Wrong Answer",
            "runtime_ms": None,
            "memory_kb": None,
            "case_statuses": [],
        }

    runs = run_cases_batch(code, language, [case["stdin"] for case in cases])
    if any(run.get("status_id") == 6 for run in runs):
        return {
            "passed_cases": 0,
            "total_cases": len(cases),
            "verdict": "Compilation Error",
            "runtime_ms": None,
            "memory_kb": None,
            "case_statuses": ["Compilation Error"] * len(cases),
        }

    passed = 0
    max_time_ms = None
    max_memory_kb = None
    case_statuses = []
    first_failure = None

    for case, run in zip(cases, runs):
        if run.get("time_ms") is not None:
            max_time_ms = max(max_time_ms or 0.0, float(run["time_ms"]))
        if run.get("memory_kb") is not None:
            max_memory_kb = max(max_memory_kb or 0, int(run["memory_kb"]))
        matched = run.get("code") == 0 and compare_output(case["expected"], run.get("stdout", ""), comparator=comparator)
        verdict = classify_case_verdict(run, matched)
        case_statuses.append(verdict)
        if matched:
            passed += 1
        elif first_failure is None:
            first_failure = verdict

    overall_verdict = "Accepted" if passed == len(cases) else (first_failure or "Wrong Answer")
    return {
        "passed_cases": passed,
        "total_cases": len(cases),
        "verdict": overall_verdict,
        "runtime_ms": max_time_ms,
        "memory_kb": max_memory_kb,
        "case_statuses": case_statuses,
    }


def grade_code(code, language, cases, comparator="exact_tokens"):
    detail = grade_code_detailed(code, language, cases, comparator=comparator)
    return detail["passed_cases"], detail["total_cases"]


_DEFAULT_GRADE_CODE = grade_code


def verify_problem_suite(question, *, execute_reference=False, language="python"):
    """Validate coding question examples/hidden cases and optionally execute reference code."""
    cases = coding_cases(question)
    examples = question.get("examples") or []
    valid_examples = (
        isinstance(examples, list)
        and len(examples) > 0
        and all(isinstance(ex, dict) and isinstance(ex.get("input"), str) and isinstance(ex.get("output"), str) for ex in examples)
    )
    if not cases or not valid_examples:
        return {"valid": False, "reason": "Missing or invalid public examples / hidden test cases."}

    if not execute_reference:
        return {"valid": True, "cases": len(cases), "examples": len(examples)}

    ref_code = question.get("optimal_code") or question.get("reference_solution") or ""
    if not str(ref_code).strip():
        return {"valid": False, "reason": "No reference solution provided for verification."}

    comparator = question.get("comparator", "exact_tokens")
    combined = [{"stdin": ex["input"], "expected": ex["output"]} for ex in examples] + cases
    detail = grade_code_detailed(ref_code, language, combined, comparator=comparator)
    return {
        "valid": detail["passed_cases"] == detail["total_cases"] and detail["total_cases"] > 0,
        **detail,
    }
