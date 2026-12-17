"""Read the admin's workbook without evaluating spreadsheet formulas."""
from collections import Counter
from io import BytesIO
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, Field


HEADERS = ("Question", "Option A", "Option B", "Option C", "Option D", "Correct Option")
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_QUESTIONS = 500
MAX_WORKSHEET_ROWS = 5000
LETTERS = "ABCD"
MAX_TEST_CASES = 6
MAX_SCHEMA_CHARS = 20000
MAX_SHEETS = 10

# Question types the workbook accepts. A one-sheet workbook without a Type column is all MCQ;
# in a workbook with several sheets, each sheet is named after the type of its questions.
MCQ, FILL_BLANK, SQL, CODING, WRITTEN = "mcq", "fill_blank", "sql", "coding", "written"
TYPE_NAMES = {MCQ: "MCQ", FILL_BLANK: "Fill in the blank", SQL: "SQL", CODING: "Coding", WRITTEN: "Written"}
_TYPE_ALIASES = {
    "": MCQ, "mcq": MCQ, "multiple choice": MCQ, "multiple-choice": MCQ,
    "fill in the blank": FILL_BLANK, "fill in the blanks": FILL_BLANK, "fill-in-the-blank": FILL_BLANK,
    "fill-in-the-blanks": FILL_BLANK, "fill blank": FILL_BLANK, "fill_blank": FILL_BLANK, "blank": FILL_BLANK,
    "sql": SQL, "sql query": SQL, "coding": CODING, "code": CODING, "program": CODING, "programming": CODING,
    "written": WRITTEN, "descriptive": WRITTEN, "short answer": WRITTEN, "scenario": WRITTEN,
}
# Optional columns after the six MCQ columns, in template order.
TEXT_COLUMNS = {
    "Type": ("type", 40), "Section": ("section", 40), "Answer": ("answer", 20000), "Keywords": ("keywords", 2000),
    "Schema SQL": ("schema_sql", MAX_SCHEMA_CHARS), "Input Format": ("input_format", 2000),
    "Output Format": ("output_format", 2000), "Constraints": ("constraints", 2000), "Marks": ("marks", 10),
    # Optional labels: random draws give every student the same mix of topics and difficulties.
    "Topic": ("topic", 80), "Difficulty": ("difficulty", 20),
}
TEST_COLUMNS = tuple((f"Test {n} Input", f"Test {n} Output") for n in range(1, MAX_TEST_CASES + 1))
# Section given to a row of each type when the Section cell is empty.
DEFAULT_SECTIONS = {FILL_BLANK: "Fill in the blank", SQL: "SQL", CODING: "Coding", WRITTEN: "Written"}
# Friendlier header names used on the type sheets of the template; each one is read as Answer.
HEADER_ALIASES = {"accepted answers": "answer", "reference query": "answer", "reference solution": "answer",
                  "model answer": "answer"}
TEXT_COLUMNS_BY_KEY = {key: size for key, size in TEXT_COLUMNS.values()}


class CodingTestCase(BaseModel):
    stdin: str = Field(max_length=20000)
    expected: str = Field(max_length=20000)


class WorkbookQuestion(BaseModel):
    row_number: int = Field(ge=2, le=MAX_WORKSHEET_ROWS)
    sheet: str = Field(default="", max_length=31)
    question: str = Field(max_length=4000)
    options: list[str] = Field(default_factory=lambda: ["", "", "", ""], min_length=4, max_length=4)
    correct_option: str = Field(default="", max_length=50)
    section: str = Field(default="", max_length=40)
    type: str = Field(default="", max_length=40)
    answer: str = Field(default="", max_length=20000)
    keywords: str = Field(default="", max_length=2000)
    schema_sql: str = Field(default="", max_length=MAX_SCHEMA_CHARS)
    input_format: str = Field(default="", max_length=2000)
    output_format: str = Field(default="", max_length=2000)
    constraints: str = Field(default="", max_length=2000)
    tests: list[CodingTestCase] = Field(default_factory=list, max_length=MAX_TEST_CASES)
    marks: str = Field(default="", max_length=10)
    topic: str = Field(default="", max_length=80)
    difficulty: str = Field(default="", max_length=20)

    @property
    def kind(self) -> str | None:
        return _TYPE_ALIASES.get(" ".join(self.type.casefold().split()))

    @property
    def section_name(self) -> str:
        return self.section.strip() or DEFAULT_SECTIONS.get(self.kind or MCQ, "")


RESERVED_SECTIONS = {"coding", "real-world scenarios"}


