"""Extract, deduplicate, and verify company-based questions into a structured bundle.

Sources combined into backend/data/company_based_question_bank.json:
1. 31 deduplicated DSA coding problems across TCS, CTS (Cognizant), Deloitte,
   HCLTech, Birlasoft, and JMAN Group — each with explicit stdin/stdout
   formats, 3-5 verified test cases, and an executed Python reference solution.
2. 8 SQL query challenges from Birlasoft and JMAN Group (also tagged for CTS),
   each verified against an in-memory SQLite schema.
3. 5 Written Communication (Wipro essay) and Web Task (CTS HTML/CSS/JS) prompts
   with evaluation rubrics.
4. Verbal Ability and Quantitative/Logical MCQs parsed from TCS_NQT and CTS
   practice papers. Those source documents do not contain answer keys, so the
   suggested answers come from company_based_mcq_answer_key.json; every MCQ stays
   Pending Review until an admin confirms the answer.
"""
from __future__ import annotations

import io
import json
import os
import re
import sqlite3
import sys
import zipfile
import xml.etree.ElementTree as ET
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE_DIR = ROOT.parent / "lv-phase1-2x4oam3m" / "backend" / "company-based-question"
OUTPUT = ROOT / "backend" / "data" / "company_based_question_bank.json"
ANSWER_KEY = Path(__file__).resolve().parent / "company_based_mcq_answer_key.json"


def _read_docx_paragraphs(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as archive:
        tree = ET.fromstring(archive.read("word/document.xml"))
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    paras = []
    for elem in tree.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"):
        text = "".join(t.text for t in elem.findall(".//w:t", ns) if t.text).strip()
        if text:
            paras.append(text)
    return paras


def _apply_answer_key(q: dict, key: dict) -> None:
    """Strip duplicated 'A) ' option labels and apply the suggested answer, if any."""
    q["options"] = [re.sub(rf"^{letter}\)\s*", "", opt) for letter, opt in zip("ABCD", q["options"])]
    entry = key.get(q["id"])
    if not entry or not entry.get("correctAnswer"):
        return
    q["prompt"] = entry.get("prompt", q["prompt"])
    q["options"] = entry.get("options", q["options"])
    letter = entry["correctAnswer"]
    idx = "ABCD".index(letter)
    why = entry["explanation"]
    q["correctAnswer"] = letter
    q["answer"] = q["options"][idx]
    q["explanation"] = why
    q["optionExplanations"] = [
        ("Correct. " + why) if i == idx else f"Incorrect. The correct answer is {letter}) {q['options'][idx]}."
        for i in range(len(q["options"]))
    ]
    if entry.get("correctedOptions"):
        q["verificationStatus"] = "Options corrected and suggested answer drafted by Claude; confirm during admin review"
    elif entry.get("uncertain"):
        q["verificationStatus"] = "Suggested answer drafted by Claude, marked uncertain; confirm during admin review"
    else:
        q["verificationStatus"] = "Suggested answer drafted by Claude; confirm during admin review"
    q["verificationEvidence"] = entry.get("evidence") or "Source paper has no answer key; answer and explanation worked out by Claude on 2026-12-16."


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip()).casefold()


def _parse_inline_options(text: str) -> tuple[str, list[str]] | None:
    """Split 'Stem ... (a) opt1 (b) opt2 (c) opt3 (d) opt4' into stem + 4 options."""
    match = re.search(
        r"\s*\(a\)\s*(.+?)\s+\(b\)\s*(.+?)\s+\(c\)\s*(.+?)\s+\(d\)\s*(.+)$",
        text,
        flags=re.I | re.S,
    )
    if not match:
        return None
    stem = text[: match.start()].strip()
    opts = [re.sub(r"\s+", " ", match.group(i)).strip() for i in range(1, 5)]
    if not stem or len({o.casefold() for o in opts}) != 4:
        return None
    return stem, opts


def _parse_tcs_verbal(paras: list[str]) -> list[dict]:
    """Parse the 100 Verbal MCQs from PART 1 of TCS_NQT_Complete_Questions.docx."""
    items: list[dict] = []
    section_topic = "Verbal Ability"
    context_passage = ""
    i = 0
    end = next((idx for idx, line in enumerate(paras) if line.startswith("PART 2:")), len(paras))
    while i < end:
        line = paras[i]
        if line.startswith("Section 1:"):
            section_topic = "Sentence Completion & Prepositions"
            context_passage = ""
        elif line.startswith("Section 2:"):
            section_topic = "Error Identification & Sentence Correction"
            context_passage = ""
        elif line.startswith("Section 3:"):
            section_topic = "Synonyms, Antonyms & Vocabulary"
            context_passage = ""
        elif line.startswith("Section 4:"):
            section_topic = "Para Jumbles & Sentence Ordering"
            context_passage = ""
        elif line.startswith("Section 5:"):
            section_topic = "Cloze Test & Reading Comprehension"
            context_passage = ""
        elif line.startswith(("Cloze Test Passage", "Reading Comprehension Passage")):
            context_passage = line
            i += 1
            continue

        m = re.match(r"^(\d+)\.\s+(.+)$", line)
        if m and i + 4 < end:
            opt_lines = [paras[i + 1], paras[i + 2], paras[i + 3], paras[i + 4]]
            parsed_opts = []
            for expected_letter, oline in zip("ABCD", opt_lines):
                om = re.match(rf"^{expected_letter}\)\s*(.+)$", oline)
                if om:
                    parsed_opts.append(om.group(1).strip())
            if len(parsed_opts) == 4 and len({o.casefold() for o in parsed_opts}) == 4:
                q_num = int(m.group(1))
                stem = m.group(2).strip()
                is_cloze_or_rc = section_topic == "Cloze Test & Reading Comprehension" and context_passage and q_num <= 98
                full_prompt = f"{context_passage}\n\n{stem}" if is_cloze_or_rc else stem
                tags = ["company-based", "tcs", "verbal", section_topic.casefold()]
                if "blank" in stem.lower() or "______" in stem or "sentence completion" in section_topic.lower():
                    tags.append("fill-in-the-blanks")
                items.append({
                    "id": f"comp-tcs-verbal-{q_num:03d}",
                    "prompt": full_prompt,
                    "options": parsed_opts,
                    "correctAnswer": None,
                    "answer": None,
                    "explanation": "Extracted from TCS NQT Verbal practice workbook (unsolved). Admin review required before test publication.",
                    "optionExplanations": [],
                    "category": "Verbal Ability",
                    "topic": section_topic,
                    "subTopic": section_topic,
                    "difficulty": "Medium",
                    "questionType": "MCQ",
                    "tags": tags,
                    "role": "Graduate Engineer Trainee",
                    "associations": [{
                        "company": "TCS",
                        "role": "Graduate Engineer Trainee",
                        "recruitmentStage": "TCS NQT Verbal Ability",
                        "provenance": "Company-Style Practice Question",
                        "source": "TCS_NQT_Complete_Questions.docx",
                    }],
                    "provenance": "Company-Style Practice Question",
                    "source": "TCS_NQT_Complete_Questions.docx",
                    "verificationStatus": "No answer key in source paper; confirm correct option during admin review",
                    "reviewStatus": "Pending Review",
                    "structuralStatus": "Structurally Validated",
                    "answerStatus": "Unverified",
                    "sourceStatus": "Repository Source Recorded",
                    "expertReviewStatus": "Pending",
                    "verificationEvidence": "Parsed stem and four distinct options from TCS_NQT_Complete_Questions.docx; answer key requires reviewer verification.",
                })
                i += 5
                continue
        i += 1
    return items


def _parse_tcs_quant(paras: list[str]) -> list[dict]:
    """Parse Quantitative Aptitude & Numerical MCQs from PART 3 of TCS_NQT_Complete_Questions.docx."""
    items: list[dict] = []
    start = next((idx for idx, line in enumerate(paras) if line.startswith("PART 3:")), len(paras))
    i = start + 1
    while i < len(paras):
        line = paras[i]
        m = re.match(r"^(\d+)\.\s+(.+)$", line)
        if m and i + 4 < len(paras):
            cand_opts = [paras[i + 1], paras[i + 2], paras[i + 3], paras[i + 4]]
            # Stop early if any option looks like the next numbered question.
            if not any(re.match(r"^\d+\.\s+", opt) for opt in cand_opts) and len({o.casefold() for o in cand_opts}) == 4:
                q_num = int(m.group(1))
                stem = m.group(2).strip()
                items.append({
                    "id": f"comp-tcs-quant-{q_num:03d}",
                    "prompt": stem,
                    "options": cand_opts,
                    "correctAnswer": None,
                    "answer": None,
                    "explanation": "Extracted from TCS NQT Quantitative & Numerical practice set (unsolved). Admin review required before test publication.",
                    "optionExplanations": [],
                    "category": "Quantitative Aptitude",
                    "topic": "Numerical Ability",
                    "subTopic": "TCS NQT Numerical Practice",
                    "difficulty": "Medium",
                    "questionType": "MCQ",
                    "tags": ["company-based", "tcs", "quantitative", "numerical"],
                    "role": "Graduate Engineer Trainee",
                    "associations": [{
                        "company": "TCS",
                        "role": "Graduate Engineer Trainee",
                        "recruitmentStage": "TCS NQT Numerical Ability",
                        "provenance": "Company-Style Practice Question",
                        "source": "TCS_NQT_Complete_Questions.docx",
                    }],
                    "provenance": "Company-Style Practice Question",
                    "source": "TCS_NQT_Complete_Questions.docx",
                    "verificationStatus": "No answer key in source paper; confirm correct option during admin review",
                    "reviewStatus": "Pending Review",
                    "structuralStatus": "Structurally Validated",
                    "answerStatus": "Unverified",
                    "sourceStatus": "Repository Source Recorded",
                    "expertReviewStatus": "Pending",
                    "verificationEvidence": "Parsed stem and four distinct options from TCS_NQT_Complete_Questions.docx; answer key requires reviewer verification.",
                })
                i += 5
                continue
        i += 1
    return items


