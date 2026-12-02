import json
import os
from pathlib import Path

from dotenv import load_dotenv
from web3 import Web3


load_dotenv()

RPC_URL = os.getenv(
    "RPC_URL",
    "http://127.0.0.1:8545"
)

CONTRACT_ADDRESS = os.getenv("CONTRACT_ADDRESS")


ROOT_DIR = Path(__file__).resolve().parents[2]

ARTIFACT_PATH = (
    ROOT_DIR
    / "blockchain"
    / "artifacts"
    / "contracts"
    / "EvidenceRegistry.sol"
    / "EvidenceRegistry.json"
)


w3 = Web3(
    Web3.HTTPProvider(RPC_URL)
)


def load_abi():
    with open(
        ARTIFACT_PATH,
        "r",
        encoding="utf-8"
    ) as f:
        artifact = json.load(f)

    return artifact["abi"]


def get_contract():
    if not CONTRACT_ADDRESS:
        raise RuntimeError(
            "CONTRACT_ADDRESS is not configured"
        )

    return w3.eth.contract(
        address=Web3.to_checksum_address(
            CONTRACT_ADDRESS
        ),
        abi=load_abi()
    )