"""Architecture rules from docs/architecture/TARGET_ARCHITECTURE.md, checked on every run.

1. A module may use another module only through the names that module lists in
   PUBLIC (modules/<name>/__init__.py), never through its submodules.
2. Services (services/<name>/) never touch the core database (PostgreSQL) or the core's
   modules. A service may keep its own local files, such as the tutor's vector index.
3. Shared platform files follow rule 1 too. Only app.py, the composition root,
   may import module internals (to mount routers).
"""
import ast
from importlib import import_module
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
MODULE_NAMES = sorted(p.name for p in (BACKEND / "modules").iterdir() if (p / "__init__.py").is_file())
SERVICE_FORBIDDEN = ("modules", "db_pool", "psycopg2", "app")
SHARED_FILES = sorted(
    p for p in BACKEND.glob("*.py") if p.name != "app.py"
) + sorted((BACKEND / "utils").glob("*.py"))


def _imports(path: Path):
    """Yield (line, imported module, imported names) for every import in a file."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            yield node.lineno, node.module, [alias.name for alias in node.names]
        elif isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name, []


def _public_names(module_name: str) -> set[str]:
    return set(import_module(f"modules.{module_name}").PUBLIC)


def _module_violations(path: Path, own: str | None) -> list[str]:
    problems = []
    rel = path.relative_to(BACKEND).as_posix()
    for line, target, names in _imports(path):
        parts = target.split(".")
        if parts[0] != "modules" or len(parts) < 2 or parts[1] == own:
            continue
        other = parts[1]
        if len(parts) > 2:
            problems.append(f"{rel}:{line} imports {target}; use `from modules.{other} import ...`")
            continue
        hidden = sorted(set(names) - _public_names(other))
        if hidden:
            problems.append(f"{rel}:{line} imports {hidden} from modules.{other}, which are not in its PUBLIC list")
    return problems


@pytest.mark.parametrize("module_name", MODULE_NAMES)
def test_modules_use_only_public_names_of_other_modules(module_name):
    problems = []
    for path in sorted((BACKEND / "modules" / module_name).rglob("*.py")):
        problems.extend(_module_violations(path, module_name))
    assert not problems, "\n".join(problems)


def test_shared_platform_files_use_only_public_module_names():
    problems = []
    for path in SHARED_FILES:
        problems.extend(_module_violations(path, None))
    assert not problems, "\n".join(problems)


def test_services_have_no_database_or_core_module_access():
    problems = []
    for path in sorted((BACKEND / "services").rglob("*.py")):
        for line, target, _names in _imports(path):
            if target.split(".")[0] in SERVICE_FORBIDDEN:
                problems.append(f"{path.relative_to(BACKEND).as_posix()}:{line} imports {target}")
    assert not problems, "\n".join(problems)


def test_every_public_name_resolves():
    for module_name in MODULE_NAMES:
        package = import_module(f"modules.{module_name}")
        for name in package.PUBLIC:
            assert getattr(package, name) is not None, f"modules.{module_name}.{name}"


def test_the_checker_catches_a_violation(tmp_path):
    bad = tmp_path / "bad.py"
    bad.write_text("from modules.identity.auth import _decode_access_token\n", encoding="utf-8")
    good = tmp_path / "good.py"
    good.write_text("from modules.identity import get_current_user\n", encoding="utf-8")
    hidden = tmp_path / "hidden.py"
    hidden.write_text("from modules.identity import _decode_access_token\n", encoding="utf-8")

    def check(path):
        # Same logic as the real check, with paths outside the backend allowed.
        problems = []
        for line, target, names in _imports(path):
            parts = target.split(".")
            if parts[0] == "modules" and len(parts) > 2:
                problems.append(target)
            elif parts[0] == "modules" and len(parts) == 2:
                problems.extend(sorted(set(names) - _public_names(parts[1])))
        return problems

    assert check(bad) == ["modules.identity.auth"]
    assert check(good) == []
    assert check(hidden) == ["_decode_access_token"]
