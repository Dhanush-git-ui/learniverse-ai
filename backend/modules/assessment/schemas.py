"""Request bodies accepted by the assessment endpoints."""
import logging
import os
import uuid
from pydantic import BaseModel, Field
from typing import Dict, List, Literal, Optional, Any
from modules.assessment import coding_grader


logger = logging.getLogger("learniverse.assessment")



# Pydantic Schemas
class ProctoredAttemptRequest(BaseModel):
    proctor_token: Optional[uuid.UUID] = None


class StartAttemptRequest(ProctoredAttemptRequest):
    attempt_id: Optional[uuid.UUID] = None
    user_id: Optional[str] = Field(None, max_length=100)
    roll_number: Optional[str] = Field(None, max_length=50)
    student_name: Optional[str] = Field(default="Student", max_length=100)
    branch: Optional[str] = Field(default="CSE", max_length=50)
    year: Optional[str] = Field(default="4th Year", max_length=20)
    trainer_test_id: Optional[str] = Field(default=None, max_length=100)
    browser_info: Dict = Field(default_factory=dict)

class ResumeAttemptRequest(ProctoredAttemptRequest):
    attempt_id: Optional[str] = Field(None, max_length=100)
    user_id: str = Field(..., max_length=100)

class LogViolationRequest(ProctoredAttemptRequest):
    attempt_id: str = Field(..., max_length=100)
    event_id: Optional[uuid.UUID] = None
    violation_type: str = Field(..., max_length=50)
    details: str = Field(..., max_length=1000)
    # Pastes only: the page saw no typing since the student last left the test.
    nothing_typed_since_leaving: bool = False

class AutoSaveRequest(ProctoredAttemptRequest):
    draft_revision: Optional[int] = Field(None, ge=0)
    attempt_id: str = Field(..., max_length=100)
    answers: Dict = Field(default_factory=dict)
    coding_submissions: Dict = Field(default_factory=dict)

class FinishSectionRequest(AutoSaveRequest):
    """Close the open timed section early and move to the next one."""
    section: str = Field(..., min_length=1, max_length=100)


class SubmitAttemptRequest(ProctoredAttemptRequest):
    draft_revision: Optional[int] = Field(None, ge=0)
    attempt_id: str = Field(..., max_length=100)
    answers: Dict = Field(default_factory=dict)
    coding_submissions: Dict = Field(default_factory=dict)

class GradeCodeRequest(ProctoredAttemptRequest):
    attempt_id: str = Field(..., max_length=100)
    question_id: str = Field(..., max_length=100)
    code: str = Field(..., min_length=1, max_length=coding_grader.MAX_CODE_LENGTH)
    language: Literal["python", "javascript", "cpp", "java"]

class CandidateFeedbackRequest(BaseModel):
    attempt_id: Optional[str] = Field(None, max_length=100)
    roll_number: Optional[str] = Field(None, max_length=50)
    student_name: Optional[str] = Field(None, max_length=100)
    rating: int = Field(5, ge=1, le=5)
    tags: List[str] = Field(default_factory=list)
    comments: Optional[str] = Field(None, max_length=2000)

class DirectFixlySubmissionRequest(BaseModel):
    student_name: str
    roll_number: str
    role: Optional[str] = "Mobile App Developer Intern"
    branch: Optional[str] = "CSE"
    total_marks: float
    max_marks: Optional[float] = 20.0
    percentage: float
    total_questions: Optional[int] = 20
    attempted: Optional[int] = 0
    correct_count: Optional[int] = 0
    wrong_count: Optional[int] = 0
    unanswered_count: Optional[int] = 0
    question_answers: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    violations_count: Optional[int] = 0
    violations_log: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    session_id: Optional[str] = None
    status: Optional[str] = "completed"

SubmitTestRequest = SubmitAttemptRequest

class CreateTestRequest(BaseModel):
    company_name: str
    company_logo: Optional[str] = ""
    test_name: str
    role_track: str = "Full Stack Developer"
    start_time: str
    end_time: str
    duration_minutes: int = 60
    total_marks: float = 70.0
    pass_percentage: float = 50.0
    roster: List[Dict[str, Any]] = []
    questions: List[Dict[str, Any]] = []

class RetakeGrantRequest(BaseModel):
    roll_number: str = Field(..., min_length=1, max_length=50)
    reason: str = Field(..., min_length=5, max_length=500)


class ResetCandidateRequest(BaseModel):
    roll_number: str = Field(..., min_length=1, max_length=100)
    session_id: str = Field(..., min_length=1, max_length=100)

class HeartbeatRequest(ProctoredAttemptRequest):
    test_id: Optional[str] = "default"
    roll_number: str
    student_name: Optional[str] = "Candidate"
    session_id: Optional[str] = ""
    current_question: int = 1
    violations: int = 0

class BulkAssignRequest(BaseModel):
    emails_or_rolls: List[str]
    branch: Optional[str] = "CSE"
    role: Optional[str] = "Technology Intern"
