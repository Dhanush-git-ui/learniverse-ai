import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "modules" / "assessment"))

from validator import validate_and_enrich_question, contains_weak_distractors, is_text_truncated

def test_validator_rejects_weak_distractors():
    opts = ["36", "Not Defined", "None of the Above", "Insufficient Data"]
    assert contains_weak_distractors(opts) is True

def test_validator_enriches_valid_question():
    q = {
        "id": "q101",
        "category": "Aptitude",
        "topic": "Percentages",
        "difficulty": "Easy",
        "question": "What is 20% of 500?",
        "options": ["100", "90", "110", "120"],
        "correct_option": "A",
        "explanation": "20% of 500 = (20/100)*500 = 100."
    }
    is_valid, errs, enriched = validate_and_enrich_question(q)
    assert is_valid is True
    assert len(errs) == 0
    assert enriched["id"] == "q101"
    assert enriched["category"] == "Aptitude"
    assert enriched["generator_version"] == "v2.0_validated"

def test_validator_detects_truncated_text():
    assert is_text_truncated("What is the speed of...") is True
    assert is_text_truncated("Find the value of x when x is equal to") is True
    assert is_text_truncated("What is 5 + 5?") is False



# LV2-011: answer keys come from the answer text, never a hard-coded default.
from question_keys import map_category, resolve_correct_option


def test_answer_key_is_derived_from_the_answer_text():
    assert resolve_correct_option("150", ["100", "150", "200", "250"]) == "B"
    assert resolve_correct_option("C) 200", ["100", "150", "200", "250"]) == "C"
    assert resolve_correct_option("D", ["w", "x", "y", "z"]) == "D"
    assert resolve_correct_option("D) Always more text", ["Sadly", "Very", "Never", "Always"]) == "D"
    assert resolve_correct_option("x", ["a", "b"], explicit="B") == "B"


def test_unmatched_or_ambiguous_answers_are_rejected():
    assert resolve_correct_option("999", ["100", "150"]) is None
    assert resolve_correct_option("", ["100", "150"]) is None
    assert resolve_correct_option("1", ["1", "1", "2"]) is None
    assert resolve_correct_option("A) 999", ["100", "150"]) is None
    assert resolve_correct_option("E", ["a", "b", "c", "d"]) is None


def test_categories_map_to_assessment_sections():
    assert map_category("Verbal Ability (English Comprehension)") == "Verbal"
    assert map_category("Technical Aptitude (Basic Programming and AIML Concepts)") == "Computer_Fundamentals"
    assert map_category("Computer_Fundamentals") == "Computer_Fundamentals"


def test_every_bundled_question_has_a_resolvable_key():
    import json
    from bank_files import bank_file

    # The bank configured by QUESTION_BANK_DIR (the synthetic one in tests, a private one locally).
    rows = json.loads(bank_file("questions.json").read_text(encoding="utf-8"))
    assert rows
    unresolved = [r["id"] for r in rows if resolve_correct_option(r.get("answer"), r.get("options"), r.get("correct_option")) is None]
    assert unresolved == []
