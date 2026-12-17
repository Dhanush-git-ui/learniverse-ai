"""Result-based grading for SQL answers.

The candidate's query and the question's reference query both run in a fresh
in-memory SQLite database seeded with a fixed sample schema. When the result
sets match, the answer earns full marks regardless of how it is written
(NOT EXISTS vs LEFT JOIN, subquery vs window function, ...).

Safety: only a single SELECT/WITH statement is accepted. A SQLite authorizer
denies everything except reads and function calls, the connection is put in
query_only mode, a progress handler enforces a wall-clock limit, the result is
capped at MAX_ROWS rows and string/blob sizes are limited.
"""
from __future__ import annotations

import re
import sqlite3
import time
from collections import Counter
from dataclasses import dataclass
from typing import Any, Optional

TIME_LIMIT_SECONDS = 1.0
MAX_ROWS = 1000
MAX_QUERY_CHARS = 5000
MAX_VALUE_BYTES = 1_000_000

# Both table families exist in every sandbox so one seed serves every question:
# Employee/Department (Birlasoft/CTS style) and Employees/Departments (JMAN style).
# Edge cases: tied salaries (top salary and inside a department), NULL dept_id,
# departments with no employees, NULL manager_id, duplicate names, a department
# with exactly 3 employees (boundary for "more than 3"), an employee whose salary
# equals their manager's.
SAMPLE_SCHEMA_SQL = """
CREATE TABLE Department (dept_id INTEGER PRIMARY KEY, dept_name TEXT NOT NULL, location TEXT);
CREATE TABLE Employee (
    emp_id INTEGER PRIMARY KEY, emp_name TEXT NOT NULL, dept_id INTEGER,
    salary INTEGER NOT NULL, join_date TEXT
);
INSERT INTO Department VALUES
    (10, 'Engineering', 'Hyderabad'), (20, 'Sales', 'Chennai'),
    (30, 'HR', 'Pune'), (40, 'Legal', 'Mumbai');
INSERT INTO Employee VALUES
    (1, 'Asha',   10, 90000, '2019-04-01'),
    (2, 'Ravi',   10, 90000, '2020-01-15'),
    (3, 'Meena',  10, 75000, '2020-06-20'),
    (4, 'Kiran',  10, 60000, '2021-02-11'),
    (5, 'Ravi',   20, 75000, '2021-07-30'),
    (6, 'Divya',  20, 50000, '2022-03-05'),
    (7, 'Neha',   20, 50000, '2022-09-12'),
    (8, 'Arjun',  NULL, 45000, '2023-01-09'),
    (9, 'Asha',   30, 40000, '2023-05-22');

CREATE TABLE Departments (dept_id INTEGER PRIMARY KEY, dept_name TEXT NOT NULL, location TEXT);
CREATE TABLE Employees (
    emp_id INTEGER PRIMARY KEY, emp_name TEXT NOT NULL, dept_id INTEGER,
    salary INTEGER NOT NULL, manager_id INTEGER
);
INSERT INTO Departments VALUES
    (1, 'Engineering', 'Chennai'), (2, 'Sales', 'Bengaluru'), (3, 'Finance', 'Mumbai'),
    (4, 'Legal', 'Delhi'), (5, 'Admin', 'Pune');
INSERT INTO Employees VALUES
    (1,  'Anil',   1,    150000, NULL),
    (2,  'Bhavna', 1,    120000, 1),
    (3,  'Chetan', 1,    120000, 1),
    (4,  'Deepa',  1,    100000, 2),
    (5,  'Esha',   2,    90000,  1),
    (6,  'Farhan', 2,    95000,  5),
    (7,  'Gopal',  2,    80000,  5),
    (8,  'Hari',   NULL, 70000,  5),
    (9,  'Chetan', 2,    80000,  7),
    (10, 'Indu',   3,    130000, 2);
"""

# Values a prompt explicitly lets the candidate return interchangeably.
# comp-sql-jman-01: "dept_name shown as 'Unassigned' (or NULL)".
EQUIVALENT_VALUES: dict[str, dict[Any, Any]] = {
    "comp-sql-jman-01": {"Unassigned": None},
}

_ORDER_WORDS = re.compile(r"\b(order(?:ed)?\s+by|sort(?:ed)?|ascending|descending)\b", re.IGNORECASE)
_ALLOWED_ACTIONS = {
    sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION,
    getattr(sqlite3, "SQLITE_RECURSIVE", 33),
}
_DENIED_FUNCTIONS = {"load_extension", "randomblob", "zeroblob", "readfile", "writefile", "edit", "fts3_tokenizer"}


class SqlRejected(ValueError):
    """The statement is not a single read-only query; it is never executed."""


class SqlExecutionError(RuntimeError):
    """The query was allowed but failed, timed out or returned too many rows."""


@dataclass
class SqlResult:
    columns: list[str]
    rows: list[tuple]


@dataclass
class SqlGrade:
    status: str  # "match" | "mismatch" | "error" | "rejected" | "unavailable"
    detail: str = ""

    @property
    def matched(self) -> bool:
        return self.status == "match"


