from pathlib import Path
from app.blockchain import get_contract, w3

from fastapi import FastAPI, File, HTTPException, UploadFile

from fastapi.middleware.cors import CORSMiddleware

from app.hash_utils import calculate_sha256

from app.blockchain import (
    CONTRACT_ADDRESS,
    get_contract,
    w3,
)

app = FastAPI(
    title="Digital Forensics Evidence API"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5500",
        "http://localhost:5500",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

app = FastAPI(
    title="Digital Forensics Evidence API"
)


BASE_DIR = Path(__file__).resolve().parent.parent

EVIDENCE_DIR = BASE_DIR / "storage" / "evidence"

EVIDENCE_DIR.mkdir(
    parents=True,
    exist_ok=True
)


@app.get("/")
def root():
    return {
        "message": "Digital Forensics Evidence API"
    }


@app.post("/evidence/upload")
async def upload_evidence(
    file: UploadFile = File(...)
):
    filename = Path(
        file.filename or "evidence.bin"
    ).name

    file_path = EVIDENCE_DIR / filename

    if file_path.exists():
        raise HTTPException(
            status_code=409,
            detail="File already exists"
        )

    with open(file_path, "wb") as buffer:
        while chunk := await file.read(1024 * 1024):
            buffer.write(chunk)

    file_hash = calculate_sha256(file_path)

    return {
        "filename": filename,
        "sha256": file_hash
    }
    
@app.get("/blockchain/status")
def blockchain_status():
    connected = w3.is_connected()

    return {
        "connected": connected,
        "chain_id": (
            w3.eth.chain_id
            if connected
            else None
        ),
        "block_number": (
            w3.eth.block_number
            if connected
            else None
        )
    }
    
@app.get("/blockchain/evidence/{evidence_id}")
def get_blockchain_evidence(
    evidence_id: str
):
    contract = get_contract()

    try:
        evidence = (
            contract.functions
            .getEvidence(evidence_id)
            .call()
        )

    except Exception:
        raise HTTPException(
            status_code=404,
            detail="Evidence does not exist"
        )

    return {
        "evidence_id": evidence[0],
        "file_hash": evidence[1],
        "registrant": evidence[2],
        "current_custodian": evidence[3],
        "registered_at": evidence[4],
        "exists": evidence[5]
    }
    
@app.get("/blockchain/config")
def blockchain_config():
    if not CONTRACT_ADDRESS:
        raise HTTPException(
            status_code=500,
            detail="Contract address is not configured"
        )

    return {
        "contract_address": CONTRACT_ADDRESS,
        "chain_id": w3.eth.chain_id
    }