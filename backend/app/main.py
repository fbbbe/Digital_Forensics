import re
import shutil
import hashlib
from pathlib import Path

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile
)

from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from web3 import Web3

from app.blockchain import (
    CONTRACT_ADDRESS,
    get_contract,
    w3
)


app = FastAPI(
    title="Digital Forensics Evidence API"
)


# Frontend 5500 ↔ Backend 8000
# 서로 다른 Origin이므로 CORS 허용
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5500",
        "http://localhost:5500"
    ],
    allow_methods=["*"],
    allow_headers=["*"]
)


BACKEND_DIR = Path(__file__).resolve().parent.parent

EVIDENCE_DIR = (
    BACKEND_DIR
    / "storage"
    / "evidence"
)

EVIDENCE_DIR.mkdir(
    parents=True,
    exist_ok=True
)


ID_PATTERN = re.compile(
    r"^[A-Za-z0-9_-]{1,64}$"
)


class FundRequest(BaseModel):
    address: str


def validate_evidence_id(
    evidence_id: str
):
    evidence_id = evidence_id.strip()

    if not ID_PATTERN.match(evidence_id):
        raise HTTPException(
            status_code=400,
            detail=(
                "Evidence ID는 영문, 숫자, "
                "_ 또는 - 만 사용할 수 있습니다."
            )
        )

    return evidence_id


def evidence_exists_on_chain(
    evidence_id: str
):
    try:
        contract = get_contract()

        contract.functions.getEvidence(
            evidence_id
        ).call()

        return True

    except Exception:
        return False


@app.get("/")
def root():
    return {
        "message":
        "Digital Forensics Evidence API"
    }


# -------------------------
# Blockchain 상태 확인
# -------------------------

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


@app.get("/blockchain/config")
def blockchain_config():

    if not CONTRACT_ADDRESS:
        raise HTTPException(
            status_code=500,
            detail="Contract address not configured"
        )

    return {
        "contract_address":
            CONTRACT_ADDRESS,
        "chain_id":
            w3.eth.chain_id
    }


# -------------------------
# 개발용 ETH 지급
# -------------------------

@app.post("/dev/fund")
def fund_wallet(
    request: FundRequest
):

    if not w3.is_connected():
        raise HTTPException(
            status_code=503,
            detail="Hardhat Node 연결 실패"
        )

    # 실제 Ethereum에서 실행되는 것을 방지
    if w3.eth.chain_id != 31337:
        raise HTTPException(
            status_code=403,
            detail="Hardhat Local 전용 기능입니다."
        )

    try:
        address = (
            Web3.to_checksum_address(
                request.address
            )
        )

    except Exception:
        raise HTTPException(
            status_code=400,
            detail="잘못된 Ethereum Address"
        )

    balance = w3.eth.get_balance(
        address
    )

    # 1 ETH보다 적으면 10 테스트 ETH 지급
    if balance < w3.to_wei(
        1,
        "ether"
    ):
        accounts = w3.eth.accounts

        tx_hash = (
            w3.eth.send_transaction({
                "from": accounts[0],
                "to": address,
                "value": w3.to_wei(
                    10,
                    "ether"
                )
            })
        )

        w3.eth.wait_for_transaction_receipt(
            tx_hash
        )

    new_balance = (
        w3.eth.get_balance(address)
    )

    return {
        "address": address,
        "balance_eth": str(
            w3.from_wei(
                new_balance,
                "ether"
            )
        )
    }


# -------------------------
# 증거 파일 업로드
# -------------------------

@app.post("/evidence/upload")
async def upload_evidence(
    evidence_id: str = Form(...),
    file: UploadFile = File(...)
):

    evidence_id = validate_evidence_id(
        evidence_id
    )

    # 이미 블록체인에 존재하면 등록 거부
    if evidence_exists_on_chain(
        evidence_id
    ):
        raise HTTPException(
            status_code=409,
            detail="이미 등록된 Evidence ID입니다."
        )

    filename = Path(
        file.filename
        or "evidence.bin"
    ).name

    evidence_folder = (
        EVIDENCE_DIR
        / evidence_id
    )

    # 이전 실패 업로드가 있으면 제거
    if evidence_folder.exists():
        shutil.rmtree(
            evidence_folder
        )

    evidence_folder.mkdir(
        parents=True
    )

    file_path = (
        evidence_folder
        / filename
    )

    sha256 = hashlib.sha256()

    with open(
        file_path,
        "wb"
    ) as output:

        while chunk := await file.read(
            1024 * 1024
        ):
            output.write(chunk)
            sha256.update(chunk)

    return {
        "evidence_id":
            evidence_id,
        "filename":
            filename,
        "sha256":
            sha256.hexdigest()
    }


# -------------------------
# 증거 조회
# -------------------------

@app.get(
    "/blockchain/evidence/{evidence_id}"
)
def get_evidence(
    evidence_id: str
):

    evidence_id = validate_evidence_id(
        evidence_id
    )

    try:
        contract = get_contract()

        evidence = (
            contract.functions
            .getEvidence(
                evidence_id
            )
            .call()
        )

    except Exception:
        raise HTTPException(
            status_code=404,
            detail="등록되지 않은 증거입니다."
        )

    return {
        "evidence_id":
            evidence[0],
        "file_hash":
            evidence[1],
        "registrant":
            evidence[2],
        "current_custodian":
            evidence[3],
        "registered_at":
            evidence[4],
        "exists":
            evidence[5]
    }


# -------------------------
# 인수인계 이력
# -------------------------

@app.get(
    "/blockchain/evidence/"
    "{evidence_id}/history"
)
def get_history(
    evidence_id: str
):

    evidence_id = validate_evidence_id(
        evidence_id
    )

    try:
        contract = get_contract()

        history = (
            contract.functions
            .getHistory(
                evidence_id
            )
            .call()
        )

    except Exception:
        raise HTTPException(
            status_code=404,
            detail="등록되지 않은 증거입니다."
        )

    result = []

    for record in history:
        result.append({
            "from": record[0],
            "to": record[1],
            "transferred_at": record[2]
        })

    return {
        "evidence_id":
            evidence_id,
        "history":
            result
    }


# -------------------------
# 무결성 검증
# -------------------------

@app.post(
    "/evidence/verify/{evidence_id}"
)
async def verify_evidence(
    evidence_id: str,
    file: UploadFile = File(...)
):

    evidence_id = validate_evidence_id(
        evidence_id
    )

    try:
        contract = get_contract()

        evidence = (
            contract.functions
            .getEvidence(
                evidence_id
            )
            .call()
        )

    except Exception:
        raise HTTPException(
            status_code=404,
            detail="등록되지 않은 증거입니다."
        )

    expected_hash = evidence[1]

    sha256 = hashlib.sha256()

    while chunk := await file.read(
        1024 * 1024
    ):
        sha256.update(chunk)

    current_hash = (
        sha256.hexdigest()
    )

    return {
        "evidence_id":
            evidence_id,

        "blockchain_hash":
            expected_hash,

        "current_hash":
            current_hash,

        "match":
            expected_hash
            == current_hash
    }