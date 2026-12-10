"""LV2-022: a program that prints a constant earns nothing on coding questions."""
from secrets import SystemRandom

from placement_assessment_system import coding_grader
from placement_assessment_system.api import _score_coding_submission


def _grade(passed, total=5):
    return {"code": "print(1)", "passed_cases": passed, "total_cases": total}


def test_one_lucky_case_earns_nothing_but_real_partial_work_still_counts():
    assert _score_coding_submission({}, _grade(1), marks=10)[4] == 0.0
    assert _score_coding_submission({}, _grade(2), marks=10)[4] == 4.0
    assert _score_coding_submission({}, _grade(5), marks=10)[4] == 10.0


def test_any_constant_output_matches_at_most_one_hidden_case():
    rng = SystemRandom()
    for generator in (coding_grader._rise_cases, coding_grader._handoff_cases, coding_grader._overlap_cases):
        for _ in range(5):
            cases = coding_grader._distinct_cases(generator, rng)
            expected = [case["expected"] for case in cases]
            assert len(set(expected)) == len(expected)
