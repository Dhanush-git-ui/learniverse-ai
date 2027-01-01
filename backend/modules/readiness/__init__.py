"""Readiness module: the Placement Readiness Index (PRI).

Owns the pri_* tables. Scores come from other modules' records through their public functions:
released test answers (assessment), practice and activity (analytics) and AI interviews (interview).

  engine.py    the scoring rules, pure functions
  defaults.py  the settings a new install starts with
  settings.py  validating and versioning weights, companies and benchmarks
  service.py   collecting evidence, daily history, students' and admins' views
  routes.py    /api/readiness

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
