"""Errors shared by the AI tutor and its callers; importing this loads nothing else."""


class TutorUnavailable(RuntimeError):
    """The tutor provider or service could not produce an answer."""