def _strip_comments(sql: str) -> str:
    """Remove -- and /* */ comments outside string literals."""
    out, i, n = [], 0, len(sql)
    while i < n:
        ch = sql[i]
        if ch in ("'", '"', "`", "["):
            close = "]" if ch == "[" else ch
            j = i + 1
            while j < n:
                if sql[j] == close:
                    if close != "]" and j + 1 < n and sql[j + 1] == close:
                        j += 2
                        continue
                    break
                j += 1
            out.append(sql[i:j + 1])
            i = j + 1
        elif sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j < 0 else j
            out.append(" ")
        elif sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j < 0 else j + 2
            out.append(" ")
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def clean_candidate_sql(answer: Any) -> str:
    text = str(answer or "").strip()
    fenced = re.fullmatch(r"```[a-zA-Z]*\s*\n?(.*?)\n?```", text, re.DOTALL)
    if fenced:
        text = fenced.group(1).strip()
    return text


def validate_select(sql: str) -> str:
    """Return the statement without comments or trailing semicolons, or raise SqlRejected."""
    if len(sql) > MAX_QUERY_CHARS:
        raise SqlRejected("Query is too long.")
    body = _strip_comments(sql).strip()
    body = re.sub(r"[;\s]+$", "", body)
    if not body:
        raise SqlRejected("Query is empty.")
    if not sqlite3.complete_statement(body + ";") or _has_extra_statement(body):
        raise SqlRejected("Only a single statement is allowed.")
    first = re.match(r"[A-Za-z]+", body)
    if not first or first.group(0).upper() not in {"SELECT", "WITH"}:
        raise SqlRejected("Only SELECT or WITH queries are allowed.")
    return body


def _has_extra_statement(body: str) -> bool:
    # A ';' outside string literals means more than one statement.
    in_quote = None
    for ch in body:
        if in_quote:
            if ch == in_quote:
                in_quote = None
        elif ch in ("'", '"', "`"):
            in_quote = ch
        elif ch == ";":
            return True
    return False


def _authorizer(action, arg1, arg2, _db, _trigger):
    if action not in _ALLOWED_ACTIONS:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and str(arg2 or "").lower() in _DENIED_FUNCTIONS:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_READ and str(arg1 or "").lower().startswith("sqlite_"):
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


# A question may bring its own tables (an admin's uploaded "Schema SQL"). The script
# may only create tables, indexes and views and fill them: no ATTACH, PRAGMA or
# extension loading, and it runs under its own time limit before the query runs.
MAX_SCHEMA_CHARS = 20000
_SCHEMA_ACTIONS = _ALLOWED_ACTIONS | {
    sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_CREATE_VIEW,
    sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE, sqlite3.SQLITE_TRANSACTION,
    sqlite3.SQLITE_REINDEX,
}


def _schema_authorizer(action, arg1, arg2, _db, _trigger):
    if action not in _SCHEMA_ACTIONS:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and str(arg2 or "").lower() in _DENIED_FUNCTIONS:
        return sqlite3.SQLITE_DENY
    # CREATE statements write sqlite_master themselves; PRAGMA writable_schema is denied, so a
    # script cannot write it directly.
    return sqlite3.SQLITE_OK


def _sandbox(schema_sql: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
    if hasattr(conn, "setlimit"):
        conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_VALUE_BYTES)
        conn.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
    if schema_sql and schema_sql.strip():
        if len(schema_sql) > MAX_SCHEMA_CHARS:
            conn.close()
            raise SqlExecutionError("The question's schema is too long.")
        deadline = time.monotonic() + TIME_LIMIT_SECONDS
        conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 1000)
        conn.set_authorizer(_schema_authorizer)
        try:
            conn.executescript(schema_sql)
        except sqlite3.Error as exc:
            conn.close()
            raise SqlExecutionError(f"The question's schema could not be loaded: {exc}") from exc
        conn.set_progress_handler(None, 0)
        conn.set_authorizer(None)
    else:
        conn.executescript(SAMPLE_SCHEMA_SQL)
    conn.execute("PRAGMA query_only = ON")
    if hasattr(conn, "setlimit"):
        conn.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, MAX_QUERY_CHARS * 2)
    conn.set_authorizer(_authorizer)
    return conn


def check_question_schema(schema_sql: str | None, reference_sql: str) -> str | None:
    """Why an uploaded schema and reference query cannot be used, or None when they run.

    With no schema the query is checked against the built-in sample tables.
    """
    try:
        run_select(reference_sql, schema_sql=schema_sql)
    except SqlRejected:
        return "The reference query must be a single read-only SELECT statement."
    except SqlExecutionError as exc:
        where = "this Schema SQL" if schema_sql else "the built-in sample tables (add Schema SQL for your own)"
        return f"The reference query does not run on {where}: {exc}"[:300]
    return None


