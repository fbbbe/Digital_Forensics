"""Local records linked to the evidence registry and wallet identities."""

import hashlib
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from eth_account import Account
from eth_account.messages import encode_defunct
from eth_keys.exceptions import BadSignature
from eth_utils import ValidationError
from fastapi import HTTPException
from web3 import Web3

STORAGE = Path(os.environ.get("FORENSICS_STORAGE_DIR", Path(__file__).resolve().parents[1] / "storage"))
CHALLENGE_LIFETIME = 300
SESSION_LIFETIME = 1800


def init_storage():
    STORAGE.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS challenges (
                id TEXT PRIMARY KEY, address TEXT NOT NULL,
                message TEXT NOT NULL, expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                digest TEXT PRIMARY KEY, address TEXT NOT NULL, expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS profiles (
                address TEXT PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS uploads (
                registry TEXT NOT NULL, evidence_id TEXT NOT NULL, file_hash TEXT NOT NULL,
                uploader TEXT NOT NULL, filename TEXT NOT NULL, case_number TEXT NOT NULL,
                evidence_type TEXT NOT NULL, collection_location TEXT NOT NULL, description TEXT NOT NULL,
                PRIMARY KEY (registry, evidence_id, file_hash, uploader)
            );
            CREATE TABLE IF NOT EXISTS verifications (
                id INTEGER PRIMARY KEY, registration TEXT NOT NULL, verifier TEXT NOT NULL,
                verified_at INTEGER NOT NULL, current_hash TEXT NOT NULL, match INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS verifications_registration
                ON verifications (registration, id DESC);
        """)


@contextmanager
def database():
    db = sqlite3.connect(STORAGE / "workspace.sqlite3")
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


def wallet_address(value: str) -> str:
    if not Web3.is_address(value):
        raise HTTPException(400, "올바른 Ethereum 지갑 주소를 입력하세요.")
    return Web3.to_checksum_address(value)


def issue_challenge(address: str, origin: str):
    address = wallet_address(address)
    challenge_id = secrets.token_urlsafe(32)
    expires_at = int(time.time()) + CHALLENGE_LIFETIME
    message = (
        f"Digital Forensics | 지갑 본인 확인\n"
        f"워크스페이스: {origin}\n지갑 주소: {address}\n"
        f"요청 번호: {challenge_id}\n만료 시각 (Unix): {expires_at}\n"
        "이 서명은 본인 확인에만 사용되며 거래를 실행하지 않습니다."
    )
    with database() as db:
        db.execute("DELETE FROM challenges WHERE expires_at <= ?", (int(time.time()),))
        db.execute("INSERT INTO challenges VALUES (?, ?, ?, ?)", (challenge_id, address, message, expires_at))
    return {"id": challenge_id, "message": message}


def open_session(challenge_id: str, signature: str):
    now = int(time.time())
    with database() as db:
        challenge = db.execute(
            "DELETE FROM challenges WHERE id = ? AND expires_at > ? RETURNING address, message",
            (challenge_id, now)
        ).fetchone()

    if not challenge:
        raise HTTPException(401, "서명 요청이 만료되었거나 이미 사용되었습니다. 다시 시도하세요.")

    try:
        recovered = Account.recover_message(encode_defunct(text=challenge["message"]), signature=signature)
    except (BadSignature, ValidationError, ValueError, TypeError):
        recovered = None
    if recovered != challenge["address"]:
        raise HTTPException(401, "요청한 지갑과 서명한 지갑이 일치하지 않습니다.")

    token = secrets.token_urlsafe(32)
    expires_at = now + SESSION_LIFETIME
    with database() as db:
        db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
        db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (token_digest(token), recovered, expires_at))
    return {"token": token, "address": recovered, "expires_at": expires_at}


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def session_wallet(authorization: str | None, *, required: bool = True) -> str | None:
    if authorization is None and not required:
        return None
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() == "bearer" and token:
        with database() as db:
            session = db.execute(
                "SELECT address FROM sessions WHERE digest = ? AND expires_at > ?",
                (token_digest(token), int(time.time()))
            ).fetchone()
        if session:
            return session["address"]
    raise HTTPException(401, "지갑 본인 확인이 필요합니다. 다시 시도하세요.")


def save_profile(address, name, organization):
    with database() as db:
        db.execute(
            """INSERT INTO profiles VALUES (?, ?, ?) ON CONFLICT (address)
               DO UPDATE SET name = excluded.name, organization = excluded.organization""",
            (address, name, organization)
        )
    return {"address": address, "name": name, "organization": organization}


def workspace_data(registry):
    with database() as db:
        uploads = db.execute("SELECT * FROM uploads WHERE registry = ?", (registry,)).fetchall()
        profiles = db.execute("SELECT * FROM profiles").fetchall()
    return (
        {(row["evidence_id"], row["file_hash"], row["uploader"]): dict(row) for row in uploads},
        {row["address"]: dict(row) for row in profiles}
    )


def save_upload(registry, evidence_id, file_hash, uploader, filename, metadata):
    with database() as db:
        db.execute(
            """INSERT INTO uploads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (registry, evidence_id, file_hash, uploader) DO UPDATE SET
                   filename = excluded.filename, case_number = excluded.case_number,
                   evidence_type = excluded.evidence_type, collection_location = excluded.collection_location,
                   description = excluded.description""",
            (registry, evidence_id, file_hash, uploader or "", filename, *metadata)
        )


def log_verification(registration, verifier, file_hash, match):
    with database() as db:
        verified_at = int(time.time())
        db.execute(
            """INSERT INTO verifications (registration, verifier, verified_at, current_hash, match)
               VALUES (?, ?, ?, ?, ?)""",
            (registration, verifier, verified_at, file_hash, match)
        )
    return verified_at


def verifications(registration):
    with database() as db:
        rows = db.execute(
            """SELECT v.*, p.name AS verifier_name, p.organization AS verifier_organization
               FROM verifications v LEFT JOIN profiles p ON p.address = v.verifier
               WHERE registration = ? ORDER BY id DESC""",
            (registration,)
        ).fetchall()
    return [
        {
            "verifier": row["verifier"], "verifier_name": row["verifier_name"],
            "verifier_organization": row["verifier_organization"], "verified_at": row["verified_at"],
            "current_hash": row["current_hash"], "match": bool(row["match"])
        }
        for row in rows
    ]


def mismatch_count(registrations):
    active = set(registrations)
    with database() as db:
        rows = db.execute(
            "SELECT registration, COUNT(*) AS total FROM verifications WHERE match = 0 GROUP BY registration"
        )
        return sum(row["total"] for row in rows if row["registration"] in active)
