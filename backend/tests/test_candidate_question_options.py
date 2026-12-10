"""LV2-008: candidates see only the question bank's own options, with a correct key."""
from placement_assessment_system.api import _prepare_candidate_question


def _q(options, key, **extra):
    return {"id": "q1", "category": "Aptitude", "question": "Pick one", "options": options, "correct_option": key, **extra}


def test_options_are_never_invented_and_key_follows_the_answer():
    for _ in range(30):
        prepared = _prepare_candidate_question(_q(["3", "4", "5"], "B"))
        assert sorted(prepared["options"]) == ["3", "4", "5"]
        assert prepared["options"][ord(prepared["correct_option"]) - 65] == "4"


def test_none_of_the_above_stays_last_and_can_be_the_correct_answer():
    for _ in range(30):
        prepared = _prepare_candidate_question(_q(["Red", "Blue", "Green", "None of the above"], "D"))
        assert prepared["options"][-1] == "None of the above"
        assert prepared["correct_option"] == "D"
        assert not any(o.startswith("Option ") or o == "Standard Option" for o in prepared["options"])


def test_questions_with_a_broken_key_are_not_shown():
    assert _prepare_candidate_question(_q(["A1", "A2"], "E")) is None
    assert _prepare_candidate_question(_q(["only one"], "A")) is None
    assert _prepare_candidate_question(_q(["x", "x"], "A")) is None
    assert _prepare_candidate_question(_q(["x", ""], "A")) is None
    assert _prepare_candidate_question(_q([], "A")) is None


def test_coding_questions_pass_through_untouched():
    q = {"id": "c1", "category": "coding", "question": "Reverse a string"}
    assert _prepare_candidate_question(q) == q
