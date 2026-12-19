from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.database.db import get_connection, get_setting, set_setting
from app.routes.auth_routes import require_role
from app.services.auth_service import hash_password, validate_password_bytes

router = APIRouter(prefix="/api/admin", tags=["admin"])

ROLES = ("admin", "caregiver", "patient")
USER_COLUMNS = "id, full_name, email, role, is_active, created_at"


class UserCreateIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: str
    password: str = Field(min_length=8)
    role: str


class UserUpdateIn(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    email: Optional[str] = None
    role: Optional[str] = None
    is_active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=8)


class SettingsIn(BaseModel):
    public_registration: bool


# ---------- helpers ----------

def _role(value: str) -> str:
    if value not in ROLES:
        raise HTTPException(400, "Role must be admin, caregiver, or patient.")
    return value


def _email(value: str) -> str:
    email = value.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(400, "Enter a valid email address.")
    return email


def _public(row) -> dict:
    return {
        "id": row["id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "role": row["role"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
    }


def _load_user(conn, user_id: int):
    row = conn.execute(
        f"SELECT {USER_COLUMNS} FROM users WHERE id = ?", (user_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "User not found.")
    return row


def _active_admins(conn, exclude_id=None) -> int:
    if exclude_id is None:
        row = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1"
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?",
            (exclude_id,),
        ).fetchone()
    return row[0]


def _is_monitored(conn, user_id: int) -> bool:
    return conn.execute(
        "SELECT 1 FROM monitoring_sessions WHERE patient_id = ? AND active = 1",
        (user_id,),
    ).fetchone() is not None


def _has_links(conn, user_id: int) -> bool:
    return conn.execute(
        "SELECT 1 FROM caregiver_assignments WHERE caregiver_id = ? OR patient_id = ? LIMIT 1",
        (user_id, user_id),
    ).fetchone() is not None


def _window(days: int) -> int:
    return max(1, min(int(days), 30))


# ---------- overview ----------

@router.get("/overview")
def overview(user: dict = Depends(require_role("admin"))):
    conn = get_connection()
    try:
        total_users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]

        users_by_role = {
            row["role"]: row["n"]
            for row in conn.execute("SELECT role, COUNT(*) AS n FROM users GROUP BY role").fetchall()
        }

        new_users_week = conn.execute(
            "SELECT COUNT(*) FROM users WHERE created_at >= datetime('now', '-7 days')"
        ).fetchone()[0]

        monitoring_now = conn.execute(
            "SELECT COUNT(*) FROM monitoring_sessions WHERE active = 1"
        ).fetchone()[0]

        falls_total = conn.execute("SELECT COUNT(*) FROM fall_events").fetchone()[0]

        falls_week = conn.execute(
            "SELECT COUNT(*) FROM fall_events WHERE detected_at >= datetime('now', '-7 days')"
        ).fetchone()[0]

        avg_row = conn.execute(
            "SELECT AVG((julianday(acknowledged_at) - julianday(detected_at)) * 86400.0) "
            "FROM fall_events "
            "WHERE acknowledged_at IS NOT NULL AND detected_at >= datetime('now', '-7 days')"
        ).fetchone()[0]
        avg_response = round(avg_row, 1) if avg_row is not None else None

        today = datetime.now(timezone.utc).date()
        days = [today - timedelta(days=i) for i in range(6, -1, -1)]

        counts = {
            row["day"]: row["n"]
            for row in conn.execute(
                "SELECT date(detected_at) AS day, COUNT(*) AS n FROM fall_events "
                "WHERE detected_at >= datetime('now', '-6 days', 'start of day') "
                "GROUP BY day"
            ).fetchall()
        }

        daily_falls = [
            {
                "date": day.isoformat(),
                "label": day.strftime("%a"),
                "count": counts.get(day.isoformat(), 0),
            }
            for day in days
        ]
    finally:
        conn.close()

    return {
        "total_users": total_users,
        "users_by_role": users_by_role,
        "new_users_week": new_users_week,
        "monitoring_now": monitoring_now,
        "falls_total": falls_total,
        "falls_week": falls_week,
        "avg_response_seconds": avg_response,
        "daily_falls": daily_falls,
    }


# ---------- users ----------

