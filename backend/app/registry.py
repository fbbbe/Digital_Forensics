"""Read models projected from the existing EvidenceRegistry contract."""

import re
from pathlib import Path

from fastapi import HTTPException
from web3.exceptions import ContractLogicError

from app.blockchain import CONTRACT_ADDRESS, get_contract, w3
from app.records import STORAGE, workspace_data

ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,64}")


def validate_id(value):
    value = value.strip()
    if not ID_PATTERN.fullmatch(value):
        raise HTTPException(400, "증거 ID는 영문, 숫자, 밑줄, 하이픈으로 1~64자까지 입력할 수 있습니다.")
    return value


def registry_contract():
    if not CONTRACT_ADDRESS:
        raise HTTPException(503, "증거 등록 계약의 주소가 설정되지 않았습니다.")
    contract = get_contract()
    if not w3.eth.get_code(contract.address):
        raise HTTPException(503, "현재 네트워크에 증거 등록 계약이 배포되어 있지 않습니다.")
    return contract


def registry_key(contract):
    genesis = w3.to_hex(w3.eth.get_block(0)["hash"])
    return f"{w3.eth.chain_id}:{genesis}:{contract.address}"


def ensure_id_available(contract, evidence_id):
    try:
        contract.functions.getEvidence(evidence_id).call()
    except ContractLogicError as error:
        if "Evidence does not exist" in str(error):
            return
        raise
    raise HTTPException(409, "이미 등록된 증거 ID입니다.")


def legacy_file(evidence_id):
    if not ID_PATTERN.fullmatch(evidence_id):
        return None
    folder = STORAGE / "evidence" / evidence_id
    if not folder.is_dir() or folder.is_symlink():
        return None
    candidates = [file for file in folder.iterdir() if file.is_file() and not file.is_symlink()]
    return candidates[0] if len(candidates) == 1 else None


def transaction_fields(log):
    return {
        "transaction_hash": w3.to_hex(log["transactionHash"]),
        "block_number": log["blockNumber"],
    }


def snapshot():
    contract = registry_contract()
    tip = w3.eth.block_number
    registered = contract.events.EvidenceRegistered().get_logs(from_block=0, to_block=tip)
    transferred = contract.events.EvidenceTransferred().get_logs(from_block=0, to_block=tip)
    uploads, profiles = workspace_data(registry_key(contract))

    evidence = {}
    for log in registered:
        args = log["args"]
        evidence_id, file_hash, registrant = (args[key] for key in ("evidenceId", "fileHash", "registrant"))
        upload = uploads.get((evidence_id, file_hash, registrant)) or uploads.get((evidence_id, file_hash, ""))
        metadata = upload or {}
        original = legacy_file(evidence_id) if not upload else None
        evidence[evidence_id] = {
            "evidence_id": evidence_id,
            "file_hash": file_hash,
            "registrant": registrant,
            "registrant_profile": profiles.get(registrant),
            "current_custodian": registrant,
            "custodian_profile": profiles.get(registrant),
            "registered_at": args["registeredAt"],
            "exists": True,
            "filename": metadata.get("filename") or (original.name if original else None),
            "case_number": metadata.get("case_number"),
            "evidence_type": metadata.get("evidence_type"),
            "collection_location": metadata.get("collection_location"),
            "description": metadata.get("description"),
            "storage": "blob" if upload else ("legacy" if original else None),
            "registration": f'{w3.to_hex(log["blockHash"])}:{log["logIndex"]}',
            **transaction_fields(log),
        }

    history = []
    for log in sorted(transferred, key=lambda event: (event["blockNumber"], event["logIndex"])):
        args = log["args"]
        evidence_id, previous, current = (args[key] for key in ("evidenceId", "from", "to"))
        if evidence_id not in evidence:
            continue
        evidence[evidence_id]["current_custodian"] = current
        evidence[evidence_id]["custodian_profile"] = profiles.get(current)
        history.append({
            "evidence_id": evidence_id,
            "from": previous,
            "from_profile": profiles.get(previous),
            "to": current,
            "to_profile": profiles.get(current),
            "transferred_at": args["transferredAt"],
            **transaction_fields(log),
        })
    return evidence, history


def find_evidence(evidence, evidence_id):
    evidence_id = validate_id(evidence_id)
    if evidence_id not in evidence:
        raise HTTPException(404, "등록되지 않은 증거입니다.")
    return evidence[evidence_id]


def public_evidence(record):
    return {key: value for key, value in record.items() if key not in {"storage", "registration"}} | {
        "file_available": record["storage"] is not None
    }


def original_path(record):
    if record["storage"] == "blob" and re.fullmatch(r"[a-f0-9]{64}", record["file_hash"]):
        return STORAGE / "evidence_blobs" / record["file_hash"]
    if record["storage"] == "legacy":
        return legacy_file(record["evidence_id"])
    return None
