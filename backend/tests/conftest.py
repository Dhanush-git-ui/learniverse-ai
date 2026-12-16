"""Shared test setup.

Many older tests mint a token directly without logging in. The server now refuses
such tokens (every token must belong to a live session), so the tests opt in to the
test-only exception here. The exception is ignored unless ENV=development, and the
tests in test_token_sessions.py switch it off to prove real behaviour.

Tests must never reach a real database. backend/.env may point DATABASE_URL at the
production server, so it is blanked here before config.py loads .env (which does not
override variables that are already set). PostgreSQL integration tests use
TEST_POSTGRES_URL instead.
"""
import os
from pathlib import Path

os.environ.setdefault("ALLOW_SESSIONLESS_TEST_TOKENS", "1")
os.environ["DATABASE_URL"] = ""
os.environ.setdefault("ENV", "development")

# The real question banks hold answer keys and are not in git. Tests read the
# synthetic banks in tests/fixtures/question_bank. To run the same checks against a
# private bank on your own machine, set TEST_QUESTION_BANK_DIR to its folder.
os.environ["QUESTION_BANK_DIR"] = os.environ.get("TEST_QUESTION_BANK_DIR") or str(
    Path(__file__).resolve().parent / "fixtures" / "question_bank"
)
