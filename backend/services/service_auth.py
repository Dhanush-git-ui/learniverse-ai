"""Shared-token authentication between the core API and its services.

The token is separate from student and admin tokens: it only proves that a call
comes from the core. Each service reads its own variable, so the two tokens can
be rotated independently.
"""
import hmac
import os

from fastapi import Header, HTTPException

SERVICE_TOKEN_HEADER = "X-Service-Token"


def service_token_dependency(env_name: str):
    """FastAPI dependency that rejects calls without the service token held in `env_name`."""

    def require_service_token(x_service_token: str = Header(default="", alias=SERVICE_TOKEN_HEADER)) -> None:
        expected = os.environ.get(env_name, "").strip()
        # Fail closed: a service without a configured token accepts nothing.
        if not expected or not hmac.compare_digest(x_service_token.encode(), expected.encode()):
            raise HTTPException(status_code=401, detail="Service token required")

    return require_service_token
