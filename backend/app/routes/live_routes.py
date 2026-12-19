import asyncio
import traceback

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.status import WS_1008_POLICY_VIOLATION, WS_1011_INTERNAL_ERROR

from app.database.db import get_connection
from app.routes.monitor_routes import caregiver_is_assigned
from app.services.auth_service import decode_token
from app.services.monitor_service import monitor

router = APIRouter(prefix="/api", tags=["live"])

TICK_SECONDS = 0.5
STATUS_FIELDS = (
    "posture",
    "activity",
    "direction",
    "movement_score",
    "fall_state",
    "fall_type",
    "body_angle",
    "baseline_drop",
    "detection_status",
    "error",
)


def _user_from_token(token: str | None):
    if not token:
        return None

    try:
        payload = decode_token(token)
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        return None

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, role, is_active FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    finally:
        conn.close()

    if row is None or not row["is_active"]:
        return None
    return {"id": row["id"], "role": row["role"]}


def _allowed_patient(user: dict, requested_id):
    """Return the patient id this user may watch, or None if not allowed."""
    if user["role"] == "patient":
        return user["id"] if requested_id in (None, user["id"]) else None

    if requested_id is None:
        return None

    if user["role"] == "admin":
        return requested_id

    conn = get_connection()
    try:
        allowed = caregiver_is_assigned(conn, user["id"], requested_id)
    finally:
        conn.close()

    return requested_id if allowed else None


def _snapshot(patient_id: int) -> dict:
    current = monitor.get_status()
    live = current["running"] and current["patient_id"] == patient_id

    if not live:
        return {
            "type": "status",
            "patient_id": patient_id,
            "running": False,
            "detection_status": "Not monitoring",
            "fall_state": "Normal",
            "fall_type": "None",
        }

    data = {"type": "status", "patient_id": patient_id, "running": True}
    data.update({field: current[field] for field in STATUS_FIELDS})
    return data


async def _stream(websocket: WebSocket, target: int):
    previous_fall_state = None
    last_sent = None

    while True:
        data = _snapshot(target)

        # One event on the transition into "Fall Detected"
        if (
            data["fall_state"] == "Fall Detected"
            and previous_fall_state != "Fall Detected"
        ):
            await websocket.send_json({
                "type": "event",
                "event": "fall_detected",
                "patient_id": target,
                "fall_type": data["fall_type"],
                "body_angle": data["body_angle"],
            })

        previous_fall_state = data["fall_state"]

        # Send the status only when something changed
        if data != last_sent:
            await websocket.send_json(data)
            last_sent = data

        await asyncio.sleep(TICK_SECONDS)


@router.websocket("/ws/monitor")
async def monitor_socket(
    websocket: WebSocket,
    token: str | None = None,
    patient_id: int | None = None,
):
    # Accept first so close codes and reasons reach the browser.
    await websocket.accept()

    try:
        user = _user_from_token(token)

        if user is None:
            await websocket.close(
                code=WS_1008_POLICY_VIOLATION,
                reason="Token missing, invalid, or expired. Log in again.",
            )
            return

        target = _allowed_patient(user, patient_id)

        if target is None:
            if user["role"] in ("admin", "caregiver") and patient_id is None:
                reason = "Add &patient_id=N to the URL to choose a patient."
            else:
                reason = "This account is not allowed to watch that patient."

            await websocket.close(code=WS_1008_POLICY_VIOLATION, reason=reason)
            return

        await _stream(websocket, target)

    except WebSocketDisconnect:
        # The browser closed the page or clicked Disconnect
        return

    except Exception as error:
        # Print the full error to the start.bat window
        print("\n=== WebSocket error ===")
        traceback.print_exc()
        print("=======================\n")

        # Send a short version to the browser (close reasons are limited in size)
        message = f"Server error: {type(error).__name__}: {error}"[:120]
        try:
            await websocket.close(code=WS_1011_INTERNAL_ERROR, reason=message)
        except Exception:
            pass