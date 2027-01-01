"""Assessment module: tests, sessions, grading, scheduled tests and the question bank.

Owns the questions, test, session and submission tables.

Other modules must import only the names listed in PUBLIC, from this package
(for example `from modules.assessment import expire_scheduled_attempts`), never from its submodules.
Names resolve lazily on each access, so this package never causes an import
cycle and a test that patches the submodule is seen by every caller.
"""
from importlib import import_module

PUBLIC = {
    "expire_scheduled_attempts": ("submit", "expire_scheduled_attempts"),
    "get_coding_question_examples": ("question_lookup", "get_coding_question_examples"),
    "get_coding_question_submit_info": ("question_lookup", "get_coding_question_submit_info"),
    "interview_questions": ("interview_bank", "interview_questions"),
    "missing_question_bank_files": ("bank_files", "missing_runtime_files"),
    "released_test_results": ("released_results", "released_test_results"),
    "student_topic_results": ("topic_results", "student_topic_results"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
