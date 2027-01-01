"""Interview module: AI mock interviews and admin-scheduled interview rounds.

Owns the interview_rounds, interview_sessions and interview_plans tables. The interviewer itself
(prompts, model calls, report scoring) lives in services/ai_tutor/interviewer.py
and is reached through services.ai_tutor.client.

Other modules must import only the names listed in PUBLIC, from this package.
"""
from importlib import import_module

PUBLIC = {
    "router": ("routes", "router"),
    "interview_summary_by_roll": ("insights", "interview_summary_by_roll"),
    "interview_history_for_roll": ("insights", "interview_history_for_roll"),
    "marked_interviews_by_email": ("insights", "marked_interviews_by_email"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
