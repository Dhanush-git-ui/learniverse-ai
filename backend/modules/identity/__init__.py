"""Identity module: sign-in, tokens, sessions and student identity.

Owns the student principal, session and algorithm-note tables.

Other modules must import only the names listed in PUBLIC, from this package
(for example `from modules.identity import get_current_user`), never from its submodules.
Names resolve lazily on each access, so this package never causes an import
cycle and a test that patches the submodule is seen by every caller.
"""
from importlib import import_module

PUBLIC = {
    "User": ("auth", "User"),
    "get_current_user": ("auth", "get_current_user"),
    "require_admin": ("auth", "require_admin"),
    "verify_api_key": ("auth", "verify_api_key"),
    "decode_access_token": ("auth", "_decode_access_token"),
    "create_access_token": ("auth", "create_access_token"),
    "create_session": ("sessions", "create_session"),
    "ACCESS_TOKEN_TTL_MINUTES": ("sessions", "ACCESS_TOKEN_TTL_MINUTES"),
    "set_session_cookies": ("router", "_set_session_cookies"),
    "parse_student_credentials": ("router", "parse_student_credentials"),
    "save_algorithm_note": ("store", "save_algorithm_note"),
    "get_algorithm_note": ("store", "get_algorithm_note"),
    "TOKEN_ISSUER": ("auth", "TOKEN_ISSUER"),
    "TOKEN_AUDIENCE": ("auth", "TOKEN_AUDIENCE"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
