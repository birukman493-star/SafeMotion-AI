import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.database.db import get_connection

router = APIRouter(prefix="/api", tags=["contact"])

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS contact_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    first_name TEXT NOT NULL,
    last_name TEXT,
    email TEXT NOT NULL,
    sender_role TEXT,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
)
"""


class ContactIn(BaseModel):
    first_name: str = Field(min_length=1, max_length=60)
    last_name: str = Field(default="", max_length=60)
    email: str = Field(min_length=5, max_length=120)
    sender_role: str = Field(default="Other", max_length=40)
    message: str = Field(min_length=5, max_length=2000)


@router.post("/contact", status_code=201)
def send_contact(data: ContactIn):
    email = data.email.strip().lower()
    if not EMAIL_PATTERN.match(email):
        raise HTTPException(400, "Enter a valid email address.")

    conn = get_connection()
    try:
        conn.execute(CREATE_TABLE)
        conn.execute(
            "INSERT INTO contact_messages "
            "(first_name, last_name, email, sender_role, message) VALUES (?, ?, ?, ?, ?)",
            (
                data.first_name.strip(),
                data.last_name.strip(),
                email,
                data.sender_role.strip(),
                data.message.strip(),
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {"message": "Thank you. Your message has been received."}