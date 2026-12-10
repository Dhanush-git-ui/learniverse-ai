"""Practice module: topics, practice code runs, AI tutor routes and Top 100 problems.

Owns verified execution attempts (receipts) and idempotency keys.

Other modules must import only the names listed in PUBLIC, from this package
(for example `from modules.practice import claim_idempotency_key`), never from its submodules.
Names resolve lazily on each access, so this package never causes an import
cycle and a test that patches the submodule is seen by every caller.
"""
from importlib import import_module

PUBLIC = {
    "claim_idempotency_key": ("receipts", "claim_idempotency_key"),
    "consume_execution_attempt": ("receipts", "consume_execution_attempt"),
    "load_top100_catalog": ("test_cases", "_load_top100_catalog"),
    "parse_examples_into_test_cases": ("test_cases", "parse_examples_into_test_cases"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