@router.get("/users")
def list_users(user: dict = Depends(require_role("admin"))):
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.created_at,
                   EXISTS (
                       SELECT 1 FROM monitoring_sessions m
                       WHERE m.patient_id = u.id AND m.active = 1
                   ) AS monitoring,
                   (SELECT COUNT(*) FROM caregiver_assignments a WHERE a.patient_id = u.id) AS caregiver_count,
                   (SELECT COUNT(*) FROM caregiver_assignments a WHERE a.caregiver_id = u.id) AS patient_count
            FROM users u
            ORDER BY u.created_at DESC, u.id DESC
            """
        ).fetchall()
    finally:
        conn.close()

    return [
        {
            **_public(row),
            "monitoring": bool(row["monitoring"]),
            "caregiver_count": row["caregiver_count"],
            "patient_count": row["patient_count"],
        }
        for row in rows
    ]


@router.post("/users", status_code=201)
def create_user(data: UserCreateIn, admin: dict = Depends(require_role("admin"))):
    # Admins can always create users, even when public registration is off
    email = _email(data.email)
    role = _role(data.role)
    try:
        validate_password_bytes(data.password)
    except ValueError as err:
        raise HTTPException(400, str(err))

    conn = get_connection()
    try:
        if conn.execute("SELECT 1 FROM users WHERE LOWER(email) = ?", (email,)).fetchone():
            raise HTTPException(409, "An account with this email already exists.")

        cur = conn.execute(
            "INSERT INTO users (full_name, email, password_hash, role, is_active) "
            "VALUES (?, ?, ?, ?, 1)",
            (data.full_name.strip(), email, hash_password(data.password), role),
        )
        conn.commit()
        return _public(_load_user(conn, cur.lastrowid))
    finally:
        conn.close()


@router.get("/users/{user_id}")
def user_detail(user_id: int, admin: dict = Depends(require_role("admin"))):
    conn = get_connection()
    try:
        target = _load_user(conn, user_id)
        linked = []
        recent = []

        if target["role"] == "patient":
            linked = [
                dict(row) for row in conn.execute(
                    "SELECT u.id, u.full_name, u.email FROM caregiver_assignments a "
                    "JOIN users u ON u.id = a.caregiver_id "
                    "WHERE a.patient_id = ? ORDER BY u.full_name",
                    (user_id,),
                ).fetchall()
            ]
            recent = [
                dict(row) for row in conn.execute(
                    "SELECT f.id, f.fall_type, f.detected_at, f.acknowledged_at, s.place_label "
                    "FROM fall_events f "
                    "LEFT JOIN monitoring_sessions s ON s.id = f.session_id "
                    "WHERE f.patient_id = ? ORDER BY f.detected_at DESC LIMIT 10",
                    (user_id,),
                ).fetchall()
            ]
        elif target["role"] == "caregiver":
            linked = [
                dict(row) for row in conn.execute(
                    "SELECT u.id, u.full_name, u.email FROM caregiver_assignments a "
                    "JOIN users u ON u.id = a.patient_id "
                    "WHERE a.caregiver_id = ? ORDER BY u.full_name",
                    (user_id,),
                ).fetchall()
            ]
    finally:
        conn.close()

    return {"user": _public(target), "linked": linked, "recent_falls": recent}


@router.put("/users/{user_id}")
def update_user(user_id: int, data: UserUpdateIn, admin: dict = Depends(require_role("admin"))):
    conn = get_connection()
    try:
        target = _load_user(conn, user_id)
        changes = {}

        if data.full_name is not None:
            changes["full_name"] = data.full_name.strip()

        if data.email is not None:
            email = _email(data.email)
            clash = conn.execute(
                "SELECT 1 FROM users WHERE LOWER(email) = ? AND id <> ?", (email, user_id)
            ).fetchone()
            if clash:
                raise HTTPException(409, "Another account already uses this email.")
            changes["email"] = email

        if data.role is not None:
            changes["role"] = _role(data.role)

        if data.is_active is not None:
            changes["is_active"] = 1 if data.is_active else 0

        if data.password:
            try:
                validate_password_bytes(data.password)
            except ValueError as err:
                raise HTTPException(400, str(err))
            changes["password_hash"] = hash_password(data.password)

        new_role = changes.get("role", target["role"])
        new_active = changes.get("is_active", target["is_active"])

        # Protect the admin's own account
        if user_id == admin["id"]:
            if new_active == 0:
                raise HTTPException(400, "You cannot deactivate your own account.")
            if new_role != "admin":
                raise HTTPException(400, "You cannot change your own role.")

        # Always keep at least one active administrator
        if target["role"] == "admin" and target["is_active"] and (
            new_role != "admin" or new_active == 0
        ):
            if _active_admins(conn, exclude_id=user_id) == 0:
                raise HTTPException(400, "At least one active administrator must remain.")

        if new_role != target["role"] and _has_links(conn, user_id):
            raise HTTPException(409, "Remove this user's assignments before changing the role.")

        if new_active == 0 and target["is_active"] and _is_monitored(conn, user_id):
            raise HTTPException(409, "Stop monitoring before deactivating this user.")

        if changes:
            assignments = ", ".join(f"{column} = ?" for column in changes)
            conn.execute(
                f"UPDATE users SET {assignments} WHERE id = ?",
                (*changes.values(), user_id),
            )
            conn.commit()

        return _public(_load_user(conn, user_id))
    finally:
        conn.close()


@router.delete("/users/{user_id}")
def delete_user(user_id: int, admin: dict = Depends(require_role("admin"))):
    if user_id == admin["id"]:
        raise HTTPException(400, "You cannot delete your own account.")

    conn = get_connection()
    try:
        target = _load_user(conn, user_id)

        if target["role"] == "admin" and target["is_active"] and _active_admins(
            conn, exclude_id=user_id
        ) == 0:
            raise HTTPException(400, "At least one active administrator must remain.")

        if _is_monitored(conn, user_id):
            raise HTTPException(409, "Stop monitoring before deleting this user.")

        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
    finally:
        conn.close()

    return {"message": "User deleted."}


# ---------- settings ----------

@router.get("/settings")
def read_settings(admin: dict = Depends(require_role("admin"))):
    return {"public_registration": get_setting("public_registration", "1") == "1"}


@router.put("/settings")
def write_settings(data: SettingsIn, admin: dict = Depends(require_role("admin"))):
    set_setting("public_registration", "1" if data.public_registration else "0")
    return {"public_registration": data.public_registration}


# ---------- activity and falls ----------

@router.get("/activity")
def activity_by_day(days: int = 7, admin: dict = Depends(require_role("admin"))):
    days = _window(days)
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT date(recorded_at) AS day, state, SUM(seconds) AS seconds "
            "FROM activity_logs "
            "WHERE recorded_at >= datetime('now', ?) "
            "GROUP BY day, state ORDER BY day",
            (f"-{days} days",),
        ).fetchall()
    finally:
        conn.close()

    return [
        {"date": row["day"], "state": row["state"], "minutes": round(row["seconds"] / 60.0, 1)}
        for row in rows
    ]


@router.get("/patients/activity")
def patients_activity(days: int = 7, admin: dict = Depends(require_role("admin"))):
    days = _window(days)
    window = f"-{days} days"

    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT u.id, u.full_name, u.email,
                   COALESCE(SUM(CASE WHEN a.state = 'Walking' THEN a.seconds END), 0) AS walking,
                   COALESCE(SUM(CASE WHEN a.state = 'Standing' THEN a.seconds END), 0) AS standing,
                   COALESCE(SUM(CASE WHEN a.state = 'Sitting' THEN a.seconds END), 0) AS sitting,
                   COALESCE(SUM(CASE WHEN a.state = 'Resting' THEN a.seconds END), 0) AS resting,
                   COALESCE(SUM(CASE WHEN a.state = 'Lying' THEN a.seconds END), 0) AS lying,
                   COALESCE(SUM(CASE WHEN a.state = 'Sleeping' THEN a.seconds END), 0) AS sleeping,
                   (SELECT COUNT(*) FROM fall_events f
                    WHERE f.patient_id = u.id AND f.detected_at >= datetime('now', ?)) AS falls,
                   (SELECT MAX(f.detected_at) FROM fall_events f
                    WHERE f.patient_id = u.id) AS last_fall_at
            FROM users u
            LEFT JOIN activity_logs a
                   ON a.patient_id = u.id AND a.recorded_at >= datetime('now', ?)
            WHERE u.role = 'patient'
            GROUP BY u.id
            ORDER BY u.full_name
            """,
            (window, window),
        ).fetchall()
    finally:
        conn.close()

    return [
        {
            "id": row["id"],
            "full_name": row["full_name"],
            "email": row["email"],
            "walking_min": round(row["walking"] / 60.0, 1),
            "standing_min": round(row["standing"] / 60.0, 1),
            "sitting_min": round(row["sitting"] / 60.0, 1),
            "resting_min": round(row["resting"] / 60.0, 1),
            "lying_min": round(row["lying"] / 60.0, 1),
            "sleeping_min": round(row["sleeping"] / 60.0, 1),
            "falls": row["falls"],
            "last_fall_at": row["last_fall_at"],
        }
        for row in rows
    ]


@router.get("/falls")
def recent_falls(limit: int = 30, admin: dict = Depends(require_role("admin"))):
    limit = max(1, min(int(limit), 200))
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT f.id, f.fall_type, f.detected_at, f.acknowledged_at, "
            "u.id AS patient_id, u.full_name AS patient_name, s.place_label "
            "FROM fall_events f "
            "JOIN users u ON u.id = f.patient_id "
            "LEFT JOIN monitoring_sessions s ON s.id = f.session_id "
            "ORDER BY f.detected_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    finally:
        conn.close()
    return [dict(row) for row in rows]