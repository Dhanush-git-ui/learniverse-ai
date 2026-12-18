"""Live exam monitor pushed to administrators over a WebSocket."""
import asyncio
import logging

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

logger = logging.getLogger("learniverse.backend")
MONITOR_INTERVAL_SECONDS = 10.0
router = APIRouter()

# ---------------------------------------------------------------------------
# REAL-TIME WEBSOCKET COMMAND CENTER MONITOR
# ---------------------------------------------------------------------------
def _validate_monitor_admin_token(token: str) -> dict:
    """Return verified administrator claims or reject the monitor connection."""
    from modules.identity import decode_access_token as _decode_access_token

    claims = _decode_access_token(token)
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Administrator privileges required")
    return claims


@router.websocket("/ws/test-monitor/{test_id}")
async def websocket_test_monitor(websocket: WebSocket, test_id: str):
    """
    Real-time push channel for the assessment live command center.
    Streams active student heartbeat, time-remaining, roster status, and violations every 1s.
    """
    # Browser WebSocket APIs cannot set Authorization headers. Accept a short
    # lived application JWT as an offered subprotocol, validate it before
    # accepting, and never echo/log the credential. Only admins may subscribe.
    offered_protocols = [
        value.strip()
        for value in websocket.headers.get("sec-websocket-protocol", "").split(",")
        if value.strip()
    ]
    credential_protocols = [value for value in offered_protocols if value.startswith("bearer.")]
    try:
        if "learniverse.admin" not in offered_protocols:
            raise HTTPException(status_code=401, detail="Required WebSocket protocol was not offered")
        if len(credential_protocols) != 1:
            raise HTTPException(status_code=401, detail="A single authentication credential is required")
        token = credential_protocols[0][len("bearer."):]
        _validate_monitor_admin_token(token)
    except Exception:
        await websocket.close(code=1008, reason="Valid administrator authentication required")
        return

    await websocket.accept(subprotocol="learniverse.admin")
    logger.info("[WS MONITOR] Live monitoring connected for test: %s", test_id)
    try:
        from fastapi.concurrency import run_in_threadpool
        from modules.assessment.api import get_db_cursor, get_assessment_drive_monitor

        def read_monitor():
            for db in get_db_cursor():
                return get_assessment_drive_monitor(db, test_id)

        while True:
            live_data = None
            try:
                # Off the event loop: waiting for a connection must not stall other requests.
                live_data = await run_in_threadpool(read_monitor)
            except Exception as db_err:
                if isinstance(db_err, HTTPException) and db_err.status_code == 404:
                    await websocket.close(code=1008, reason="Assessment drive not found")
                    return
                logger.warning("[WS MONITOR] DB fetch error for test %s: %s", test_id, db_err)

            if live_data:
                await websocket.send_json(live_data)
            
            # Each snapshot re-reads every student's session; once a second per open
            # monitor tab starved live exams of database connections.
            await asyncio.sleep(MONITOR_INTERVAL_SECONDS)
    except WebSocketDisconnect:
        logger.info("[WS MONITOR] Live monitoring disconnected for test: %s", test_id)
    except Exception as e:
        logger.warning("[WS MONITOR] WebSocket session terminated: %s", e)
        try:
            await websocket.close()
        except Exception:
            pass