def keyword_list(text: str) -> list[str]:
    """Keywords are separated by new lines, commas or semicolons."""
    parts = [" ".join(part.split()) for line in text.splitlines() for part in line.replace(";", ",").split(",")]
    return list(dict.fromkeys(part for part in parts if part))


def accepted_answers(text: str) -> list[str]:
    """Accepted answers for a blank are separated by a vertical bar or new lines."""
    parts = [" ".join(part.split()) for line in text.splitlines() for part in line.split("|")]
    return list(dict.fromkeys(part for part in parts if part))


TEST_HEADERS = tuple(name for pair in TEST_COLUMNS for name in pair)
# The template's sheets: each question type on its own sheet, with only the columns it uses.
TEMPLATE_SHEETS = {
    MCQ: ("Question", "Option A", "Option B", "Option C", "Option D", "Correct Option", "Section", "Marks"),
    FILL_BLANK: ("Question", "Accepted Answers", "Section", "Marks"),
    SQL: ("Question", "Reference Query", "Schema SQL", "Keywords", "Section", "Marks"),
    CODING: ("Question", "Input Format", "Output Format", "Constraints", *TEST_HEADERS, "Reference Solution", "Marks"),
    WRITTEN: ("Question", "Model Answer", "Keywords", "Section", "Marks"),
}
TEMPLATE_NOTES = {
    "Question": "The question shown to students.",
    "Correct Option": "A, B, C or D.",
    "Section": ("Optional. Questions with the same Section are grouped and can have their own timer. "
                "When empty, the sheet's own section is used (MCQs go to Aptitude)."),
    "Accepted Answers": "Mark the blank with ____ in the Question. Accepted answers separated by | (not case sensitive).",
    "Reference Query": "A student's query earns full marks when it returns the same rows as this query.",
    "Schema SQL": ("Optional: CREATE TABLE and INSERT statements for the tables the query uses. "
                   "When empty, the built-in Employee/Department sample tables are used. "
                   "Describe the tables in the Question too: students do not see this cell."),
    "Keywords": "Words or phrases, one per line, that earn marks when they appear in the answer.",
    "Input Format": "What the program reads.", "Output Format": "What the program prints.",
    "Constraints": "Optional.",
    "Test 1 Input": "What the program reads from standard input. Tests 1 and 2 are shown to students as examples.",
    "Test 1 Output": "The exact output expected for Test 1 Input.",
    "Reference Solution": "Optional. Shown to reviewers only.",
    "Model Answer": "Shown to reviewers only.",
    "Marks": "Optional. Marks for this question; leave empty to use the marks set on the upload page.",
}
TEMPLATE_EXAMPLES = {
    MCQ: [
        {"Question": "Which data structure follows FIFO?", "Option A": "Stack", "Option B": "Queue",
         "Option C": "Tree", "Option D": "Graph", "Correct Option": "B"},
        {"Question": "What is the time complexity of binary search?", "Option A": "O(n)", "Option B": "O(n²)",
         "Option C": "O(log n)", "Option D": "O(1)", "Correct Option": "C"},
    ],
    FILL_BLANK: [{"Question": "The SQL keyword that removes duplicate rows from a result is ____.",
                  "Accepted Answers": "DISTINCT | SELECT DISTINCT"}],
    SQL: [{"Question": ("Tables: Employee(emp_id, emp_name, dept_id, salary). "
                        "Write a query that returns the name and salary of every employee earning more than 70000."),
           "Reference Query": "SELECT emp_name, salary FROM Employee WHERE salary > 70000;",
           "Keywords": "SELECT\nWHERE\nsalary > 70000", "Marks": "10"}],
    CODING: [{"Question": "Given N integers, print their sum.",
              "Input Format": "The first line contains N. The second line contains N space-separated integers.",
              "Output Format": "Print one integer: the sum.", "Constraints": "1 ≤ N ≤ 100000",
              "Test 1 Input": "3\n1 2 3", "Test 1 Output": "6", "Test 2 Input": "2\n-5 5", "Test 2 Output": "0",
              "Test 3 Input": "1\n42", "Test 3 Output": "42", "Marks": "10",
              "Reference Solution": "n = int(input())\nprint(sum(map(int, input().split())))"}],
    WRITTEN: [{"Question": "Explain the difference between a process and a thread.",
               "Model Answer": "A process has its own memory space; threads share the memory of their process.",
               "Keywords": "memory\nshare\nprocess\nthread", "Marks": "5"}],
}
TEMPLATE_GUIDE = (
    "Learniverse question template",
    "",
    "Each question type has its own sheet: MCQ, Fill in the blank, SQL, Coding and Written.",
    "Each sheet becomes its own section of the test. Coding questions always go in the Coding section.",
    "Use the Section column to split a sheet into more sections (for example Aptitude and Reasoning on the MCQ sheet).",
    "Leave a sheet empty (headers only) or delete it if the test has no questions of that type.",
    "Hover over a column header for what goes in it. Replace or remove the example rows before uploading.",
    "Do not rename the sheets: the sheet name tells Learniverse the question type.",
)


