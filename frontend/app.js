import {
    BrowserProvider,
    Contract
} from "https://cdn.jsdelivr.net/npm/ethers@6.17.0/+esm";


const API_URL = "http://127.0.0.1:8000";


const CONTRACT_ABI = [
    "function registerEvidence(string _evidenceId, string _fileHash)"
];


let provider = null;
let signer = null;


const connectButton =
    document.getElementById("connectWallet");

const registerButton =
    document.getElementById("registerEvidence");

const walletAddress =
    document.getElementById("walletAddress");

const result =
    document.getElementById("result");


connectButton.addEventListener(
    "click",
    connectWallet
);


registerButton.addEventListener(
    "click",
    registerEvidence
);


async function connectWallet() {

    try {

        if (!window.ethereum) {
            throw new Error(
                "MetaMask가 설치되어 있지 않습니다."
            );
        }


        await window.ethereum.request({
            method: "eth_requestAccounts"
        });


        provider =
            new BrowserProvider(
                window.ethereum
            );


        signer =
            await provider.getSigner();


        const address =
            await signer.getAddress();


        const network =
            await provider.getNetwork();


        if (network.chainId !== 31337n) {
            throw new Error(
                "MetaMask를 Hardhat Local 네트워크로 변경하세요."
            );
        }


        walletAddress.textContent =
            address;


        result.textContent =
            "MetaMask 연결 성공";

    } catch (error) {

        result.textContent =
            error.message;

    }
}


async function registerEvidence() {

    try {

        if (!signer) {
            throw new Error(
                "먼저 MetaMask를 연결하세요."
            );
        }


        const evidenceId =
            document
                .getElementById("evidenceId")
                .value
                .trim();


        const fileInput =
            document
                .getElementById("evidenceFile");


        const file =
            fileInput.files[0];


        if (!evidenceId) {
            throw new Error(
                "Evidence ID를 입력하세요."
            );
        }


        if (!file) {
            throw new Error(
                "증거 파일을 선택하세요."
            );
        }


        result.textContent =
            "1. 파일 업로드 중...";


        /*
         * 1단계
         * FastAPI에 증거 파일 업로드
         */

        const formData =
            new FormData();

        formData.append(
            "file",
            file
        );


        const uploadResponse =
            await fetch(
                `${API_URL}/evidence/upload`,
                {
                    method: "POST",
                    body: formData
                }
            );


        const uploadResult =
            await uploadResponse.json();


        if (!uploadResponse.ok) {
            throw new Error(
                uploadResult.detail
                || "파일 업로드 실패"
            );
        }


        const fileHash =
            uploadResult.sha256;


        result.textContent =
            `2. SHA-256 계산 완료\n${fileHash}`;


        /*
         * 2단계
         * Smart Contract 주소 가져오기
         */

        const configResponse =
            await fetch(
                `${API_URL}/blockchain/config`
            );


        const config =
            await configResponse.json();


        if (!configResponse.ok) {
            throw new Error(
                "Contract 정보를 가져올 수 없습니다."
            );
        }


        /*
         * 3단계
         * Smart Contract 객체 생성
         */

        const contract =
            new Contract(
                config.contract_address,
                CONTRACT_ABI,
                signer
            );


        result.textContent =
            `3. MetaMask 서명을 기다리는 중...\n\nSHA-256: ${fileHash}`;


        /*
         * 4단계
         * 블록체인 Transaction 발생
         */

        const tx =
            await contract.registerEvidence(
                evidenceId,
                fileHash
            );


        result.textContent =
            `4. Transaction 전송 완료\n\nTX Hash:\n${tx.hash}`;


        /*
         * 블록에 포함될 때까지 기다림
         */

        const receipt =
            await tx.wait();


        result.textContent =
            `증거 등록 성공

Evidence ID:
${evidenceId}

SHA-256:
${fileHash}

Transaction Hash:
${tx.hash}

Block Number:
${receipt.blockNumber}`;


    } catch (error) {

        console.error(error);

        result.textContent =
            `오류: ${error.message}`;

    }
}