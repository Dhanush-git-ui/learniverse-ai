"""Interview module: AI mock interviews and admin-scheduled interview rounds.

Owns the interview_rounds and interview_sessions tables. The interviewer itself
(prompts, model calls, report scoring) lives in services/ai_tutor/interviewer.py
and is reached through services.ai_tutor.client.

Other modules must import only the names listed in PUBLIC, from this package.
"""
from importlib import import_module

PUBLIC = {
    "router": ("routes", "router"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