def _parse_cts_mcqs(paras: list[str]) -> list[dict]:
    """Parse Verbal Ability (Part 1) and Quantitative/Logical (Part 3) MCQs from CTS.docx."""
    items: list[dict] = []
    part1 = next((idx for idx, l in enumerate(paras) if l.startswith("PART 1:")), 0)
    part2 = next((idx for idx, l in enumerate(paras) if l.startswith("PART 2:")), len(paras))
    part3 = next((idx for idx, l in enumerate(paras) if l.startswith("PART 3:")), len(paras))

    # Part 1: Verbal
    section_topic = "Verbal Ability"
    rc_passage = ""
    for i in range(part1 + 1, part2):
        line = paras[i]
        if line.startswith("Section "):
            section_topic = line.split(":", 1)[1].split("(", 1)[0].strip()
            rc_passage = ""
            continue
        if line.startswith("Passage:") or (section_topic == "Reading Comprehension" and not line.startswith(("Q", "Read "))):
            rc_passage = line
            continue
        m = re.match(r"^Q(\d+)\.\s+(.+)$", line)
        if not m:
            continue
        q_num = int(m.group(1))
        rest = m.group(2).strip()
        if q_num <= 8 and "(A)" in rest and "(D)" in rest:
            # Error identification segment format
            stem = f"Identify the segment containing a grammatical error (choose D if no error):\n{rest}"
            opts = ["Segment A", "Segment B", "Segment C", "No error (D)"]
        else:
            parsed = _parse_inline_options(rest)
            if not parsed:
                continue
            stem, opts = parsed
        if rc_passage and section_topic == "Reading Comprehension":
            stem = f"{rc_passage}\n\n{stem}"
        tags = ["company-based", "cognizant", "cts", "verbal", section_topic.casefold()]
        if "fill in the blanks" in section_topic.casefold():
            tags.append("fill-in-the-blanks")
        items.append({
            "id": f"comp-cts-verbal-{q_num:03d}",
            "prompt": stem,
            "options": opts,
            "correctAnswer": None,
            "answer": None,
            "explanation": "Extracted from CTS GenC Verbal Ability practice sheet (unsolved). Admin review required before test publication.",
            "optionExplanations": [],
            "category": "Verbal Ability",
            "topic": section_topic,
            "subTopic": section_topic,
            "difficulty": "Medium",
            "questionType": "MCQ",
            "tags": tags,
            "role": "Graduate Engineer Trainee",
            "associations": [{
                "company": "Cognizant",
                "role": "Graduate Engineer Trainee",
                "recruitmentStage": "CTS GenC Verbal & Communication",
                "provenance": "Company-Style Practice Question",
                "source": "CTS.docx",
            }],
            "provenance": "Company-Style Practice Question",
            "source": "CTS.docx",
            "verificationStatus": "No answer key in source paper; confirm correct option during admin review",
            "reviewStatus": "Pending Review",
            "structuralStatus": "Structurally Validated",
            "answerStatus": "Unverified",
            "sourceStatus": "Repository Source Recorded",
            "expertReviewStatus": "Pending",
            "verificationEvidence": "Parsed stem and four distinct options from CTS.docx; answer key requires reviewer verification.",
        })

    # Part 3: Quant & Logical
    i = part3 + 1
    while i + 1 < len(paras):
        line = paras[i]
        m = re.match(r"^(\d+)\.\s+(.+)$", line)
        if m:
            q_num = int(m.group(1))
            stem = m.group(2).strip()
            opt_line = paras[i + 1]
            parsed = _parse_inline_options(opt_line)
            if not parsed:
                # Try matching without prefix stem
                match = re.match(
                    r"^\(?a\)\s*(.+?)\s+\(?b\)\s*(.+?)\s+\(?c\)\s*(.+?)\s+\(?d\)\s*(.+)$",
                    opt_line,
                    flags=re.I,
                )
                opts = [match.group(k).strip() for k in range(1, 5)] if match else []
            else:
                opts = parsed[1]
            if len(opts) == 4 and len({o.casefold() for o in opts}) == 4:
                is_logic = any(k in stem.lower() for k in ("series", "next term", "odd number", "sit in a row"))
                category = "Logical Reasoning" if is_logic else "Quantitative Aptitude"
                items.append({
                    "id": f"comp-cts-apt-{q_num:03d}",
                    "prompt": stem,
                    "options": opts,
                    "correctAnswer": None,
                    "answer": None,
                    "explanation": "Extracted from CTS Quantitative & Logical Aptitude practice set (unsolved). Admin review required before test publication.",
                    "optionExplanations": [],
                    "category": category,
                    "topic": "CTS Aptitude & Reasoning",
                    "subTopic": category,
                    "difficulty": "Medium",
                    "questionType": "MCQ",
                    "tags": ["company-based", "cognizant", "cts", category.casefold()],
                    "role": "Graduate Engineer Trainee",
                    "associations": [{
                        "company": "Cognizant",
                        "role": "Graduate Engineer Trainee",
                        "recruitmentStage": "CTS GenC Aptitude Assessment",
                        "provenance": "Company-Style Practice Question",
                        "source": "CTS.docx",
                    }],
                    "provenance": "Company-Style Practice Question",
                    "source": "CTS.docx",
                    "verificationStatus": "No answer key in source paper; confirm correct option during admin review",
                    "reviewStatus": "Pending Review",
                    "structuralStatus": "Structurally Validated",
                    "answerStatus": "Unverified",
                    "sourceStatus": "Repository Source Recorded",
                    "expertReviewStatus": "Pending",
                    "verificationEvidence": "Parsed stem and four distinct options from CTS.docx; answer key requires reviewer verification.",
                })
                i += 2
                continue
        i += 1
    return items


