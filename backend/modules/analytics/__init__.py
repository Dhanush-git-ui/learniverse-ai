"""Analytics module: learning analytics, portfolio and student dashboard.

Owns the analytics tables (users, coding_submissions, mcq attempts, progress).

Other modules must import only the names listed in PUBLIC, from this package
(for example `from modules.analytics import upsert_user`), never from its submodules.
Names resolve lazily on each access, so this package never causes an import
cycle and a test that patches the submodule is seen by every caller.
"""
from importlib import import_module

PUBLIC = {
    "upsert_user": ("service", "upsert_user"),
    "log_coding_submission": ("service", "log_coding_submission"),
    "get_dashboard_summary": ("service", "get_dashboard_summary"),
    "practice_evidence": ("evidence", "practice_evidence"),
    "student_directory": ("evidence", "student_directory"),
    "record_activity": ("activity", "record_activity"),
    "record_request_activity": ("activity", "record_request_activity"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
