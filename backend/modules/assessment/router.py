"""The /api/assessment router; every endpoint file in this package registers on it."""
from fastapi import APIRouter, Depends

from modules.identity import verify_api_key as require_api_key

router = APIRouter(prefix="/api/assessment", dependencies=[Depends(require_api_key)])
