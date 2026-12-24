"""Bank files can be plain JSON or compressed text that fits in a Render secret file."""
import json
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

from modules.assessment import bank_files, cdc_aptitude, cdc_training, coding_grader, college_tests

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "compress_bank_file.py"
QUESTION = {"text": "What is 1 + 1? ₹ é", "options": ["1", "2", "3", "4"], "correct": "B"}


def test_plain_and_compressed_files_read_the_same(tmp_path):
    data = {"groups": [{"name": "SW 1", "note": "₹ é \n"}] * 50}
    path = tmp_path / "bank.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    assert bank_files.read_json(path) == data
    text = bank_files.compressed(data)
    assert text.isascii() and len(text) < path.stat().st_size
    path.write_text(text, encoding="utf-8")
    assert bank_files.read_json(path) == data


@pytest.mark.parametrize("change", [
    lambda text: text[: len(text) // 2],
    lambda text: json.dumps({"encoding": bank_files.COMPRESSED_ENCODING}),
    lambda text: json.dumps({"encoding": bank_files.COMPRESSED_ENCODING, "data": json.loads(text)["data"][:40]}),
    lambda text: json.dumps({"encoding": bank_files.COMPRESSED_ENCODING, "data": "not base64!"}),
    lambda text: json.dumps({"encoding": bank_files.COMPRESSED_ENCODING, "data": "bm90IGd6aXA="}),
])
def test_a_damaged_compressed_file_is_a_value_error(tmp_path, change):
    path = tmp_path / "bank.json"
    path.write_text(change(bank_files.compressed({"groups": list(range(200))})), encoding="utf-8")
    with pytest.raises(ValueError):
        bank_files.read_json(path)


def test_cdc_training_reads_compressed_banks_and_rosters(tmp_path, monkeypatch):
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    files = {
        cdc_training.BANK_FILE: {"groups": [{"name": "SW 1", "questions": []}]},
        cdc_training.YEAR_BANK_FILES[3]: {"groups": [{"name": "CST-M", "questions": []}]},
        cdc_aptitude.ROSTER_FILE: {"groups": [{"name": "SW 1", "roll_numbers": ["TEST001"]}]},
        cdc_aptitude.YEAR_ROSTER_FILES[3]: {"groups": [{"name": "CST-M", "roll_numbers": ["TEST002"]}]},
    }
    for name, data in files.items():
        (tmp_path / name).write_text(bank_files.compressed(data), encoding="utf-8")
    assert [(group.name, group.year) for group in cdc_training.training_groups()] == [("SW 1", None), ("CST-M", 3)]
    assert [(batch.name, batch.year) for batch in cdc_aptitude.batches()] == [("SW 1", None), ("CST-M", 3)]

    (tmp_path / cdc_training.YEAR_BANK_FILES[3]).write_text('{"encoding": "gzip+base64", "data": "AAAA"}', encoding="utf-8")
    with pytest.raises(HTTPException) as error:
        cdc_training.training_groups()
    assert error.value.status_code == 503 and cdc_training.YEAR_BANK_FILES[3] in error.value.detail


def test_the_coding_suite_can_be_compressed(tmp_path, monkeypatch):
    plain = bank_files.read_json(bank_files.bank_file("assessment_coding_suite.json"))
    (tmp_path / "assessment_coding_suite.json").write_text(bank_files.compressed(plain), encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    coding_grader.assessment_coding_questions.cache_clear()
    try:
        assert coding_grader.assessment_coding_questions() == plain
    finally:
        coding_grader.assessment_coding_questions.cache_clear()


def test_a_damaged_college_file_says_so(tmp_path, monkeypatch):
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    (tmp_path / college_tests.BANK_FILE).write_text('{"encoding": "gzip+base64", "data": "AAAA"}', encoding="utf-8")
    with pytest.raises(HTTPException, match="damaged or incomplete"):
        college_tests.college_papers()


def test_script_writes_a_copy_and_never_replaces_the_original(tmp_path):
    source = tmp_path / "bank.json"
    original = json.dumps({"groups": [QUESTION] * 20}, ensure_ascii=False)
    source.write_text(original, encoding="utf-8")
    done = subprocess.run([sys.executable, str(SCRIPT), str(source), "--out", str(tmp_path / "out")], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    assert bank_files.read_json(tmp_path / "out" / "bank.json") == json.loads(original)
    refused = subprocess.run([sys.executable, str(SCRIPT), str(source), "--out", str(tmp_path)], capture_output=True, text=True)
    assert refused.returncode != 0
    assert source.read_text(encoding="utf-8") == original