def template_bytes() -> bytes:
    from openpyxl.comments import Comment
    from openpyxl.styles import Alignment, Font

    workbook = Workbook()
    guide = workbook.active
    guide.title = "How to use"
    for line in TEMPLATE_GUIDE:
        guide.append([line])
    guide["A1"].font = Font(bold=True, size=14)
    guide.column_dimensions["A"].width = 110
    widths = {"Question": 53, "Accepted Answers": 30, "Reference Query": 40, "Reference Solution": 40,
              "Model Answer": 40, "Keywords": 22, "Schema SQL": 30, "Input Format": 30, "Output Format": 30}
    for kind, headers in TEMPLATE_SHEETS.items():
        sheet = workbook.create_sheet(TYPE_NAMES[kind])
        sheet.append(headers)
        for cell in sheet[1]:
            cell.font = Font(bold=True)
            if cell.value in TEMPLATE_NOTES:
                cell.comment = Comment(TEMPLATE_NOTES[cell.value], "Learniverse")
        for example in TEMPLATE_EXAMPLES[kind]:
            sheet.append([example.get(name) for name in headers])
        sheet.freeze_panes = "A2"
        for index, name in enumerate(headers, start=1):
            sheet.column_dimensions[sheet.cell(1, index).column_letter].width = widths.get(name, 18)
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = Alignment(wrap_text=True, vertical="top")
    workbook.active = 1
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()


def _options_errors(row: WorkbookQuestion) -> list[str]:
    errors = []
    # Compare options as written: "HELLO" and "hello" are different answers to an output question.
    options = [" ".join(option.split()) for option in row.options]
    if not all(options):
        errors.append("All four options are required.")
    elif len(set(options)) != 4:
        errors.append("The four options must be distinct.")
    if any(len(option) > 1000 for option in row.options):
        errors.append("Each option must be 1,000 characters or fewer.")
    if row.correct_option.strip().upper() not in tuple(LETTERS):
        errors.append("Correct Option must be A, B, C or D.")
    return errors


def _type_errors(row: WorkbookQuestion) -> list[str]:
    kind = row.kind
    if kind is None:
        return ["Type must be MCQ, Fill in the blank, SQL, Coding or Written."]
    if kind == MCQ:
        return _options_errors(row)
    errors = []
    if kind == FILL_BLANK and not accepted_answers(row.answer):
        errors.append("Give at least one accepted Answer for the blank.")
    elif kind == SQL:
        if not row.answer.strip():
            errors.append("Give the reference query in the Answer column.")
        elif not row.answer.lstrip().casefold().startswith(("select", "with")):
            errors.append("The reference query must be a single SELECT (or WITH) statement.")
        else:
            from modules.assessment import sql_grading

            # Without Schema SQL the query runs on the built-in sample tables, so check it there.
            problem = sql_grading.check_question_schema(row.schema_sql.strip() or None, row.answer)
            if problem:
                errors.append(problem)
    elif kind == CODING:
        if not row.tests:
            errors.append("Give at least one test: Test 1 Input and Test 1 Output.")
        elif any(not case.expected.strip() for case in row.tests):
            errors.append("Every coding test needs an expected output.")
    elif kind == WRITTEN and not (row.answer.strip() or keyword_list(row.keywords)):
        errors.append("Give a model Answer or Keywords so the answer can be reviewed.")
    return errors


def _marks_errors(row: WorkbookQuestion) -> list[str]:
    if not row.marks.strip():
        return []
    try:
        value = float(row.marks)
    except ValueError:
        return ["Marks must be a number from 0.5 to 100."]
    if not 0.5 <= value <= 100 or round(value, 2) != value:
        return ["Marks must be a number from 0.5 to 100."]
    return []


