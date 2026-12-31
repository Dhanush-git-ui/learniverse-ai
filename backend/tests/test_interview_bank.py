"""Which bank questions an AI interviewer may ask."""
import json
from datetime import datetime, timedelta, timezone

import pytest

from modules.assessment import interview_bank as module


class Rows:
    """Answers each query from fixed rows, by the table it reads."""

    def __init__(self, questions, tests=(), company=()):
        self.questions, self.tests, self.company, self.result = questions, tests, company, []

    def execute(self, sql, params=()):
        if "trainer_test_schedules" in sql:
            assert params[0] <= datetime.now(timezone.utc) + timedelta(seconds=1)
            self.result = [{"questions": json.dumps(list(self.tests))}]
        elif "question_company_roles" in sql:
            self.result = [{"id": i} for i in self.company]
        elif "review_status='Approved'" in sql:
            self.result = [q for q in self.questions if q["category"] in params]
        else:
            self.result = [q for q in self.questions if q["id"] in params]

    def fetchall(self):
        return self.result


def q(id, text, category="Operating Systems", topic="OS", kind="mcq", level="Medium"):
    return {"id": id, "category": category, "topic": topic, "difficulty": level, "question_type": kind, "question": text,
            "options": json.dumps(["Wrong", "Right"]), "correct_option": "B", "explanation": "Because."}


@pytest.fixture
def bank(monkeypatch):
    def use(*args, **kwargs):
        def cursor():
            yield Rows(*args, **kwargs)
        monkeypatch.setattr(module._db, "get_db_cursor", cursor)
    return use


def test_only_questions_that_work_without_options_are_asked(bank):
    bank([q("a", "Which of the following is a scheduler?"), q("b", "A process is best described as:"),
          q("c", "Trace 1 2 3 4 5 through FIFO. How many faults?"), q("d", "What is a page table used for?")])
    picked = module.interview_questions(5)
    assert picked == [{"kind": "question", "topic": "OS", "question": "What is a page table used for?", "answer": "Right Because."}]


def test_questions_in_a_test_that_is_still_open_are_never_asked(bank):
    bank([q("a", "What is a page table used for?"), q("b", "What is a  Semaphore used for?"), q("c", "What is thrashing in memory?")],
         tests=[{"id": "a", "question": "x"}, {"id": "uploaded-1", "question": "what is a semaphore used for?"}])
    assert [p["question"] for p in module.interview_questions(5)] == ["What is thrashing in memory?"]


def test_company_and_revisit_questions_come_first_and_categories_are_mixed(bank):
    many = [q(f"o{i}", f"What does scheduler part {i} do?") for i in range(20)]
    bank(many + [q("tcs", "What is a primary key in SQL?", "DBMS and SQL"), q("weak", "What is a socket used for?", "Computer Networks", "Sockets"),
                 q("code", "Reverse a string.", "Programming and Coding", kind="coding")], company=["tcs"])
    picked = module.interview_questions(3, company="TCS", coding=1, prefer_topics=["sockets"])
    assert {"What is a primary key in SQL?", "What is a socket used for?"} <= {p["question"] for p in picked[:3]}
    assert picked[3]["kind"] == "coding_task" and picked[3]["answer"] == ""


def test_the_role_decides_the_subjects():
    assert module._categories("VLSI Engineer") == ("VLSI and Verilog",)
    assert module._categories("Data Analyst")[0] == "Data Analytics" and "Operating Systems" in module._categories("Data Analyst")
    assert module._categories("Software Engineer") == module._CORE