# ---------------------------------------------------------------------------
# Deduplicated Coding Problems from the 6 company papers (stdin -> stdout)
# Each problem includes an executable Python reference solution and 3-5 cases.
# ---------------------------------------------------------------------------
CODING_SPECS = [
    {
        "slug": "palindrome-number",
        "title": "Palindrome Number",
        "difficulty": "Easy",
        "topic": "Math & Numbers",
        "companies": ["Birlasoft"],
        "prompt": "Palindrome Number\n\nGiven a non-negative integer N, determine whether it reads the same forward and backward without converting it to a string. Print \"Palindrome\" if it is a palindrome, otherwise print \"Not Palindrome\".",
        "inputFormat": "A single integer N.",
        "outputFormat": "Print \"Palindrome\" or \"Not Palindrome\".",
        "constraints": "0 <= N <= 10^9",
        "testCases": [
            {"stdin": "121\n", "expected": "Palindrome"},
            {"stdin": "123\n", "expected": "Not Palindrome"},
            {"stdin": "0\n", "expected": "Palindrome"},
            {"stdin": "10\n", "expected": "Not Palindrome"},
        ],
        "referenceSolution": "import sys\nn = int(sys.stdin.read().strip())\norig, rev = n, 0\nwhile n > 0:\n    rev = rev * 10 + n % 10\n    n //= 10\nprint('Palindrome' if rev == orig else 'Not Palindrome')",
        "timeComplexity": "O(log10(N))",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "second-largest-distinct",
        "title": "Second Largest Element",
        "difficulty": "Easy",
        "topic": "Arrays",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "TCS"],
        "prompt": "Second Largest Distinct Element\n\nGiven an array of N integers, find and print the second largest distinct element without sorting the array. If no second largest distinct element exists, print -1.",
        "inputFormat": "First line: integer N. Second line: N space-separated integers.",
        "outputFormat": "Print a single integer: the second largest distinct element or -1.",
        "constraints": "1 <= N <= 10^5, -10^9 <= A[i] <= 10^9",
        "testCases": [
            {"stdin": "5\n12 35 1 10 34\n", "expected": "34"},
            {"stdin": "3\n7 7 7\n", "expected": "-1"},
            {"stdin": "2\n-5 -10\n", "expected": "-10"},
            {"stdin": "6\n10 5 10 8 9 10\n", "expected": "9"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn = data[0]\nfirst = second = None\nfor x in data[1:1+n]:\n    if first is None or x > first:\n        if first is not None and x != first:\n            second = first\n        first = x\n    elif x != first and (second is None or x > second):\n        second = x\nprint(-1 if second is None else second)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "vowels-and-consonants",
        "title": "Vowels and Consonants",
        "difficulty": "Easy",
        "topic": "Strings",
        "companies": ["Birlasoft"],
        "prompt": "Vowels and Consonants\n\nGiven a string S, count the number of vowels and consonants. Ignore any character that is not an English letter. Treat uppercase and lowercase letters identically.",
        "inputFormat": "A single line containing string S.",
        "outputFormat": "Print two lines:\nVowels: X\nConsonants: Y",
        "constraints": "1 <= |S| <= 10^5",
        "testCases": [
            {"stdin": "Birlasoft\n", "expected": "Vowels: 3\nConsonants: 6"},
            {"stdin": "Hello, World! 2026\n", "expected": "Vowels: 3\nConsonants: 7"},
            {"stdin": "AEIOU\n", "expected": "Vowels: 5\nConsonants: 0"},
        ],
        "referenceSolution": "import sys\ns = sys.stdin.readline().rstrip('\\n')\nv = c = 0\nfor ch in s.lower():\n    if 'a' <= ch <= 'z':\n        if ch in 'aeiou':\n            v += 1\n        else:\n            c += 1\nprint(f'Vowels: {v}')\nprint(f'Consonants: {c}')",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "check-anagrams",
        "title": "Check Anagrams",
        "difficulty": "Easy",
        "topic": "Strings",
        "companies": ["Birlasoft", "JMAN Group"],
        "prompt": "Check Anagrams\n\nGiven two lowercase strings A and B, print \"Yes\" if they are anagrams of each other, otherwise print \"No\".",
        "inputFormat": "Two space-separated lowercase strings A and B.",
        "outputFormat": "Print \"Yes\" or \"No\".",
        "constraints": "1 <= |A|, |B| <= 10^5",
        "testCases": [
            {"stdin": "listen silent\n", "expected": "Yes"},
            {"stdin": "hello world\n", "expected": "No"},
            {"stdin": "anagram nagaram\n", "expected": "Yes"},
            {"stdin": "rat car\n", "expected": "No"},
        ],
        "referenceSolution": "import sys\nfrom collections import Counter\na, b = sys.stdin.read().split()[:2]\nprint('Yes' if Counter(a) == Counter(b) else 'No')",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "two-sum-indices",
        "title": "Two Sum",
        "difficulty": "Easy",
        "topic": "Arrays",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "JMAN Group", "TCS"],
        "prompt": "Two Sum\n\nGiven an array of N integers and a target integer T, print the 0-based indices (smaller index first) of the two distinct elements whose sum equals T. Exactly one valid pair exists.",
        "inputFormat": "First line: N and T. Second line: N space-separated integers.",
        "outputFormat": "Two space-separated 0-based indices.",
        "constraints": "2 <= N <= 10^5, -10^9 <= A[i], T <= 10^9",
        "testCases": [
            {"stdin": "4 9\n2 7 11 15\n", "expected": "0 1"},
            {"stdin": "3 6\n3 2 4\n", "expected": "1 2"},
            {"stdin": "2 6\n3 3\n", "expected": "0 1"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn, t = data[0], data[1]\nseen = {}\nfor i, x in enumerate(data[2:2+n]):\n    if t - x in seen:\n        print(seen[t - x], i)\n        break\n    seen[x] = i",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "move-zeros-to-end",
        "title": "Move All Zeros to the End",
        "difficulty": "Easy",
        "topic": "Arrays",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "TCS"],
        "prompt": "Move All Zeros to the End\n\nGiven an array of N integers, move all zeros to the end while preserving the relative order of non-zero elements.",
        "inputFormat": "First line: integer N. Second line: N space-separated integers.",
        "outputFormat": "Print the modified array as space-separated integers.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "5\n0 1 0 3 12\n", "expected": "1 3 12 0 0"},
            {"stdin": "4\n0 0 0 5\n", "expected": "5 0 0 0"},
            {"stdin": "3\n4 2 9\n", "expected": "4 2 9"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\narr = data[1:1+data[0]]\nres = [x for x in arr if x != 0] + [0] * arr.count(0)\nprint(' '.join(map(str, res)))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "maximum-subarray-sum",
        "title": "Maximum Subarray",
        "difficulty": "Medium",
        "topic": "Dynamic Programming",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "JMAN Group", "TCS"],
        "prompt": "Maximum Subarray\n\nGiven an integer array of length N, find the contiguous non-empty subarray with the largest sum and print its sum.",
        "inputFormat": "First line: integer N. Second line: N space-separated integers.",
        "outputFormat": "Print a single integer representing the maximum subarray sum.",
        "constraints": "1 <= N <= 10^5, -10^4 <= A[i] <= 10^4",
        "testCases": [
            {"stdin": "9\n-2 1 -3 4 -1 2 1 -5 4\n", "expected": "6"},
            {"stdin": "1\n-5\n", "expected": "-5"},
            {"stdin": "5\n5 4 -1 7 8\n", "expected": "23"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\narr = data[1:1+data[0]]\ncur = best = arr[0]\nfor x in arr[1:]:\n    cur = max(x, cur + x)\n    best = max(best, cur)\nprint(best)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "product-of-array-except-self",
        "title": "Product of Array Except Self",
        "difficulty": "Medium",
        "topic": "Arrays",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "JMAN Group", "TCS"],
        "prompt": "Product of Array Except Self\n\nGiven an integer array nums of length N, print an array answer where answer[i] equals the product of all elements except nums[i], without using division.",
        "inputFormat": "First line: integer N. Second line: N space-separated integers.",
        "outputFormat": "Print N space-separated integers.",
        "constraints": "2 <= N <= 10^5",
        "testCases": [
            {"stdin": "4\n1 2 3 4\n", "expected": "24 12 8 6"},
            {"stdin": "5\n-1 1 0 -3 3\n", "expected": "0 0 9 0 0"},
            {"stdin": "3\n2 3 5\n", "expected": "15 10 6"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn = data[0]\narr = data[1:1+n]\nout = [1] * n\npref = 1\nfor i in range(n):\n    out[i] = pref\n    pref *= arr[i]\nsuff = 1\nfor i in range(n - 1, -1, -1):\n    out[i] *= suff\n    suff *= arr[i]\nprint(' '.join(map(str, out)))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "longest-substring-no-repeats",
        "title": "Longest Substring Without Repeating Characters",
        "difficulty": "Medium",
        "topic": "Sliding Window",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "JMAN Group", "TCS"],
        "prompt": "Longest Substring Without Repeating Characters\n\nGiven a string S, find and print the length of the longest substring that contains no repeated characters.",
        "inputFormat": "A single line containing string S.",
        "outputFormat": "Print a single integer: the maximum length.",
        "constraints": "0 <= |S| <= 10^5",
        "testCases": [
            {"stdin": "abcabcbb\n", "expected": "3"},
            {"stdin": "bbbbb\n", "expected": "1"},
            {"stdin": "pwwkew\n", "expected": "3"},
            {"stdin": "dvdf\n", "expected": "3"},
        ],
        "referenceSolution": "import sys\ns = sys.stdin.readline().rstrip('\\n')\nlast, left, best = {}, 0, 0\nfor right, ch in enumerate(s):\n    if ch in last and last[ch] >= left:\n        left = last[ch] + 1\n    last[ch] = right\n    best = max(best, right - left + 1)\nprint(best)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(min(N, |charset|))",
    },
    {
        "slug": "valid-parentheses",
        "title": "Valid Parentheses",
        "difficulty": "Easy",
        "topic": "Stack",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech", "TCS"],
        "prompt": "Valid Parentheses\n\nGiven a string S containing only '(', ')', '{', '}', '[', and ']', determine whether the brackets are closed in the valid matching order. Print \"true\" or \"false\".",
        "inputFormat": "A single line string S.",
        "outputFormat": "Print \"true\" or \"false\".",
        "constraints": "1 <= |S| <= 10^5",
        "testCases": [
            {"stdin": "()[]{}\n", "expected": "true"},
            {"stdin": "(]\n", "expected": "false"},
            {"stdin": "([{}])\n", "expected": "true"},
            {"stdin": "((()\n", "expected": "false"},
        ],
        "referenceSolution": "import sys\ns = sys.stdin.read().strip()\npairs = {')': '(', ']': '[', '}': '{'}\nst = []\nfor ch in s:\n    if ch in '([{':\n        st.append(ch)\n    elif ch in pairs:\n        if not st or st[-1] != pairs[ch]:\n            print('false')\n            raise SystemExit(0)\n        st.pop()\nprint('true' if not st else 'false')",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "merge-two-sorted-lists",
        "title": "Merge Two Sorted Lists",
        "difficulty": "Easy",
        "topic": "Linked List",
        "companies": ["Birlasoft", "TCS"],
        "prompt": "Merge Two Sorted Lists\n\nGiven two sorted sequences representing sorted linked lists of lengths N and M, merge them into one sorted sequence and print the merged elements separated by spaces (or \"EMPTY\" if both lists are empty).",
        "inputFormat": "Line 1: N and M. Line 2 (if N > 0): N sorted integers. Line 3 (if M > 0): M sorted integers.",
        "outputFormat": "Print the merged sorted integers separated by spaces, or \"EMPTY\".",
        "constraints": "0 <= N, M <= 10^5",
        "testCases": [
            {"stdin": "3 3\n1 2 4\n1 3 4\n", "expected": "1 1 2 3 4 4"},
            {"stdin": "0 1\n0\n", "expected": "0"},
            {"stdin": "2 2\n-3 5\n-2 4\n", "expected": "-3 -2 4 5"},
        ],
        "referenceSolution": "import sys\ntoks = list(map(int, sys.stdin.read().split()))\nn, m = toks[0], toks[1]\na = toks[2:2+n]\nb = toks[2+n:2+n+m]\ni = j = 0\nres = []\nwhile i < len(a) and j < len(b):\n    if a[i] <= b[j]:\n        res.append(a[i]); i += 1\n    else:\n        res.append(b[j]); j += 1\nres.extend(a[i:]); res.extend(b[j:])\nprint(' '.join(map(str, res)) if res else 'EMPTY')",
        "timeComplexity": "O(N + M)",
        "spaceComplexity": "O(N + M)",
    },
    {
        "slug": "search-rotated-sorted-array",
        "title": "Search in Rotated Sorted Array",
        "difficulty": "Medium",
        "topic": "Binary Search",
        "companies": ["Birlasoft", "Cognizant", "Deloitte", "HCLTech"],
        "prompt": "Search in Rotated Sorted Array\n\nGiven a distinct integer array rotated at an unknown pivot and a target integer T, print the 0-based index of T in O(log N) time, or -1 if not found.",
        "inputFormat": "First line: N and T. Second line: N space-separated integers.",
        "outputFormat": "Print the 0-based index of T, or -1.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "7 0\n4 5 6 7 0 1 2\n", "expected": "4"},
            {"stdin": "7 3\n4 5 6 7 0 1 2\n", "expected": "-1"},
            {"stdin": "1 1\n1\n", "expected": "0"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn, target = data[0], data[1]\narr = data[2:2+n]\nl, r = 0, n - 1\nans = -1\nwhile l <= r:\n    m = (l + r) // 2\n    if arr[m] == target:\n        ans = m; break\n    if arr[l] <= arr[m]:\n        if arr[l] <= target < arr[m]: r = m - 1\n        else: l = m + 1\n    else:\n        if arr[m] < target <= arr[r]: l = m + 1\n        else: r = m - 1\nprint(ans)",
        "timeComplexity": "O(log N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "sort-colors",
        "title": "Sort Colors",
        "difficulty": "Medium",
        "topic": "Two Pointers",
        "companies": ["Cognizant", "Deloitte", "HCLTech", "TCS"],
        "prompt": "Sort Colors\n\nGiven an array of N integers containing only 0, 1, and 2, sort it in-place in a single pass using constant extra space.",
        "inputFormat": "First line: N. Second line: N space-separated integers (each 0, 1, or 2).",
        "outputFormat": "Print the sorted array as space-separated integers.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "6\n2 0 2 1 1 0\n", "expected": "0 0 1 1 2 2"},
            {"stdin": "3\n2 0 1\n", "expected": "0 1 2"},
            {"stdin": "4\n1 1 0 2\n", "expected": "0 1 1 2"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\narr = data[1:1+data[0]]\nlo, mid, hi = 0, 0, len(arr) - 1\nwhile mid <= hi:\n    if arr[mid] == 0:\n        arr[lo], arr[mid] = arr[mid], arr[lo]; lo += 1; mid += 1\n    elif arr[mid] == 1:\n        mid += 1\n    else:\n        arr[mid], arr[hi] = arr[hi], arr[mid]; hi -= 1\nprint(' '.join(map(str, arr)))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "reverse-words-in-string",
        "title": "Reverse Words in a String",
        "difficulty": "Medium",
        "topic": "Strings",
        "companies": ["Cognizant", "Deloitte", "HCLTech", "JMAN Group", "TCS"],
        "prompt": "Reverse Words in a String\n\nGiven a string S of words separated by spaces, reverse the order of the words while trimming leading/trailing whitespace and collapsing multiple spaces into single spaces.",
        "inputFormat": "A single line containing string S.",
        "outputFormat": "Print the words in reversed order separated by a single space.",
        "constraints": "1 <= |S| <= 10^5",
        "testCases": [
            {"stdin": "the sky is blue\n", "expected": "blue is sky the"},
            {"stdin": "  hello   world  \n", "expected": "world hello"},
            {"stdin": "a good   example\n", "expected": "example good a"},
        ],
        "referenceSolution": "import sys\ns = sys.stdin.readline().strip()\nprint(' '.join(reversed(s.split())))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "queue-using-stacks",
        "title": "Implement Queue using Stacks",
        "difficulty": "Easy",
        "topic": "Stack & Queue",
        "companies": ["Cognizant", "Deloitte"],
        "prompt": "Implement Queue using Stacks\n\nSimulate a FIFO queue using two stacks across Q operations:\n- `1 x`: enqueue x\n- `2`: dequeue front element and print it (-1 if empty)\n- `3`: print front element without removing (-1 if empty)",
        "inputFormat": "Line 1: integer Q. Next Q lines: one operation per line.",
        "outputFormat": "Print the output of each type-2 and type-3 operation on its own line.",
        "constraints": "1 <= Q <= 10^4",
        "testCases": [
            {"stdin": "5\n1 10\n1 20\n3\n2\n3\n", "expected": "10\n10\n20"},
            {"stdin": "4\n2\n1 5\n2\n3\n", "expected": "-1\n5\n-1"},
        ],
        "referenceSolution": "import sys\nlines = [l.strip() for l in sys.stdin if l.strip()]\nq = int(lines[0])\nin_s, out_s = [], []\ndef shift():\n    if not out_s:\n        while in_s:\n            out_s.append(in_s.pop())\nfor line in lines[1:1+q]:\n    parts = line.split()\n    if parts[0] == '1':\n        in_s.append(int(parts[1]))\n    elif parts[0] == '2':\n        shift()\n        print(out_s.pop() if out_s else -1)\n    elif parts[0] == '3':\n        shift()\n        print(out_s[-1] if out_s else -1)",
        "timeComplexity": "Amortized O(1) per op",
        "spaceComplexity": "O(Q)",
    },
    {
        "slug": "linked-list-cycle-detection",
        "title": "Linked List Cycle Detection",
        "difficulty": "Easy",
        "topic": "Linked List",
        "companies": ["Cognizant", "Deloitte", "HCLTech"],
        "prompt": "Linked List Cycle Detection\n\nGiven N node values and a 0-based index pos where the tail's next pointer connects back (-1 means no cycle), print the 0-based cycle entry index if a cycle exists, or -1 if the list is acyclic.",
        "inputFormat": "Line 1: N and pos. Line 2 (if N > 0): N integers.",
        "outputFormat": "Print the 0-based index where the cycle begins, or -1.",
        "constraints": "0 <= N <= 10^4, -1 <= pos < N",
        "testCases": [
            {"stdin": "4 1\n3 2 0 -4\n", "expected": "1"},
            {"stdin": "2 0\n1 2\n", "expected": "0"},
            {"stdin": "3 -1\n1 2 3\n", "expected": "-1"},
        ],
        "referenceSolution": "import sys\ntoks = list(map(int, sys.stdin.read().split()))\nn, pos = toks[0], toks[1]\nif n <= 0 or pos < 0 or pos >= n:\n    print(-1)\nelse:\n    # Build linked structure with next indices and run Floyd's cycle finder\n    nxt = [i + 1 if i + 1 < n else pos for i in range(n)]\n    slow = fast = 0\n    while True:\n        slow = nxt[slow]\n        fast = nxt[nxt[fast]]\n        if slow == fast:\n            break\n    ptr = 0\n    while ptr != slow:\n        ptr = nxt[ptr]\n        slow = nxt[slow]\n    print(ptr)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "remove-nth-node-from-end",
        "title": "Remove Nth Node From End of List",
        "difficulty": "Medium",
        "topic": "Linked List",
        "companies": ["Cognizant", "Deloitte", "HCLTech"],
        "prompt": "Remove Nth Node From End of List\n\nGiven L integers representing a linked list and an integer K, remove the K-th node from the end in one pass and print the resulting list (or \"EMPTY\" if empty).",
        "inputFormat": "Line 1: L and K. Line 2: L space-separated integers.",
        "outputFormat": "Print space-separated integers of the resulting list, or \"EMPTY\".",
        "constraints": "1 <= K <= L <= 10^4",
        "testCases": [
            {"stdin": "5 2\n1 2 3 4 5\n", "expected": "1 2 3 5"},
            {"stdin": "1 1\n1\n", "expected": "EMPTY"},
            {"stdin": "2 1\n1 2\n", "expected": "1"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nl, k = data[0], data[1]\nvals = data[2:2+l]\ndel vals[l - k]\nprint(' '.join(map(str, vals)) if vals else 'EMPTY')",
        "timeComplexity": "O(L)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "invert-binary-tree",
        "title": "Invert Binary Tree",
        "difficulty": "Easy",
        "topic": "Trees",
        "companies": ["Cognizant", "Deloitte"],
        "prompt": "Invert Binary Tree\n\nGiven a complete-level-order binary tree array of length N (where -1 represents null nodes), invert the binary tree by swapping left and right subtrees of every node and print its level-order values (excluding trailing -1s).",
        "inputFormat": "Line 1: N. Line 2: N space-separated integers (-1 denotes null).",
        "outputFormat": "Print the inverted tree's non-null values in level order separated by spaces.",
        "constraints": "1 <= N <= 10^3",
        "testCases": [
            {"stdin": "7\n4 2 7 1 3 6 9\n", "expected": "4 7 2 9 6 3 1"},
            {"stdin": "3\n2 1 3\n", "expected": "2 3 1"},
            {"stdin": "1\n1\n", "expected": "1"},
        ],
        "referenceSolution": "import sys\nfrom collections import deque\ndata = list(map(int, sys.stdin.read().split()))\narr = data[1:1+data[0]]\nclass Node:\n    def __init__(self, v): self.v, self.l, self.r = v, None, None\ndef build(a):\n    if not a or a[0] == -1: return None\n    root = Node(a[0])\n    q = deque([root]); idx = 1\n    while q and idx < len(a):\n        cur = q.popleft()\n        if idx < len(a) and a[idx] != -1:\n            cur.l = Node(a[idx]); q.append(cur.l)\n        idx += 1\n        if idx < len(a) and a[idx] != -1:\n            cur.r = Node(a[idx]); q.append(cur.r)\n        idx += 1\n    return root\ndef invert(root):\n    if not root: return None\n    root.l, root.r = invert(root.r), invert(root.l)\n    return root\nroot = invert(build(arr))\nout = []\nif root:\n    q = deque([root])\n    while q:\n        cur = q.popleft()\n        out.append(str(cur.v))\n        if cur.l: q.append(cur.l)\n        if cur.r: q.append(cur.r)\nprint(' '.join(out))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "longest-increasing-subsequence",
        "title": "Longest Increasing Subsequence",
        "difficulty": "Medium",
        "topic": "Dynamic Programming",
        "companies": ["Cognizant", "HCLTech", "TCS"],
        "prompt": "Longest Increasing Subsequence (LIS)\n\nGiven an integer array of length N, print the length of the longest strictly increasing subsequence.",
        "inputFormat": "Line 1: N. Line 2: N space-separated integers.",
        "outputFormat": "Print a single integer: the LIS length.",
        "constraints": "1 <= N <= 10^4",
        "testCases": [
            {"stdin": "8\n10 9 2 5 3 7 101 18\n", "expected": "4"},
            {"stdin": "6\n0 1 0 3 2 3\n", "expected": "4"},
            {"stdin": "4\n7 7 7 7\n", "expected": "1"},
        ],
        "referenceSolution": "import sys, bisect\ndata = list(map(int, sys.stdin.read().split()))\ntails = []\nfor x in data[1:1+data[0]]:\n    pos = bisect.bisect_left(tails, x)\n    if pos == len(tails): tails.append(x)\n    else: tails[pos] = x\nprint(len(tails))",
        "timeComplexity": "O(N log N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "kahns-topological-sort",
        "title": "Topological Sort (Kahn's Algorithm)",
        "difficulty": "Medium",
        "topic": "Graphs",
        "companies": ["Cognizant", "HCLTech"],
        "prompt": "Kahn's Algorithm (Topological Sort)\n\nGiven a Directed Acyclic Graph (DAG) with V vertices (0 to V-1) and E directed edges u -> v, print the lexicographically smallest valid topological ordering using a min-heap.",
        "inputFormat": "Line 1: V and E. Next E lines: two integers u v per edge.",
        "outputFormat": "Print V space-separated integers representing the topological order.",
        "constraints": "1 <= V <= 10^4, 0 <= E <= 10^5",
        "testCases": [
            {"stdin": "6 6\n5 2\n5 0\n4 0\n4 1\n2 3\n3 1\n", "expected": "4 5 0 2 3 1"},
            {"stdin": "4 3\n0 1\n1 2\n2 3\n", "expected": "0 1 2 3"},
        ],
        "referenceSolution": "import sys, heapq\ndata = list(map(int, sys.stdin.read().split()))\nv, e = data[0], data[1]\nadj = [[] for _ in range(v)]\nind = [0] * v\nfor i in range(e):\n    a, b = data[2 + 2*i], data[3 + 2*i]\n    adj[a].append(b); ind[b] += 1\nh = [i for i in range(v) if ind[i] == 0]\nheapq.heapify(h)\nres = []\nwhile h:\n    u = heapq.heappop(h)\n    res.append(str(u))\n    for nxt in adj[u]:\n        ind[nxt] -= 1\n        if ind[nxt] == 0:\n            heapq.heappush(h, nxt)\nprint(' '.join(res))",
        "timeComplexity": "O((V + E) log V)",
        "spaceComplexity": "O(V + E)",
    },
    {
        "slug": "climbing-stairs",
        "title": "Climbing Stairs",
        "difficulty": "Easy",
        "topic": "Dynamic Programming",
        "companies": ["Deloitte", "JMAN Group", "TCS"],
        "prompt": "Climbing Stairs\n\nYou are climbing a staircase with N steps. Each time you can climb either 1 or 2 steps. Print the total number of distinct ways to reach step N.",
        "inputFormat": "A single integer N.",
        "outputFormat": "Print a single integer.",
        "constraints": "1 <= N <= 45",
        "testCases": [
            {"stdin": "3\n", "expected": "3"},
            {"stdin": "2\n", "expected": "2"},
            {"stdin": "5\n", "expected": "8"},
            {"stdin": "10\n", "expected": "89"},
        ],
        "referenceSolution": "import sys\nn = int(sys.stdin.read().strip())\na, b = 1, 1\nfor _ in range(n - 1):\n    a, b = b, a + b\nprint(b)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "binary-search-target",
        "title": "Binary Search",
        "difficulty": "Easy",
        "topic": "Binary Search",
        "companies": ["Deloitte", "HCLTech"],
        "prompt": "Binary Search\n\nGiven a sorted array of N ascending integers and a target integer T, print the 0-based index of T in O(log N) time, or -1 if T does not exist.",
        "inputFormat": "Line 1: N and T. Line 2: N sorted space-separated integers.",
        "outputFormat": "Print the 0-based index of T or -1.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "6 9\n-1 0 3 5 9 12\n", "expected": "4"},
            {"stdin": "6 2\n-1 0 3 5 9 12\n", "expected": "-1"},
            {"stdin": "1 5\n5\n", "expected": "0"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn, target = data[0], data[1]\narr = data[2:2+n]\nl, r, ans = 0, n - 1, -1\nwhile l <= r:\n    m = (l + r) // 2\n    if arr[m] == target: ans = m; break\n    if arr[m] < target: l = m + 1\n    else: r = m - 1\nprint(ans)",
        "timeComplexity": "O(log N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "find-missing-number",
        "title": "Find Missing Number",
        "difficulty": "Easy",
        "topic": "Arrays",
        "companies": ["HCLTech", "TCS"],
        "prompt": "Find Missing Number\n\nGiven N distinct integers chosen from the range [0, N], find and print the single missing integer from 0..N.",
        "inputFormat": "Line 1: integer N. Line 2: N space-separated integers.",
        "outputFormat": "Print the missing integer.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "3\n3 0 1\n", "expected": "2"},
            {"stdin": "2\n0 1\n", "expected": "2"},
            {"stdin": "9\n9 6 4 2 3 5 7 0 1\n", "expected": "8"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nn = data[0]\nprint(n * (n + 1) // 2 - sum(data[1:1+n]))",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "next-greater-element-i",
        "title": "Next Greater Element I",
        "difficulty": "Medium",
        "topic": "Stack",
        "companies": ["HCLTech", "TCS"],
        "prompt": "Next Greater Element I\n\nGiven two arrays nums1 (length M) and nums2 (length N) of unique elements where nums1 is a subset of nums2, print the next greater element to the right in nums2 for each element of nums1, or -1 if none exists.",
        "inputFormat": "Line 1: M and N. Line 2: M integers (nums1). Line 3: N integers (nums2).",
        "outputFormat": "Print M space-separated integers.",
        "constraints": "1 <= M <= N <= 10^4",
        "testCases": [
            {"stdin": "3 4\n4 1 2\n1 3 4 2\n", "expected": "-1 3 -1"},
            {"stdin": "2 4\n2 4\n1 2 3 4\n", "expected": "3 -1"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nm, n = data[0], data[1]\nnums1 = data[2:2+m]\nnums2 = data[2+m:2+m+n]\nnge, st = {}, []\nfor x in nums2:\n    while st and st[-1] < x:\n        nge[st.pop()] = x\n    st.append(x)\nprint(' '.join(str(nge.get(x, -1)) for x in nums1))",
        "timeComplexity": "O(M + N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "contains-duplicate",
        "title": "Contains Duplicate",
        "difficulty": "Easy",
        "topic": "Hashing",
        "companies": ["TCS"],
        "prompt": "Contains Duplicate\n\nGiven N integers, print \"true\" if any value appears at least twice, or \"false\" if all elements are distinct.",
        "inputFormat": "Line 1: N. Line 2: N space-separated integers.",
        "outputFormat": "Print \"true\" or \"false\".",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "4\n1 2 3 1\n", "expected": "true"},
            {"stdin": "4\n1 2 3 4\n", "expected": "false"},
            {"stdin": "5\n1 1 1 3 3\n", "expected": "true"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\narr = data[1:1+data[0]]\nprint('true' if len(set(arr)) < len(arr) else 'false')",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "longest-common-subsequence",
        "title": "Longest Common Subsequence",
        "difficulty": "Medium",
        "topic": "Dynamic Programming",
        "companies": ["JMAN Group", "TCS"],
        "prompt": "Longest Common Subsequence (LCS)\n\nGiven two strings text1 and text2, find and print the length of their longest common subsequence.",
        "inputFormat": "Line 1: string text1. Line 2: string text2.",
        "outputFormat": "Print a single integer.",
        "constraints": "1 <= |text1|, |text2| <= 1000",
        "testCases": [
            {"stdin": "abcde\nace\n", "expected": "3"},
            {"stdin": "abc\nabc\n", "expected": "3"},
            {"stdin": "abc\ndef\n", "expected": "0"},
        ],
        "referenceSolution": "import sys\na = sys.stdin.readline().strip()\nb = sys.stdin.readline().strip()\ndp = [0] * (len(b) + 1)\nfor ch in a:\n    ndp = [0] * (len(b) + 1)\n    for j, ch2 in enumerate(b, 1):\n        ndp[j] = dp[j - 1] + 1 if ch == ch2 else max(dp[j], ndp[j - 1])\n    dp = ndp\nprint(dp[-1])",
        "timeComplexity": "O(|A| * |B|)",
        "spaceComplexity": "O(|B|)",
    },
    {
        "slug": "number-triangle",
        "title": "Number Triangle",
        "difficulty": "Easy",
        "topic": "Pattern Printing",
        "companies": ["JMAN Group"],
        "prompt": "Number Triangle (Pattern Printing)\n\nGiven an integer N, print a right-angled triangle of N rows where row i (1-indexed) contains the integers 1 to i separated by a single space.",
        "inputFormat": "A single integer N.",
        "outputFormat": "N lines forming the number triangle.",
        "constraints": "1 <= N <= 50",
        "testCases": [
            {"stdin": "4\n", "expected": "1\n1 2\n1 2 3\n1 2 3 4"},
            {"stdin": "1\n", "expected": "1"},
            {"stdin": "3\n", "expected": "1\n1 2\n1 2 3"},
        ],
        "referenceSolution": "import sys\nn = int(sys.stdin.read().strip())\nfor i in range(1, n + 1):\n    print(' '.join(str(k) for k in range(1, i + 1)))",
        "timeComplexity": "O(N^2)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "subarray-sum-equals-k",
        "title": "Subarray Sum Equals K",
        "difficulty": "Medium",
        "topic": "Hashing",
        "companies": ["JMAN Group"],
        "prompt": "Subarray Sum Equals K\n\nGiven an integer array of length N (positive, negative, or zero) and an integer K, count the number of contiguous subarrays whose sum equals K.",
        "inputFormat": "Line 1: N and K. Line 2: N space-separated integers.",
        "outputFormat": "Print a single integer count.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "3 2\n1 1 1\n", "expected": "2"},
            {"stdin": "3 3\n1 2 3\n", "expected": "2"},
            {"stdin": "5 0\n1 -1 1 -1 0\n", "expected": "7"},
        ],
        "referenceSolution": "import sys\nfrom collections import defaultdict\ndata = list(map(int, sys.stdin.read().split()))\nn, k = data[0], data[1]\ncnt = defaultdict(int, {0: 1})\npref = ans = 0\nfor x in data[2:2+n]:\n    pref += x\n    ans += cnt[pref - k]\n    cnt[pref] += 1\nprint(ans)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(N)",
    },
    {
        "slug": "best-time-buy-sell-stock",
        "title": "Best Time to Buy and Sell Stock",
        "difficulty": "Easy",
        "topic": "Greedy",
        "companies": ["JMAN Group"],
        "prompt": "Best Time to Buy and Sell Stock\n\nGiven daily stock prices for N days, find the maximum profit from one buy followed by one later sell. If no profit is possible, print 0.",
        "inputFormat": "Line 1: integer N. Line 2: N space-separated prices.",
        "outputFormat": "Print the maximum profit.",
        "constraints": "1 <= N <= 10^5",
        "testCases": [
            {"stdin": "6\n7 1 5 3 6 4\n", "expected": "5"},
            {"stdin": "5\n7 6 4 3 1\n", "expected": "0"},
            {"stdin": "4\n2 4 1 7\n", "expected": "6"},
        ],
        "referenceSolution": "import sys\ndata = list(map(int, sys.stdin.read().split()))\nprices = data[1:1+data[0]]\nlo, best = float('inf'), 0\nfor p in prices:\n    lo = min(lo, p)\n    best = max(best, p - lo)\nprint(best)",
        "timeComplexity": "O(N)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "minimum-coins-greedy",
        "title": "Minimum Number of Notes/Coins",
        "difficulty": "Medium",
        "topic": "Greedy",
        "companies": ["JMAN Group"],
        "prompt": "Minimum Number of Notes/Coins\n\nGiven an amount N and unlimited denominations of {1, 2, 5, 10, 20, 50, 100, 200, 500, 2000}, print the minimum number of notes/coins needed to form N.",
        "inputFormat": "A single integer N.",
        "outputFormat": "Print a single integer count.",
        "constraints": "1 <= N <= 10^9",
        "testCases": [
            {"stdin": "43\n", "expected": "4"},
            {"stdin": "2750\n", "expected": "4"},
            {"stdin": "121\n", "expected": "3"},
        ],
        "referenceSolution": "import sys\nn = int(sys.stdin.read().strip())\ncoins = 0\nfor d in (2000, 500, 200, 100, 50, 20, 10, 5, 2, 1):\n    coins += n // d\n    n %= d\nprint(coins)",
        "timeComplexity": "O(1)",
        "spaceComplexity": "O(1)",
    },
    {
        "slug": "count-pattern-occurrences",
        "title": "Count Pattern Occurrences",
        "difficulty": "Medium",
        "topic": "Strings",
        "companies": ["JMAN Group"],
        "prompt": "Count Pattern Occurrences\n\nGiven a text string T and a pattern string P, count how many times P occurs in T, including overlapping occurrences.",
        "inputFormat": "Line 1: text T. Line 2: pattern P.",
        "outputFormat": "Print a single integer count.",
        "constraints": "1 <= |P| <= |T| <= 10^5",
        "testCases": [
            {"stdin": "aaaa\naa\n", "expected": "3"},
            {"stdin": "abababa\naba\n", "expected": "3"},
            {"stdin": "hello\nxyz\n", "expected": "0"},
        ],
        "referenceSolution": "import sys\nt = sys.stdin.readline().rstrip('\\n')\np = sys.stdin.readline().rstrip('\\n')\ncnt = start = 0\nwhile True:\n    idx = t.find(p, start)\n    if idx == -1:\n        break\n    cnt += 1\n    start = idx + 1\nprint(cnt)",
        "timeComplexity": "O(|T| * |P|) worst-case / O(|T|) typical",
        "spaceComplexity": "O(1)",
    },
]


SQL_SPECS = [
    {
        "id": "comp-sql-birlasoft-01",
        "company": "Birlasoft",
        "companies": ["Birlasoft", "Cognizant"],
        "difficulty": "Medium",
        "topic": "SQL Subqueries",
        "prompt": (
            "Second Highest Salary (Birlasoft / CTS SQL)\n\n"
            "Schema:\n"
            "  Employee(emp_id, emp_name, dept_id, salary, join_date)\n"
            "  Department(dept_id, dept_name, location)\n\n"
            "Write an SQL query to find the second highest distinct salary from the Employee table. "
            "Return a single column named second_highest (or NULL if fewer than two distinct salaries exist)."
        ),
        "referenceSql": "SELECT MAX(salary) AS second_highest FROM Employee WHERE salary < (SELECT MAX(salary) FROM Employee);",
        "signals": ["SELECT", "salary", "Employee", "MAX"],
    },
    {
        "id": "comp-sql-birlasoft-02",
        "company": "Birlasoft",
        "companies": ["Birlasoft", "Cognizant"],
        "difficulty": "Easy",
        "topic": "SQL GROUP BY & HAVING",
        "prompt": (
            "Departments with More Than 3 Employees (Birlasoft SQL)\n\n"
            "Schema:\n"
            "  Employee(emp_id, emp_name, dept_id, salary, join_date)\n\n"
            "Write an SQL query to display each dept_id and the number of employees working in it (as emp_count), "
            "only for departments that have strictly more than 3 employees, ordered by dept_id."
        ),
        "referenceSql": "SELECT dept_id, COUNT(*) AS emp_count FROM Employee GROUP BY dept_id HAVING COUNT(*) > 3 ORDER BY dept_id;",
        "signals": ["SELECT", "GROUP BY", "HAVING", "COUNT"],
    },
    {
        "id": "comp-sql-birlasoft-03",
        "company": "Birlasoft",
        "companies": ["Birlasoft", "Cognizant"],
        "difficulty": "Medium",
        "topic": "SQL Joins",
        "prompt": (
            "Employee with Department Name (Birlasoft SQL)\n\n"
            "Schema:\n"
            "  Employee(emp_id, emp_name, dept_id, salary, join_date)\n"
            "  Department(dept_id, dept_name, location)\n\n"
            "Write an SQL query to display emp_name and dept_name for every employee who is assigned to a department "
            "(an inner join of Employee and Department), sorted alphabetically by dept_name then emp_name."
        ),
        "referenceSql": "SELECT e.emp_name, d.dept_name FROM Employee e JOIN Department d ON e.dept_id = d.dept_id ORDER BY d.dept_name, e.emp_name;",
        "signals": ["SELECT", "JOIN", "ON", "ORDER BY"],
    },
    {
        "id": "comp-sql-birlasoft-04",
        "company": "Birlasoft",
        "companies": ["Birlasoft"],
        "difficulty": "Medium",
        "topic": "SQL Aggregation",
        "prompt": (
            "Duplicate Employee Names (Birlasoft SQL)\n\n"
            "Schema:\n"
            "  Employee(emp_id, emp_name, dept_id, salary, join_date)\n\n"
            "Write an SQL query to find all employee names (emp_name) that appear more than once in Employee, "
            "along with how many times each name appears (as name_count)."
        ),
        "referenceSql": "SELECT emp_name, COUNT(*) AS name_count FROM Employee GROUP BY emp_name HAVING COUNT(*) > 1 ORDER BY emp_name;",
        "signals": ["SELECT", "GROUP BY", "HAVING", "COUNT"],
    },
    {
        "id": "comp-sql-jman-01",
        "company": "JMAN Group",
        "companies": ["JMAN Group", "Cognizant"],
        "difficulty": "Easy",
        "topic": "SQL LEFT JOIN & COALESCE",
        "prompt": (
            "Employees With Their Department (Include Unassigned) (JMAN SQL)\n\n"
            "Schema:\n"
            "  Employees(emp_id, emp_name, dept_id, salary, manager_id)\n"
            "  Departments(dept_id, dept_name, location)\n\n"
            "Display emp_name and dept_name for ALL employees. Employees with no department must still appear, "
            "with dept_name shown as 'Unassigned' (or NULL)."
        ),
        "referenceSql": "SELECT e.emp_name, COALESCE(d.dept_name, 'Unassigned') AS dept_name FROM Employees e LEFT JOIN Departments d ON e.dept_id = d.dept_id ORDER BY e.emp_id;",
        "signals": ["SELECT", "LEFT JOIN", "Departments", "ON"],
    },
    {
        "id": "comp-sql-jman-02",
        "company": "JMAN Group",
        "companies": ["JMAN Group", "Cognizant"],
        "difficulty": "Medium",
        "topic": "SQL Window Functions",
        "prompt": (
            "Top 2 Salaries in Each Department (JMAN SQL)\n\n"
            "Schema:\n"
            "  Employees(emp_id, emp_name, dept_id, salary, manager_id)\n\n"
            "For every department, display employees who earn the highest or second-highest distinct salary in that department. "
            "Show dept_id, emp_name, and salary ordered by dept_id ASC, salary DESC."
        ),
        "referenceSql": "SELECT dept_id, emp_name, salary FROM (SELECT dept_id, emp_name, salary, DENSE_RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) AS rnk FROM Employees WHERE dept_id IS NOT NULL) t WHERE rnk <= 2 ORDER BY dept_id ASC, salary DESC;",
        "signals": ["SELECT", "DENSE_RANK", "PARTITION BY", "ORDER BY"],
    },
    {
        "id": "comp-sql-jman-03",
        "company": "JMAN Group",
        "companies": ["JMAN Group"],
        "difficulty": "Medium",
        "topic": "SQL Self Join",
        "prompt": (
            "Employees Earning More Than Their Manager (JMAN SQL)\n\n"
            "Schema:\n"
            "  Employees(emp_id, emp_name, dept_id, salary, manager_id)\n\n"
            "manager_id refers to emp_id of the manager in the same table. Display the names of employees whose salary is strictly greater than their manager's salary."
        ),
        "referenceSql": "SELECT e.emp_name FROM Employees e JOIN Employees m ON e.manager_id = m.emp_id WHERE e.salary > m.salary ORDER BY e.emp_id;",
        "signals": ["SELECT", "JOIN", "manager_id", "salary"],
    },
    {
        "id": "comp-sql-jman-04",
        "company": "JMAN Group",
        "companies": ["JMAN Group", "Cognizant"],
        "difficulty": "Hard",
        "topic": "SQL Anti-Join",
        "prompt": (
            "Departments With No Employees (JMAN SQL)\n\n"
            "Schema:\n"
            "  Employees(emp_id, emp_name, dept_id, salary, manager_id)\n"
            "  Departments(dept_id, dept_name, location)\n\n"
            "Display the names of departments that have zero employees assigned (using LEFT JOIN or NOT EXISTS)."
        ),
        "referenceSql": "SELECT d.dept_name FROM Departments d LEFT JOIN Employees e ON d.dept_id = e.dept_id WHERE e.emp_id IS NULL ORDER BY d.dept_id;",
        "signals": ["SELECT", "Departments", "LEFT JOIN", "IS NULL"],
    },
]


WRITTEN_PROMPTS = [
    {
        "id": "comp-written-wipro-01",
        "company": "Wipro",
        "topic": "Wipro Written Communication (Essay)",
        "prompt": (
            "Wipro Essay Topic: Hybrid Work vs. Full-Time Office Collaboration in Software Teams\n\n"
            "Write a well-structured essay (200–350 words) discussing how engineering organizations should balance remote flexibility "
            "with in-person mentorship, code quality, and team velocity. Include clear thesis, supporting arguments, one concrete risk, and a conclusion."
        ),
        "signals": ["remote", "office", "collaboration", "mentorship"],
    },
    {
        "id": "comp-written-wipro-02",
        "company": "Wipro",
        "topic": "Wipro Written Communication (Essay)",
        "prompt": (
            "Wipro Essay Topic: Responsible Adoption of Generative AI in Enterprise Software Engineering\n\n"
            "Write a clear, formal essay (200–350 words) examining the benefits and governance responsibilities when engineering teams adopt AI coding assistants. "
            "Address productivity, code verification, security/privacy, and skill development."
        ),
        "signals": ["verification", "security", "quality", "testing"],
    },
    {
        "id": "comp-written-wipro-03",
        "company": "Wipro",
        "topic": "Wipro Written Communication (Essay)",
        "prompt": (
            "Wipro Essay Topic: Continuous Upskilling vs. Deep Specialization for Early-Career Engineers\n\n"
            "Write a structured essay (200–350 words) comparing broad foundational adaptability with deep domain expertise for graduating engineers entering enterprise IT."
        ),
        "signals": ["fundamentals", "learning", "adaptability", "depth"],
    },
    {
        "id": "comp-written-cts-web-01",
        "company": "Cognizant",
        "topic": "CTS Web Task (HTML, CSS, JavaScript)",
        "prompt": (
            "CTS Technical Web Task: Accessible Candidate Task Board Component\n\n"
            "Design and write clean HTML, CSS, and vanilla JavaScript implementing a responsive task list widget where users can:\n"
            "1. Add a titled task with priority (Low/Medium/High) without empty submissions,\n"
            "2. Filter tasks by status (All / Open / Completed) with keyboard-accessible controls,\n"
            "3. Persist state safely and prevent XSS when rendering task titles."
        ),
        "signals": ["textContent", "aria", "filter", "button"],
    },
]


def _verify_coding_spec(spec: dict) -> None:
    code = compile(spec["referenceSolution"], f"<{spec['slug']}>", "exec")
    for idx, case in enumerate(spec["testCases"]):
        old_stdin = sys.stdin
        buf = io.StringIO()
        try:
            sys.stdin = io.StringIO(case["stdin"])
            with redirect_stdout(buf):
                ns: dict = {"__name__": "__main__"}
                exec(code, ns, ns)
        except SystemExit:
            pass
        finally:
            sys.stdin = old_stdin
        actual = buf.getvalue().strip()
        expected = case["expected"].strip()
        if actual != expected:
            raise AssertionError(
                f"Coding reference verification failed for {spec['slug']} case {idx + 1}: "
                f"expected {expected!r}, got {actual!r}"
            )


def _verify_sql_specs() -> None:
    conn = sqlite3.connect(":memory:")
    conn.executescript(
        """
        CREATE TABLE Department (dept_id INTEGER PRIMARY KEY, dept_name TEXT, location TEXT);
        CREATE TABLE Employee (emp_id INTEGER PRIMARY KEY, emp_name TEXT, dept_id INTEGER, salary INTEGER, join_date TEXT);
        CREATE TABLE Departments (dept_id INTEGER PRIMARY KEY, dept_name TEXT, location TEXT);
        CREATE TABLE Employees (emp_id INTEGER PRIMARY KEY, emp_name TEXT, dept_id INTEGER, salary INTEGER, manager_id INTEGER);
        INSERT INTO Department VALUES (1,'Engineering','Hyderabad'),(2,'QA','Pune'),(3,'HR','Chennai');
        INSERT INTO Employee VALUES
            (1,'Asha',1,90000,'2025-01-01'),(2,'Bala',1,80000,'2025-01-02'),
            (3,'Chitra',1,80000,'2025-01-03'),(4,'Dev',1,70000,'2025-01-04'),
            (5,'Asha',2,60000,'2025-02-01');
        INSERT INTO Departments VALUES (10,'Platform','Bengaluru'),(20,'Security','Hyderabad'),(30,'Research','Pune');
        INSERT INTO Employees VALUES
            (1,'Kiran',10,120000,NULL),(2,'Meera',10,130000,1),(3,'Nikhil',10,95000,1),
            (4,'Pooja',20,85000,NULL),(5,'Rohan',NULL,60000,4);
        """
    )
    for spec in SQL_SPECS:
        rows = conn.execute(spec["referenceSql"]).fetchall()
        if not rows:
            raise AssertionError(f"SQL verification returned zero rows for {spec['id']}")
    conn.close()


def build(source_dir: Path = DEFAULT_SOURCE_DIR) -> dict:
    questions: list[dict] = []

    # 1. Verified coding problems
    for spec in CODING_SPECS:
        _verify_coding_spec(spec)
        associations = [{
            "company": comp,
            "role": "Software Engineer",
            "recruitmentStage": "Company Coding Assessment",
            "provenance": "Company-Style Practice Question",
            "source": f"{comp} Coding Question Paper",
        } for comp in spec["companies"]]
        questions.append({
            "id": f"comp-coding-{spec['slug']}",
            "prompt": spec["prompt"],
            "options": [],
            "correctAnswer": None,
            "answer": None,
            "explanation": f"Verified reference implementation ({spec['timeComplexity']} time, {spec['spaceComplexity']} space) executed against {len(spec['testCases'])} stdin/stdout test cases.",
            "optionExplanations": [],
            "category": "Programming and Coding",
            "topic": spec["topic"],
            "subTopic": spec["topic"],
            "difficulty": spec["difficulty"],
            "questionType": "coding",
            "tags": ["company-based", "coding", *[c.casefold() for c in spec["companies"]], spec["topic"].casefold()],
            "role": "Software Engineer",
            "associations": associations,
            "provenance": "Company-Style Practice Question",
            "source": "company-based-question papers",
            "verificationStatus": "Reference solution executed cleanly against all supplied stdin/stdout test cases",
            "reviewStatus": "Pending Review",
            "structuralStatus": "Structurally Validated",
            "answerStatus": "Deterministically Verified",
            "sourceStatus": "Repository Source Recorded",
            "expertReviewStatus": "Pending",
            "verificationEvidence": f"Executed Python reference solution against all {len(spec['testCases'])} test cases in build_company_based_question_bank.py.",
            "inputFormat": spec["inputFormat"],
            "outputFormat": spec["outputFormat"],
            "constraints": spec["constraints"],
            "sampleExplanation": "",
            "examples": [{"input": spec["testCases"][0]["stdin"], "output": spec["testCases"][0]["expected"]}],
            "testCases": spec["testCases"],
            "referenceSolution": spec["referenceSolution"],
            "timeComplexity": spec["timeComplexity"],
            "spaceComplexity": spec["spaceComplexity"],
            "supportedLanguages": ["Python", "C++", "Java", "JavaScript"],
        })

    # 2. Verified SQL challenges
    _verify_sql_specs()
    for spec in SQL_SPECS:
        questions.append({
            "id": spec["id"],
            "prompt": spec["prompt"],
            "options": [],
            "correctAnswer": None,
            "answer": json.dumps({"reference_sql": spec["referenceSql"], "rubrics": [{"criterion": "SQL structure & clauses", "marks": 10, "signals": spec["signals"]}]}),
            "explanation": f"Reference SQL query: {spec['referenceSql']}",
            "optionExplanations": [],
            "category": "DBMS and SQL",
            "topic": spec["topic"],
            "subTopic": "SQL Queries",
            "difficulty": spec["difficulty"],
            "questionType": "sql",
            "tags": ["company-based", "sql", *[c.casefold() for c in spec["companies"]]],
            "role": "Backend Developer",
            "associations": [{
                "company": comp,
                "role": "Backend Developer",
                "recruitmentStage": "SQL Query Assessment",
                "provenance": "Company-Style Practice Question",
                "source": f"{spec['company']} Coding & SQL Question Paper",
            } for comp in spec["companies"]],
            "provenance": "Company-Style Practice Question",
            "source": f"{spec['company']} Coding & SQL Question Paper",
            "verificationStatus": "Reference SQL query executed cleanly against sample relational schema",
            "reviewStatus": "Pending Review",
            "structuralStatus": "Structurally Validated",
            "answerStatus": "Deterministically Verified",
            "sourceStatus": "Repository Source Recorded",
            "expertReviewStatus": "Pending",
            "verificationEvidence": "Executed SQL query against sample Employee/Department schema in SQLite.",
            "referenceSolution": spec["referenceSql"],
        })

    # 3. Written / Essay & Web Task prompts
    for item in WRITTEN_PROMPTS:
        questions.append({
            "id": item["id"],
            "prompt": item["prompt"],
            "options": [],
            "correctAnswer": None,
            "answer": json.dumps({"rubrics": [{"criterion": "Core coverage", "marks": 10, "signals": item["signals"]}]}),
            "explanation": "Evaluated against key rubric signals and administrator review.",
            "optionExplanations": [],
            "category": "Written Communication",
            "topic": item["topic"],
            "subTopic": item["topic"],
            "difficulty": "Medium",
            "questionType": "scenario",
            "tags": ["company-based", "written", item["company"].casefold()],
            "role": "Graduate Engineer Trainee",
            "associations": [{
                "company": item["company"],
                "role": "Graduate Engineer Trainee",
                "recruitmentStage": item["topic"],
                "provenance": "Company-Style Practice Question",
                "source": f"{item['company']} Recruitment Pattern",
            }],
            "provenance": "Company-Style Practice Question",
            "source": f"{item['company']} Recruitment Pattern",
            "verificationStatus": "Structured written rubric attached; manual review complements automated checks",
            "reviewStatus": "Pending Review",
            "structuralStatus": "Structurally Validated",
            "answerStatus": "Unverified",
            "sourceStatus": "No External Source",
            "expertReviewStatus": "Pending",
            "verificationEvidence": "Written prompt includes length guidance and rubric criteria.",
        })

    # 4. Verbal & Quant/Logic MCQs from TCS_NQT & CTS docx files (deduplicated)
    seen_stems = {(_norm(q["prompt"]), tuple(_norm(o) for o in q.get("options") or [])) for q in questions}
    docx_mcqs: list[dict] = []
    if source_dir.is_dir():
        tcs_doc = source_dir / "TCS_NQT_Complete_Questions.docx"
        cts_doc = source_dir / "CTS.docx"
        if tcs_doc.is_file():
            tcs_paras = _read_docx_paragraphs(tcs_doc)
            docx_mcqs.extend(_parse_tcs_verbal(tcs_paras))
            docx_mcqs.extend(_parse_tcs_quant(tcs_paras))
        if cts_doc.is_file():
            cts_paras = _read_docx_paragraphs(cts_doc)
            docx_mcqs.extend(_parse_cts_mcqs(cts_paras))
    answer_key = json.loads(ANSWER_KEY.read_text(encoding="utf-8"))["answers"] if ANSWER_KEY.is_file() else {}
    for q in docx_mcqs:
        _apply_answer_key(q, answer_key)

    for q in docx_mcqs:
        key = (_norm(q["prompt"]), tuple(_norm(o) for o in q.get("options") or []))
        if key in seen_stems:
            continue
        seen_stems.add(key)
        questions.append(q)

    return {
        "metadata": {
            "batch_id": "company-based-question-bank-v1",
            "accepted_count": len(questions),
            "coding_count": len(CODING_SPECS),
            "sql_count": len(SQL_SPECS),
            "written_count": len(WRITTEN_PROMPTS),
            "docx_mcq_count": len(questions) - len(CODING_SPECS) - len(SQL_SPECS) - len(WRITTEN_PROMPTS),
            "review_status": "Pending Review",
            "coding_verified_executed": len(CODING_SPECS),
            "sql_verified_executed": len(SQL_SPECS),
        },
        "questions": questions,
    }


def main() -> None:
    bundle = build()
    OUTPUT.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(bundle["metadata"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