def question_errors(rows: list[WorkbookQuestion]) -> list[list[str]]:
    prompts = [" ".join(row.question.casefold().split()) for row in rows]
    duplicates = Counter(prompts)
    # MCQs and blanks each either all name a Section or all leave it empty.
    sectioned = {row.kind for row in rows if row.kind in {MCQ, FILL_BLANK} and row.section.strip()}
    result = []
    for row, prompt in zip(rows, prompts):
        errors = []
        if not prompt:
            errors.append("Question is required.")
        elif duplicates[prompt] > 1:
            errors.append("Duplicate question in this upload.")
        errors += _type_errors(row) + _marks_errors(row)
        if row.kind in {MCQ, FILL_BLANK}:
            if row.kind in sectioned and not row.section.strip():
                errors.append(f"Give every {TYPE_NAMES[row.kind]} question a Section, or leave Section empty for all of them.")
            elif row.section.strip().casefold() in RESERVED_SECTIONS:
                errors.append("This Section name is reserved. Coding questions are added automatically.")
        elif row.kind == CODING and row.section.strip() and row.section.strip().casefold() != "coding":
            errors.append("Coding questions always go in the Coding section. Leave Section empty or write Coding.")
        elif row.kind in {SQL, WRITTEN} and row.section.strip().casefold() in RESERVED_SECTIONS:
            errors.append("This Section name is reserved for coding questions.")
        result.append(errors)
    return result


def _sheet_rows(rows, title: str):
    """At most MAX_WORKSHEET_ROWS rows of up to 64 (value, is_formula_or_error) cells."""
    result = []
    for index, cells in enumerate(rows, start=1):
        if index > MAX_WORKSHEET_ROWS:
            raise HTTPException(422, f"Use the first {MAX_WORKSHEET_ROWS:,} rows of the {title} sheet.")
        result.append(cells)
    return result