def run_select(sql: str, time_limit: float = TIME_LIMIT_SECONDS, max_rows: int = MAX_ROWS,
               schema_sql: str | None = None) -> SqlResult:
    body = validate_select(sql)
    conn = _sandbox(schema_sql)
    deadline = time.monotonic() + time_limit
    conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 1000)
    try:
        cursor = conn.execute(body)
        rows = cursor.fetchmany(max_rows + 1)
        if len(rows) > max_rows:
            raise SqlExecutionError(f"Query returned more than {max_rows} rows.")
        columns = [d[0] for d in cursor.description or []]
        return SqlResult(columns, [tuple(r) for r in rows])
    except sqlite3.Error as exc:
        message = str(exc).lower()
        if "interrupted" in message:
            raise SqlExecutionError("Query exceeded the time limit.") from exc
        if "not authorized" in message or "prohibited" in message or "one statement" in message:
            raise SqlRejected("Query uses an operation that is not allowed.") from exc
        raise SqlExecutionError(str(exc)) from exc
    except sqlite3.Warning as exc:
        raise SqlRejected("Only a single statement is allowed.") from exc
    finally:
        conn.close()


def _normalize(value: Any, equivalents: dict) -> Any:
    if isinstance(value, str) and value in equivalents:
        value = equivalents[value]
    if isinstance(value, bool):
        value = int(value)
    if isinstance(value, (int, float)):
        return ("n", round(float(value), 6))
    if value is None:
        return ("z", None)
    if isinstance(value, bytes):
        return ("b", value)
    return ("s", str(value))


def _reference_order_keys(reference_sql: str, columns: list[str]) -> Optional[list[int]]:
    """Output-column indexes of the reference's final ORDER BY, when every term names one."""
    body = _strip_comments(reference_sql)
    depth, last = 0, -1
    for match in re.finditer(r"\(|\)|\border\s+by\b", body, re.IGNORECASE):
        token = match.group(0)
        if token == "(":
            depth += 1
        elif token == ")":
            depth -= 1
        elif depth == 0:
            last = match.end()
    if last < 0:
        return None
    clause = re.split(r"\b(?:limit|offset)\b", body[last:], flags=re.IGNORECASE)[0]
    lowered = [c.lower() for c in columns]
    keys = []
    for term in clause.strip().rstrip(";").split(","):
        term = re.sub(r"\b(asc|desc|nulls\s+first|nulls\s+last|collate\s+\w+)\b", "", term, flags=re.IGNORECASE).strip()
        term = term.strip('"`[]')
        if term.isdigit() and 1 <= int(term) <= len(columns):
            keys.append(int(term) - 1)
            continue
        name = term.split(".")[-1].strip('"`[]').lower()
        if name not in lowered:
            return None
        keys.append(lowered.index(name))
    return keys or None


def order_required(question: dict, reference_sql: str) -> bool:
    prompt = str(question.get("question") or question.get("prompt") or "")
    has_order_by = re.search(r"\border\s+by\b", _strip_comments(reference_sql), re.IGNORECASE)
    return bool(_ORDER_WORDS.search(prompt) and has_order_by)


def compare_results(candidate: SqlResult, reference: SqlResult, *, ordered: bool,
                    order_keys: Optional[list[int]] = None, equivalents: Optional[dict] = None) -> bool:
    equivalents = equivalents or {}
    if len(candidate.columns) != len(reference.columns):
        return False
    cand = [tuple(_normalize(v, equivalents) for v in row) for row in candidate.rows]
    ref = [tuple(_normalize(v, equivalents) for v in row) for row in reference.rows]
    if Counter(cand) != Counter(ref):
        return False
    if not ordered:
        return True
    if order_keys:
        # Rows tied on the required sort keys may come back in any order.
        return [tuple(r[i] for i in order_keys) for r in cand] == [tuple(r[i] for i in order_keys) for r in ref]
    return cand == ref


def grade_sql_answer(answer: Any, question: dict) -> SqlGrade:
    reference_sql = str(question.get("reference_sql") or "").strip()
    if not reference_sql:
        return SqlGrade("unavailable", "Question has no reference query.")
    candidate_sql = clean_candidate_sql(answer)
    schema_sql = str(question.get("schema_sql") or "") or None
    try:
        candidate = run_select(candidate_sql, schema_sql=schema_sql)
    except SqlRejected as exc:
        return SqlGrade("rejected", str(exc))
    except SqlExecutionError as exc:
        return SqlGrade("error", str(exc))
    try:
        reference = run_select(reference_sql, schema_sql=schema_sql)
    except (SqlRejected, SqlExecutionError) as exc:
        return SqlGrade("unavailable", f"Reference query failed: {exc}")
    ordered = order_required(question, reference_sql)
    keys = _reference_order_keys(reference_sql, reference.columns) if ordered else None
    equivalents = EQUIVALENT_VALUES.get(str(question.get("id") or ""), {})
    if compare_results(candidate, reference, ordered=ordered, order_keys=keys, equivalents=equivalents):
        return SqlGrade("match")
    return SqlGrade("mismatch", "Result set differs from the expected output.")
