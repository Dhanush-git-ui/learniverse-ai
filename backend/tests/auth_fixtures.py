"""Synthetic credentials for tests and isolated load harnesses."""

from uuid import NAMESPACE_URL, uuid5

from modules.identity.auth import create_access_token


def synthetic_principal(record_key: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"learniverse.test/{record_key}"))


def create_test_access_token(user_id: str, email: str = "", role: str = "student", **kwargs) -> str:
    if role == "student":
        return create_access_token(synthetic_principal(user_id), email, role, student_record_key=user_id, **kwargs)
    return create_access_token(user_id, email, role, **kwargs)