def _worksheets(data: bytes, extension: str) -> list[tuple[str, list]]:
    """Each worksheet's title and rows, in workbook order."""
    if extension == ".xls":
        from xlrd import open_workbook, XLRDError, XL_CELL_ERROR

        try:
            with open_workbook(file_contents=data, on_demand=True) as workbook:
                if workbook.nsheets > MAX_SHEETS:
                    raise HTTPException(422, f"Use a workbook with at most {MAX_SHEETS} worksheets.")
                sheets = []
                for sheet in (workbook.sheet_by_index(n) for n in range(workbook.nsheets)):
                    rows = ([(cell.value, cell.ctype == XL_CELL_ERROR) for cell in sheet.row(index)[:64]]
                            for index in range(min(sheet.nrows, MAX_WORKSHEET_ROWS + 1)))
                    sheets.append((sheet.name, _sheet_rows(rows, sheet.name)))
                return sheets
        except (XLRDError, ValueError, OSError, IndexError) as error:
            raise HTTPException(422, "Could not read this .xls workbook.") from error

    try:
        with ZipFile(BytesIO(data)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 25 * 1024 * 1024:
                raise HTTPException(413, "The expanded workbook is too large.")
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
        try:
            if len(workbook.worksheets) > MAX_SHEETS:
                raise HTTPException(422, f"Use a workbook with at most {MAX_SHEETS} worksheets.")
            sheets = []
            for sheet in workbook.worksheets:
                sheet.reset_dimensions()
                rows = ([(cell.value, cell.data_type in {"f", "e"}) for cell in cells]
                        for cells in sheet.iter_rows(max_col=64))
                sheets.append((sheet.title, _sheet_rows(rows, sheet.title)))
            return sheets
        finally:
            workbook.close()
    except (BadZipFile, InvalidFileException, ParseError, DefusedXmlException, ValueError, OSError, KeyError) as error:
        raise HTTPException(422, "Could not read this .xlsx workbook.") from error


def _cell_text(cell, *, keep_lines: bool = False) -> str:
    value, flagged = cell
    if value is None or flagged:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    return text.strip("\n") if keep_lines else text.strip()


def _header_key(value) -> str:
    name = " ".join(str(value or "").split()).casefold()
    return HEADER_ALIASES.get(name, name)


def _sheet_kind(title: str) -> str | None:
    """The question type a sheet is named after, such as "SQL" or "Fill in the blank"."""
    name = " ".join(title.casefold().split())
    if not name:
        return None
    return _TYPE_ALIASES.get(name) or _TYPE_ALIASES.get(name.removesuffix("s")) or (MCQ if name == "mcqs" else None)


def _parse_sheet(title: str, kind: str | None, sheet_rows: list, sheet: str, start_count: int):
    """Rows of one worksheet. kind is the sheet's question type in a workbook with one sheet per type."""
    header = sheet_rows[0] if sheet_rows else []
    columns = [_header_key(value) for value, _ in header]
    typed = columns.count("type") == 1
    # MCQ columns are required only where the sheet holds MCQs.
    required = HEADERS if kind == MCQ or (kind is None and not typed) else ("Question",)
    missing = [name for name in required if columns.count(name.casefold()) != 1]
    where = f"the {title} sheet" if sheet else "Excel"
    if missing:
        raise HTTPException(422, f"Row 1 of {where} must contain each column once: {', '.join(missing)}.")
    index = {name: columns.index(name.casefold()) for name in
             (*HEADERS, *TEXT_COLUMNS, *(n for pair in TEST_COLUMNS for n in pair))
             if columns.count(name.casefold()) == 1}
    blank = (None, False)
    rows, workbook_errors = [], []
    for number, row in enumerate(sheet_rows[1:], start=2):
        cell = lambda name: row[index[name]] if name in index and index[name] < len(row) else blank
        used = [cell(name) for name in index]
        if not any(_cell_text(value) for value in used) and not any(flagged for _, flagged in used):
            continue
        if start_count + len(rows) == MAX_QUESTIONS:
            raise HTTPException(422, f"Upload at most {MAX_QUESTIONS} questions per test.")
        # Formulas are never evaluated: a formula in any column the row uses is an error.
        errors = ["Replace formulas and Excel errors with plain values."] if any(flag for _, flag in used) else []
        # Test cells keep their leading spaces: a program's input can start with them.
        text = {name: _cell_text(cell(name), keep_lines=name.startswith("Test ")) for name in index}
        question = text.get("Question", "")
        limits = {"Question": 4000, "Correct Option": 50, **{name: size for name, (_, size) in TEXT_COLUMNS.items()}}
        if any(len(text.get(name, "")) > size for name, size in limits.items()):
            errors.append("Shorten this row: a cell is longer than its column allows.")
        tests = []
        for number_in, number_out in TEST_COLUMNS:
            stdin, expected = text.get(number_in, ""), text.get(number_out, "")
            if stdin or expected:
                tests.append(CodingTestCase(stdin=(stdin + "\n" if stdin else "")[:20000], expected=expected[:20000]))
        fields = {key: " ".join(text.get(name, "").split()) if key in {"type", "section", "marks", "topic", "difficulty"}
                  else text.get(name, "") for name, (key, _) in TEXT_COLUMNS.items()}
        fields = {key: value[:TEXT_COLUMNS_BY_KEY[key]] for key, value in fields.items()}
        if kind is not None:
            if fields["type"] and _TYPE_ALIASES.get(" ".join(fields["type"].casefold().split())) != kind:
                errors.append(f"This row's Type is not {TYPE_NAMES[kind]}: move it to its own sheet or clear Type.")
            fields["type"] = TYPE_NAMES[kind]
        rows.append(WorkbookQuestion(
            row_number=number, sheet=sheet, question=question[:4000],
            options=[text.get(name, "")[:4000] for name in HEADERS[1:5]],
            correct_option=text.get("Correct Option", "")[:50], tests=tests, **fields,
        ))
        workbook_errors.append(errors)
    return rows, workbook_errors


def parse_workbook(data: bytes, filename: str) -> list[dict]:
    extension = Path(filename).suffix.lower()
    if extension not in {".xlsx", ".xls"}:
        raise HTTPException(415, "Choose an .xlsx or .xls file.")
    sheets = _worksheets(data, extension)
    rows, workbook_errors = [], []
    if len(sheets) == 1:
        title, sheet_rows = sheets[0]
        # A lone sheet named after a type (the template with the others deleted) holds that type,
        # unless it has its own Type column; any other name is the classic one-sheet layout.
        header = [_header_key(value) for value, _ in (sheet_rows[0] if sheet_rows else [])]
        kind = None if "type" in header else _sheet_kind(title)
        rows, workbook_errors = _parse_sheet(title, kind, sheet_rows, title[:31] if kind else "", 0)
    else:
        # One sheet per question type. Other sheets (such as instructions) need no Question column.
        for title, sheet_rows in sheets:
            kind = _sheet_kind(title)
            header = [_header_key(value) for value, _ in (sheet_rows[0] if sheet_rows else [])]
            if kind is None and "question" not in header:
                continue
            if kind is None and "type" not in header:
                raise HTTPException(422, f'Name the "{title}" sheet MCQ, Fill in the blank, SQL, Coding or Written.')
            found, errors = _parse_sheet(title, kind, sheet_rows, title[:31], len(rows))
            rows += found
            workbook_errors += errors
    if not rows:
        raise HTTPException(422, "The workbook has no question rows.")
    return [
        {**row.model_dump(), "errors": errors + validation, "import_errors": errors}
        for row, errors, validation in zip(rows, workbook_errors, question_errors(rows))
    ]
