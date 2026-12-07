import hashlib
import os
import re
import tempfile
from contextlib import asynccontextmanager
from typing import Annotated
from urllib.parse import quote

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from requests.exceptions import RequestException
from web3.exceptions import TransactionNotFound, Web3Exception

from app import records, registry
from app.blockchain import w3

CHUNK_SIZE = 1024 * 1024
AUTH = Annotated[str | None, Header()]
APP_ORIGINS = ["http://127.0.0.1:5500", "http://localhost:5500"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    records.init_storage()
    yield


app = FastAPI(title="Digital Forensics Evidence API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=APP_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


class WalletRequest(BaseModel):
    address: str = Field(max_length=42)


class SignatureRequest(BaseModel):
    id: str = Field(max_length=64)
    signature: str = Field(max_length=132)


class ProfileRequest(BaseModel):
    name: str = Field(max_length=100)
    organization: str = Field(max_length=150)


@app.exception_handler(Web3Exception)
@app.exception_handler(RequestException)
def blockchain_error(request, error):
    return JSONResponse({"detail": "블록체인 기록을 읽을 수 없습니다. 노드와 증거 등록 계약을 확인하세요."}, status_code=503)


@app.get("/")
def root():
    return {"message": "Digital Forensics Evidence API"}


@app.get("/blockchain/status")
def blockchain_status():
    connected = w3.is_connected()
    return {
        "connected": connected,
        "chain_id": w3.eth.chain_id if connected else None,
        "block_number": w3.eth.block_number if connected else None,
    }


@app.get("/blockchain/config")
def blockchain_config():
    contract = registry.registry_contract()
    return {
        "contract_address": contract.address,
        "chain_id": w3.eth.chain_id,
        "genesis_hash": w3.to_hex(w3.eth.get_block(0)["hash"]),
        "block_number": w3.eth.block_number,
    }


@app.post("/dev/fund")
def fund_wallet(request: WalletRequest):
    if not w3.is_connected():
        raise HTTPException(503, "Hardhat 노드에 연결할 수 없습니다.")
    if w3.eth.chain_id != 31337:
        raise HTTPException(403, "Hardhat Local 전용 기능입니다.")

    address = records.wallet_address(request.address)
    balance = w3.eth.get_balance(address)
    if balance < w3.to_wei(1, "ether"):
        tx_hash = w3.eth.send_transaction({
            "from": w3.eth.accounts[0], "to": address, "value": w3.to_wei(10, "ether")
        })
        w3.eth.wait_for_transaction_receipt(tx_hash)
        balance = w3.eth.get_balance(address)
    return {"address": address, "balance_eth": str(w3.from_wei(balance, "ether"))}


@app.post("/auth/challenge")
def challenge(payload: WalletRequest, request: Request):
    origin = request.headers.get("origin")
    return records.issue_challenge(payload.address, origin if origin in APP_ORIGINS else str(request.base_url))


@app.post("/auth/session")
def login(payload: SignatureRequest):
    return JSONResponse(
        records.open_session(payload.id, payload.signature),
        headers={"Cache-Control": "no-store"},
    )


@app.get("/profiles/{address}")
def profile(address: str):
    address = records.wallet_address(address)
    with records.database() as db:
        row = db.execute("SELECT * FROM profiles WHERE address = ?", (address,)).fetchone()
    return dict(row) if row else {"address": address, "name": "", "organization": ""}


@app.put("/profiles/me")
def update_profile(payload: ProfileRequest, authorization: AUTH = None):
    address = records.session_wallet(authorization)
    name, organization = payload.name.strip(), payload.organization.strip()
    if not name or not organization:
        raise HTTPException(400, "담당자 이름과 소속 기관을 입력하세요.")
    return records.save_profile(address, name, organization)


@app.post("/evidence/upload")
def upload_evidence(
    evidence_id: Annotated[str, Form()],
    file: Annotated[UploadFile, File()],
    case_number: Annotated[str, Form(max_length=100)] = "",
    evidence_type: Annotated[str, Form(max_length=100)] = "",
    collection_location: Annotated[str, Form(max_length=200)] = "",
    description: Annotated[str, Form(max_length=2000)] = "",
    authorization: AUTH = None,
):
    evidence_id = registry.validate_id(evidence_id)
    metadata = tuple(value.strip() for value in (case_number, evidence_type, collection_location, description))
    uploader = records.session_wallet(authorization, required=any(metadata))
    contract = registry.registry_contract()
    registry_id = registry.registry_key(contract)
    registry.ensure_id_available(contract, evidence_id)

    filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    filename = "".join(char for char in filename if char.isprintable()).strip()[:255] or "evidence.bin"
    folder = records.STORAGE / "evidence_blobs"
    folder.mkdir(exist_ok=True)
    sha256 = hashlib.sha256()
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as temporary:
            temporary_path = temporary.name
            while chunk := file.file.read(CHUNK_SIZE):
                temporary.write(chunk)
                sha256.update(chunk)
        file_hash = sha256.hexdigest()

        # An existing registration always takes precedence over a staged upload.
        registry.ensure_id_available(contract, evidence_id)
        try:
            os.link(temporary_path, folder / file_hash)
        except FileExistsError:
            pass
        records.save_upload(registry_id, evidence_id, file_hash, uploader, filename, metadata)
    finally:
        if temporary_path:
            os.unlink(temporary_path)

    return {"evidence_id": evidence_id, "filename": filename, "sha256": file_hash}


@app.get("/blockchain/evidence")
def list_evidence(q: Annotated[str, Query(max_length=200)] = "", custodian: str | None = None):
    if custodian is not None:
        custodian = records.wallet_address(custodian)
    evidence, _ = registry.snapshot()
    query = q.strip().casefold()
    items = [
        registry.public_evidence(item) for item in evidence.values()
        if (custodian is None or item["current_custodian"] == custodian)
        and any(query in (item[field] or "").casefold() for field in ("evidence_id", "case_number", "filename"))
    ]
    items.sort(key=lambda item: (item["registered_at"], item["block_number"]), reverse=True)
    return {"items": items}


@app.get("/blockchain/evidence/{evidence_id}")
def get_evidence(evidence_id: str):
    evidence, _ = registry.snapshot()
    return registry.public_evidence(registry.find_evidence(evidence, evidence_id))


@app.get("/blockchain/evidence/{evidence_id}/history")
def get_history(evidence_id: str):
    evidence, history = registry.snapshot()
    record = registry.find_evidence(evidence, evidence_id)
    return {"evidence_id": record["evidence_id"], "history": [item for item in history if item["evidence_id"] == record["evidence_id"]]}


@app.get("/evidence/{evidence_id}/verifications")
def get_verifications(evidence_id: str):
    evidence, _ = registry.snapshot()
    record = registry.find_evidence(evidence, evidence_id)
    return {"items": records.verifications(record["registration"])}


@app.get("/evidence/{evidence_id}/details")
def evidence_details(evidence_id: str):
    evidence, history = registry.snapshot()
    record = registry.find_evidence(evidence, evidence_id)
    return {
        "evidence": registry.public_evidence(record),
        "history": [item for item in history if item["evidence_id"] == record["evidence_id"]],
        "verifications": records.verifications(record["registration"]),
    }


@app.post("/evidence/verify/{evidence_id}")
def verify_evidence(evidence_id: str, file: Annotated[UploadFile, File()], authorization: AUTH = None):
    verifier = records.session_wallet(authorization, required=False)
    evidence, _ = registry.snapshot()
    record = registry.find_evidence(evidence, evidence_id)
    current_hash = hashlib.file_digest(file.file, "sha256").hexdigest()
    match = current_hash == record["file_hash"]
    verified_at = records.log_verification(record["registration"], verifier, current_hash, match) if verifier else None
    return {
        "evidence_id": record["evidence_id"], "blockchain_hash": record["file_hash"],
        "current_hash": current_hash, "match": match, "verifier": verifier,
        "verified_at": verified_at,
    }


@app.get("/evidence/{evidence_id}/download")
def download_evidence(evidence_id: str, authorization: AUTH = None):
    wallet = records.session_wallet(authorization)
    evidence, _ = registry.snapshot()
    record = registry.find_evidence(evidence, evidence_id)
    contract = registry.registry_contract()
    # Authorize against the contract's current state even if the history snapshot is older.
    current = contract.functions.getEvidence(record["evidence_id"]).call()
    if current[3] != wallet:
        raise HTTPException(403, "현재 담당자만 원본 파일을 다운로드할 수 있습니다.")

    path = registry.original_path(record)
    try:
        source = path.open("rb") if path else None
    except FileNotFoundError:
        source = None
    if source is None:
        raise HTTPException(404, "서버에서 보관 중인 원본 파일을 찾을 수 없습니다.")

    try:
        if current[1] != record["file_hash"] or hashlib.file_digest(source, "sha256").hexdigest() != current[1]:
            raise HTTPException(409, "보관 파일의 해시가 등록 해시와 일치하지 않아 다운로드를 중단했습니다.")
        current = contract.functions.getEvidence(record["evidence_id"]).call()
        if current[3] != wallet:
            raise HTTPException(403, "현재 담당자만 원본 파일을 다운로드할 수 있습니다.")
        if current[1] != record["file_hash"]:
            raise HTTPException(409, "증거 등록 기록이 변경되었습니다. 다시 조회하세요.")
        size = source.seek(0, os.SEEK_END)
        source.seek(0)
    except BaseException:
        source.close()
        raise

    def chunks():
        with source:
            while chunk := source.read(CHUNK_SIZE):
                yield chunk

    disposition = "attachment; filename*=UTF-8''" + quote(record["filename"], safe="")
    return StreamingResponse(chunks(), media_type="application/octet-stream", headers={
        "Content-Disposition": disposition, "Content-Length": str(size), "Cache-Control": "no-store"
    })


@app.get("/blockchain/transactions/{tx_hash}")
def get_transaction(tx_hash: str):
    if not re.fullmatch(r"0x[0-9a-fA-F]{64}", tx_hash):
        raise HTTPException(400, "0x로 시작하는 64자리 트랜잭션 해시를 입력하세요.")
    try:
        tx = w3.eth.get_transaction(tx_hash)
    except TransactionNotFound:
        raise HTTPException(404, "현재 네트워크에서 트랜잭션을 찾을 수 없습니다.")
    try:
        receipt = w3.eth.get_transaction_receipt(tx_hash)
    except TransactionNotFound:
        receipt = None
    return {
        "transaction_hash": w3.to_hex(tx["hash"]),
        "block_number": receipt["blockNumber"] if receipt else tx["blockNumber"],
        "status": ("confirmed" if receipt["status"] == 1 else "failed") if receipt else "pending",
        "from": tx["from"], "to": tx["to"],
    }


@app.get("/dashboard")
def dashboard():
    evidence, history = registry.snapshot()
    recent = sorted(evidence.values(), key=lambda item: (item["registered_at"], item["block_number"]), reverse=True)[:5]
    return {
        "evidence_count": len(evidence),
        "transfer_count": len(history),
        "mismatch_count": records.mismatch_count(item["registration"] for item in evidence.values()),
        "recent_evidence": [registry.public_evidence(item) for item in recent],
        "recent_transfers": list(reversed(history[-5:])),
    }
