import hashlib
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from app.database.db import get_connection, get_setting
from app.services.auth_service import (
    create_access_token,
    decode_token,
    hash_password,
    to_public_user,
    validate_password_bytes,
    verify_password,
)
from app.services.email_service import send_password_reset

router = APIRouter(prefix="/api/auth", tags=["auth"])
bearer = HTTPBearer(auto_error=False)

RESET_MINUTES = 30
ENV_FRONTEND_URL = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
DEFAULT_FRONTEND_URL = "http://localhost:5173"
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterIn(BaseModel):
    full_name: str
    email: str
    password: str
    role: Literal["caregiver", "patient"]


class LoginIn(BaseModel):
    email: str
    password: str


class ForgotIn(BaseModel):
    email: str


class ResetIn(BaseModel):
    token: str
    password: str


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _validate_new_password(password: str) -> None:
    if len(password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters.")
    try:
        validate_password_bytes(password)
    except ValueError as err:
        raise HTTPException(400, str(err))


def _frontend_base_url(request: Request) -> str:
    if ENV_FRONTEND_URL:
        return ENV_FRONTEND_URL
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    if origin.startswith(("http://", "https://")) and " " not in origin:
        return origin
    return DEFAULT_FRONTEND_URL


@router.get("/registration-status")
def registration_status():
    return {"public_registration": get_setting("public_registration", "1") == "1"}


@router.post("/register", status_code=201)
def register(data: RegisterIn):
    if get_setting("public_registration", "1") != "1":
        raise HTTPException(
            403,
            "Public registration is turned off. Ask an administrator to create your account.",
        )

    full_name = data.full_name.strip()
    if len(full_name) < 2:
        raise HTTPException(400, "Enter your full name.")

    email = data.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(400, "Enter a valid email address.")

    _validate_new_password(data.password)

    conn = get_connection()
    try:
        if conn.execute("SELECT 1 FROM users WHERE LOWER(email) = ?", (email,)).fetchone():
            raise HTTPException(409, "An account with this email already exists.")

        cur = conn.execute(
            "INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)",
            (full_name, email, hash_password(data.password), data.role),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
        return to_public_user(row)
    finally:
        conn.close()


@router.post("/login")
def login(data: LoginIn):
    email = data.email.strip().lower()
    if not email or not data.password:
        raise HTTPException(401, "Invalid email or password.")

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE LOWER(email) = ?", (email,)
        ).fetchone()
    finally:
        conn.close()

    if not row or not verify_password(data.password, row["password_hash"]):
        raise HTTPException(401, "Invalid email or password.")

    if not row["is_active"]:
        raise HTTPException(403, "This account has been deactivated. Contact an administrator.")

    # The role comes from the database row, not from the request
    token = create_access_token(row["id"], row["role"])
    return {"token": token, "user": to_public_user(row)}


def get_current_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> dict:
    if creds is None or not creds.credentials:
        raise HTTPException(401, "Not authenticated.")

    try:
        payload = decode_token(creds.credentials)
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        raise HTTPException(401, "Session expired. Please log in again.")

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    finally:
        conn.close()

    if row is None:
        raise HTTPException(401, "Account not found.")
    if not row["is_active"]:
        raise HTTPException(401, "This account has been deactivated.")
    return to_public_user(row)


def require_role(*allowed_roles: str):
    """Use as Depends(require_role('admin')) to lock a route to certain roles."""
    def checker(user: dict = Depends(get_current_user)) -> dict:
        if user["role"] not in allowed_roles:
            raise HTTPException(403, "You do not have access to this page.")
        return user
    return checker


@router.get("/me")
def me(user: dict = Depends(get_current_user)):
    return user


@router.post("/forgot-password")
def forgot_password(data: ForgotIn, request: Request):
    # Always the same reply, so people cannot discover which emails have accounts
    generic = {"message": "If an account exists for that email, a reset link has been sent."}
    email = data.email.strip().lower()

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, full_name, email, is_active FROM users WHERE LOWER(email) = ?",
            (email,),
        ).fetchone()
        if row is None or not row["is_active"]:
            return generic

        token = secrets.token_urlsafe(32)
        expires = (_now_utc() + timedelta(minutes=RESET_MINUTES)).strftime(TIME_FORMAT)
        conn.execute(
            "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
            (row["id"], _token_hash(token), expires),
        )
        conn.commit()
        full_name, to_email = row["full_name"], row["email"]
    finally:
        conn.close()

    link = f"{_frontend_base_url(request)}/reset-password?token={token}"
    try:
        send_password_reset(to_email, link, full_name)
    except Exception as error:
        print(f"Password reset email failed: {error}")

    return generic


@router.post("/reset-password")
def reset_password(data: ResetIn):
    _validate_new_password(data.password)

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?",
            (_token_hash(data.token.strip()),),
        ).fetchone()

        if row is None or row["used_at"] is not None:
            raise HTTPException(400, "This reset link is invalid or has already been used.")

        expires = datetime.strptime(row["expires_at"], TIME_FORMAT).replace(tzinfo=timezone.utc)
        if _now_utc() > expires:
            raise HTTPException(400, "This reset link has expired. Request a new one.")

        now_text = _now_utc().strftime(TIME_FORMAT)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(data.password), row["user_id"]),
        )
        conn.execute(
            "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
            (now_text, row["user_id"]),
        )
        conn.commit()
    finally:
        conn.close()

    return {"message": "Password updated. You can now log in."}