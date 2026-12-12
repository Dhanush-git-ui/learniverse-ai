"""Read the text of an uploaded resume (PDF, DOCX or plain text). The file itself is not kept."""
from __future__ import annotations

import io
import re
import zipfile
from xml.etree import ElementTree

from fastapi import HTTPException

MAX_RESUME_BYTES = 1_500_000
MAX_RESUME_CHARS = 8000
_WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _tidy(text: str) -> str:
    text = text.replace("\x00", " ")
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()[:MAX_RESUME_CHARS]


def _pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError as exc:  # optional dependency
        raise HTTPException(415, "PDF reading is not available here. Upload a .docx or .txt file, or paste the text.") from exc
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise HTTPException(422, "This PDF is password-protected. Upload an unlocked copy.")
        return "\n".join((page.extract_text() or "") for page in reader.pages[:6])
    except HTTPException:
        raise
    except Exception as exc:  # pypdf raises many error types for damaged files
        raise HTTPException(422, "Could not read this PDF. Try saving it again or upload a .docx file.") from exc


def _docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > 5_000_000:
                raise HTTPException(422, "This document is too large to read.")
            root = ElementTree.fromstring(archive.read(info))
    except HTTPException:
        raise
    except (KeyError, zipfile.BadZipFile, ElementTree.ParseError) as exc:
        raise HTTPException(422, "Could not read this Word file. Save it as .docx and try again.") from exc
    paragraphs = []
    for paragraph in root.iter(f"{_WORD_NS}p"):
        paragraphs.append("".join(node.text or "" for node in paragraph.iter(f"{_WORD_NS}t")))
    return "\n".join(paragraphs)


def extract_resume_text(data: bytes, filename: str) -> str:
    if not data:
        raise HTTPException(422, "The file is empty.")
    if len(data) > MAX_RESUME_BYTES:
        raise HTTPException(413, "Upload a resume no larger than 1.5 MB.")
    name = (filename or "").lower()
    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        text = _pdf_text(data)
    elif name.endswith(".docx"):
        text = _docx_text(data)
    elif name.endswith(".txt") or name.endswith(".md"):
        text = data.decode("utf-8", errors="replace")
    else:
        raise HTTPException(415, "Upload a PDF, Word (.docx) or text file.")
    text = _tidy(text)
    if len(text) < 80:
        raise HTTPException(422, "Could not find enough text in this file. If it is a scanned image, paste the text instead.")
    return text
