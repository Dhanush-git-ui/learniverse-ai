"""Shared test setup.

Many older tests mint a token directly without logging in. The server now refuses
such tokens (every token must belong to a live session), so the tests opt in to the
test-only exception here. The exception is ignored unless ENV=development, and the
tests in test_token_sessions.py switch it off to prove real behaviour.
"""
import os

os.environ.setdefault("ALLOW_SESSIONLESS_TEST_TOKENS", "1")
