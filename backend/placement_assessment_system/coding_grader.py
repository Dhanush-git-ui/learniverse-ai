"""Run frozen assessment test cases in the remote judge and compare output on the server."""

from concurrent.futures import ThreadPoolExecutor
import json
from functools import lru_cache
from itertools import accumulate, pairwise
from pathlib import Path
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
    path = Path(__file__).with_name("assessment_coding_suite.json")
    return json.loads(path.read_text(encoding="utf-8"))


def _array_case(values, expected):
    return {"stdin": f"{len(values)}\n{' '.join(map(str, values))}\n", "expected": str(expected)}


def _rise_cases(rng):
    inputs = [
        [rng.randint(-100, 100)],
        [rng.randint(-100, 100)] * rng.randint(5, 20),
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
        [rng.randint(10, 100), rng.randint(-100, -10)],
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
        [(point + i, point + i + 1) for i in range(rng.randint(4, 40))],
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


def sample_assessment_coding_questions():
    generators = {
        "placement-coding-longest-rise": _rise_cases,
        "placement-coding-balanced-handoff": _handoff_cases,
        "placement-coding-busy-minute": _overlap_cases,
    }
    rng = SystemRandom()
    return [
        {**question, "test_cases": generators[question["id"]](rng)}
        for question in rng.sample(assessment_coding_questions(), 2)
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
    from app import execute_code_via_judge0

    result = execute_code_via_judge0(language, code, stdin, assessment=True)
    if result is None:
        raise GraderUnavailable
    return result["run"]


def compare_output(expected, actual):
    return expected.split() == actual.split()


def grade_code(code, language, cases):
    if not cases:
        return 0, 0
    first_run = run_case(code, language, cases[0]["stdin"])
    if first_run["status_id"] == 6:
        return 0, len(cases)
    passed = 1 if (first_run["code"] == 0 and compare_output(cases[0]["expected"], first_run["stdout"])) else 0
    if len(cases) == 1:
        return passed, 1

    def _grade_single(case):
        run = run_case(code, language, case["stdin"])
        return run["status_id"], (run["code"] == 0 and compare_output(case["expected"], run["stdout"]))

    with ThreadPoolExecutor(max_workers=min(4, len(cases) - 1)) as pool:
        outcomes = list(pool.map(_grade_single, cases[1:]))

    for status_id, ok in outcomes:
        if status_id == 6:
            return 0, len(cases)
        if ok:
            passed += 1
    return passed, len(cases)
