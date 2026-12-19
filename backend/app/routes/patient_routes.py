from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.database.db import get_connection
from app.routes.auth_routes import get_current_user, require_role

router = APIRouter(prefix="/api", tags=["patient-dashboard"])

STATES = ["Walking", "Standing", "Sitting", "Resting", "Lying", "Sleeping"]


class NameIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)


def _window_days(days: int) -> int:
    return max(1, min(int(days), 30))


@router.get("/patient/summary")
def patient_summary(user: dict = Depends(require_role("patient"))):
    conn = get_connection()
    try:
        today_rows = conn.execute(
            "SELECT state, SUM(seconds) AS seconds FROM activity_logs "
            "WHERE patient_id = ? AND recorded_at >= datetime('now', 'start of day') "
            "GROUP BY state",
            (user["id"],),
        ).fetchall()

        falls_total = conn.execute(
            "SELECT COUNT(*) FROM fall_events WHERE patient_id = ?", (user["id"],)
        ).fetchone()[0]

        falls_week = conn.execute(
            "SELECT COUNT(*) FROM fall_events WHERE patient_id = ? "
            "AND detected_at >= datetime('now', '-7 days')",
            (user["id"],),
        ).fetchone()[0]

        last_fall = conn.execute(
            "SELECT detected_at FROM fall_events WHERE patient_id = ? "
            "ORDER BY detected_at DESC LIMIT 1",
            (user["id"],),
        ).fetchone()
    finally:
        conn.close()

    today = {state: 0.0 for state in STATES}
    for row in today_rows:
        if row["state"] in today:
            today[row["state"]] = round(row["seconds"] / 60.0, 1)

    return {
        "falls_total": falls_total,
        "falls_week": falls_week,
        "last_fall_at": last_fall["detected_at"] if last_fall else None,
        "today_minutes": today,
        "total_today_minutes": round(sum(today.values()), 1),
    }


@router.get("/patient/activity")
def patient_activity(days: int = 7, user: dict = Depends(require_role("patient"))):
    days = _window_days(days)
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT date(recorded_at) AS day, state, SUM(seconds) AS seconds "
            "FROM activity_logs WHERE patient_id = ? "
            "AND recorded_at >= datetime('now', ?) "
            "GROUP BY day, state ORDER BY day",
            (user["id"], f"-{days} days"),
        ).fetchall()
    finally:
        conn.close()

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


@router.put("/profile/name")
def update_name(data: NameIn, user: dict = Depends(get_current_user)):
    name = data.full_name.strip()
    if len(name) < 2:
        raise HTTPException(400, "Enter your full name.")

    conn = get_connection()
    try:
        conn.execute("UPDATE users SET full_name = ? WHERE id = ?", (name, user["id"]))
        conn.commit()
    finally:
        conn.close()

    return {"full_name": name}