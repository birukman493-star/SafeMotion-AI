from fastapi import APIRouter, Depends, HTTPException

from app.database.db import get_connection
from app.routes.auth_routes import require_role
from app.routes.monitor_routes import caregiver_is_assigned

router = APIRouter(prefix="/api", tags=["caregiver-dashboard"])

STATES = ["Walking", "Standing", "Sitting", "Resting", "Lying", "Sleeping"]


def _build_activity(rows):
    by_day = {}
    totals = {state: 0.0 for state in STATES}
    for row in rows:
        if row["state"] not in totals:
            continue
        day = by_day.setdefault(row["day"], {state: 0.0 for state in STATES})
        minutes = round(row["seconds"] / 60.0, 1)
        day[row["state"]] = minutes
        totals[row["state"]] = round(totals[row["state"]] + minutes, 1)

    return {
        "days": [
            {"date": day, "states": states, "total": round(sum(states.values()), 1)}
            for day, states in sorted(by_day.items())
        ],
        "totals": totals,
    }


@router.get("/caregiver/alerts")
def caregiver_alerts(limit: int = 200, user: dict = Depends(require_role("caregiver"))):
    limit = max(1, min(int(limit), 500))
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT 'fall' AS kind, f.id AS id, f.patient_id AS patient_id,
                   u.full_name AS patient_name, f.fall_type AS detail,
                   f.detected_at AS event_at, f.acknowledged_at AS acknowledged_at,
                   s.place_label AS place_label, s.latitude AS latitude, s.longitude AS longitude
            FROM fall_events f
            JOIN caregiver_assignments a
                 ON a.patient_id = f.patient_id AND a.caregiver_id = ?
            JOIN users u ON u.id = f.patient_id
            LEFT JOIN monitoring_sessions s ON s.id = f.session_id
            UNION ALL
            SELECT 'assistance', r.id, r.patient_id, u.full_name, 'Help requested',
                   r.created_at, r.acknowledged_at, r.place_label, r.latitude, r.longitude
            FROM assistance_requests r
            JOIN caregiver_assignments a
                 ON a.patient_id = r.patient_id AND a.caregiver_id = ?
            JOIN users u ON u.id = r.patient_id
            ORDER BY event_at DESC
            LIMIT ?
            """,
            (user["id"], user["id"], limit),
        ).fetchall()
    finally:
        conn.close()

    return [dict(row) for row in rows]


@router.get("/caregiver/patients/{patient_id}/activity")
def caregiver_patient_activity(
    patient_id: int,
    days: int = 7,
    user: dict = Depends(require_role("caregiver")),
):
    days = max(1, min(int(days), 30))
    conn = get_connection()
    try:
        if not caregiver_is_assigned(conn, user["id"], patient_id):
            raise HTTPException(403, "This patient is not assigned to you.")

        rows = conn.execute(
            "SELECT date(recorded_at) AS day, state, SUM(seconds) AS seconds "
            "FROM activity_logs WHERE patient_id = ? "
            "AND recorded_at >= datetime('now', ?) "
            "GROUP BY day, state ORDER BY day",
            (patient_id, f"-{days} days"),
        ).fetchall()
    finally:
        conn.close()

    return _build_activity(rows)