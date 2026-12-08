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


class WorkbookQuestion(BaseModel):
    row_number: int = Field(ge=2, le=MAX_WORKSHEET_ROWS)
    question: str = Field(max_length=4000)
    options: list[str] = Field(min_length=4, max_length=4)
    correct_option: str = Field(max_length=50)
    section: str = Field(default="", max_length=40)


RESERVED_SECTIONS = {"coding", "real-world scenarios"}


def template_bytes() -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Questions"
    sheet.append((*HEADERS, "Section"))
    sheet.append(("Which data structure follows FIFO?", "Stack", "Queue", "Tree", "Graph", "B"))
    sheet.append(("What is the time complexity of binary search?", "O(n)", "O(n²)", "O(log n)", "O(1)", "C"))
    sheet.freeze_panes = "A2"
    for column, width in zip("ABCDEF", (53, 20, 20, 20, 20, 20)):
        sheet.column_dimensions[column].width = width
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()


def question_errors(rows: list[WorkbookQuestion]) -> list[list[str]]:
    prompts = [" ".join(row.question.casefold().split()) for row in rows]
    duplicates = Counter(prompts)
    sectioned = any(row.section.strip() for row in rows)
    result = []
    for row, prompt in zip(rows, prompts):
        errors = []
        if not prompt:
            errors.append("Question is required.")
        elif duplicates[prompt] > 1:
            errors.append("Duplicate question in this upload.")
        options = [" ".join(option.casefold().split()) for option in row.options]
        if not all(options):
            errors.append("All four options are required.")
        elif len(set(options)) != 4:
            errors.append("The four options must be distinct.")
        if any(len(option) > 1000 for option in row.options):
            errors.append("Each option must be 1,000 characters or fewer.")
        if row.correct_option.strip().upper() not in tuple(LETTERS):
            errors.append("Correct Option must be A, B, C or D.")
        if sectioned and not row.section.strip():
            errors.append("Give every question a Section, or leave the whole column empty.")
        elif row.section.strip().casefold() in RESERVED_SECTIONS:
            errors.append("This Section name is reserved. Coding questions are added automatically.")
        result.append(errors)
    return result


def _worksheet_rows(data: bytes, extension: str):
    if extension == ".xls":
        from xlrd import open_workbook, XLRDError, XL_CELL_ERROR

        try:
            with open_workbook(file_contents=data, on_demand=True) as workbook:
                if workbook.nsheets != 1:
                    raise HTTPException(422, "Use a workbook with one worksheet.")
                sheet = workbook.sheet_by_index(0)
                for index in range(min(sheet.nrows, MAX_WORKSHEET_ROWS + 1)):
                    yield [(cell.value, cell.ctype == XL_CELL_ERROR) for cell in sheet.row(index)[:64]]
        except (XLRDError, ValueError, OSError, IndexError) as error:
            raise HTTPException(422, "Could not read this .xls workbook.") from error
        return

    try:
        with ZipFile(BytesIO(data)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 25 * 1024 * 1024:
                raise HTTPException(413, "The expanded workbook is too large.")
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
        try:
            if len(workbook.worksheets) != 1:
                raise HTTPException(422, "Use a workbook with one worksheet.")
            sheet = workbook.worksheets[0]
            sheet.reset_dimensions()
            for index, cells in enumerate(sheet.iter_rows(max_col=64), start=1):
                if index > MAX_WORKSHEET_ROWS:
                    raise HTTPException(422, f"Use the first {MAX_WORKSHEET_ROWS:,} rows of the worksheet.")
                yield [(cell.value, cell.data_type in {"f", "e"}) for cell in cells]
        finally:
            workbook.close()
    except (BadZipFile, InvalidFileException, ParseError, DefusedXmlException, ValueError, OSError, KeyError) as error:
        raise HTTPException(422, "Could not read this .xlsx workbook.") from error


def parse_workbook(data: bytes, filename: str) -> list[dict]:
    extension = Path(filename).suffix.lower()
    if extension not in {".xlsx", ".xls"}:
        raise HTTPException(415, "Choose an .xlsx or .xls file.")
    cells = iter(_worksheet_rows(data, extension))
    try:
        header = next(cells, [])
        columns = [str(value or "").strip().casefold() for value, _ in header]
        missing = [name for name in HEADERS if columns.count(name.casefold()) != 1]
        if missing:
            raise HTTPException(422, f"Excel row 1 must contain each column once: {', '.join(missing)}.")
        indexes = [columns.index(name.casefold()) for name in HEADERS]
        section_index = columns.index("section") if columns.count("section") == 1 else None
        rows = []
        workbook_errors = []
        for number, row in enumerate(cells, start=2):
            if number > MAX_WORKSHEET_ROWS:
                raise HTTPException(422, f"Use the first {MAX_WORKSHEET_ROWS:,} rows of the worksheet.")
            values = [row[index] if index < len(row) else (None, False) for index in indexes]
            text = [("" if value is None or flagged else str(value)).strip() for value, flagged in values]
            if not any(text) and not any(flagged for _, flagged in values):
                continue
            section_value, section_flagged = (row[section_index] if section_index is not None and section_index < len(row)
                                              else (None, False))
            section = "" if section_value is None or section_flagged else " ".join(str(section_value).split())
            if len(rows) == MAX_QUESTIONS:
                raise HTTPException(422, f"Upload at most {MAX_QUESTIONS} questions per test.")
            errors = ["Replace formulas and Excel errors with plain values."] if any(flag for _, flag in values) else []
            if len(text[0]) > 4000 or len(text[5]) > 50:
                errors.append("Shorten the question or correct option before continuing.")
            if section_flagged or len(section) > 40:
                errors.append("Use a plain Section name of 40 characters or fewer.")
            rows.append(WorkbookQuestion(row_number=number, question=text[0][:4000], options=text[1:5],
                                         correct_option=text[5][:50], section=section[:40]))
            workbook_errors.append(errors)
        if not rows:
            raise HTTPException(422, "The worksheet has no question rows.")
        return [
            {**row.model_dump(), "errors": errors + validation, "import_errors": errors}
            for row, errors, validation in zip(rows, workbook_errors, question_errors(rows))
        ]
    finally:
        cells.close()
