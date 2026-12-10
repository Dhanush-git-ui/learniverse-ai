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

os.environ.setdefault("ALLOW_SESSIONLESS_TEST_TOKENS", "1")
os.environ["DATABASE_URL"] = ""
os.environ.setdefault("ENV", "development")
