import {
    BrowserProvider,
    Contract,
    formatEther,
    isAddress
} from "https://cdn.jsdelivr.net/npm/ethers@6.17.0/+esm";


const API_URL =
    "http://127.0.0.1:8000";


const HARDHAT_CHAIN_ID =
    "0x7A69"; // 31337


const ABI = [
    "function registerEvidence(string _evidenceId, string _fileHash)",
    "function transferEvidence(string _evidenceId, address _newCustodian)"
];


let provider = null;
let signer = null;
let connecting = false;


const result =
    document.getElementById("result");

const walletAddress =
    document.getElementById(
        "walletAddress"
    );

const walletBalance =
    document.getElementById(
        "walletBalance"
    );


function show(message) {

    if (
        typeof message
        === "object"
    ) {
        result.textContent =
            JSON.stringify(
                message,
                null,
                2
            );

        return;
    }

    result.textContent = message;
}


async function api(
    url,
    options = {}
) {

    const response =
        await fetch(
            url,
            options
        );

    let body;

    try {
        body =
            await response.json();
    }
    catch {
        body = {};
    }

    if (!response.ok) {

        throw new Error(
            body.detail
            || "요청 실패"
        );
    }

    return body;
}


/*
 * Hardhat Network 자동 전환
 */
async function ensureNetwork() {

    try {

        await window.ethereum.request({
            method:
                "wallet_switchEthereumChain",

            params: [{
                chainId:
                    HARDHAT_CHAIN_ID
            }]
        });

    }
    catch (error) {

        // MetaMask에 Network가 없는 경우
        if (error.code === 4902) {

            await window.ethereum.request({
                method:
                    "wallet_addEthereumChain",

                params: [{
                    chainId:
                        HARDHAT_CHAIN_ID,

                    chainName:
                        "Hardhat Local",

                    rpcUrls: [
                        "http://127.0.0.1:8545"
                    ],

                    nativeCurrency: {
                        name: "Ether",
                        symbol: "ETH",
                        decimals: 18
                    }
                }]
            });

        }
        else {
            throw error;
        }
    }
}


/*
 * MetaMask 연결
 */
async function connectWallet() {

    if (connecting) {
        return;
    }

    connecting = true;

    try {

        if (!window.ethereum) {
            throw new Error(
                "MetaMask가 설치되어 있지 않습니다."
            );
        }

        show(
            "Hardhat Local 네트워크 연결 중..."
        );

        await ensureNetwork();


        await window.ethereum.request({
            method:
                "eth_requestAccounts"
        });


        provider =
            new BrowserProvider(
                window.ethereum
            );


        signer =
            await provider.getSigner();


        const address =
            await signer.getAddress();


        /*
         * 현재 MetaMask 계정에
         * Hardhat 테스트 ETH 자동 지급
         */
        await api(
            `${API_URL}/dev/fund`,
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    address
                })
            }
        );


        const balance =
            await provider.getBalance(
                address
            );


        walletAddress.textContent =
            address;

        walletBalance.textContent =
            `${formatEther(balance)} ETH`;


        show(
            "MetaMask 연결 완료"
        );

    }
    catch (error) {

        console.error(error);

        show(
            `연결 오류:\n${error.message}`
        );

    }
    finally {

        connecting = false;
    }
}


/*
 * Contract 객체
 */
async function getContract() {

    if (!signer) {
        await connectWallet();
    }

    if (!signer) {
        throw new Error(
            "MetaMask 연결이 필요합니다."
        );
    }

    const config =
        await api(
            `${API_URL}/blockchain/config`
        );


    return new Contract(
        config.contract_address,
        ABI,
        signer
    );
}


/*
 * 증거 등록
 */
async function registerEvidence() {

    try {

        const evidenceId =
            document
                .getElementById(
                    "registerId"
                )
                .value
                .trim();


        const file =
            document
                .getElementById(
                    "registerFile"
                )
                .files[0];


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


        show(
            "1. 파일 저장 및 SHA-256 계산 중..."
        );


        const formData =
            new FormData();

        formData.append(
            "evidence_id",
            evidenceId
        );

        formData.append(
            "file",
            file
        );


        const uploaded =
            await api(
                `${API_URL}/evidence/upload`,
                {
                    method: "POST",
                    body: formData
                }
            );


        show(
            "2. MetaMask Transaction 승인 대기 중..."
        );


        const contract =
            await getContract();


        const tx =
            await contract.registerEvidence(
                evidenceId,
                uploaded.sha256
            );


        show(
            `Transaction 처리 중...\n${tx.hash}`
        );


        const receipt =
            await tx.wait();


        show({
            result:
                "증거 등록 성공",

            evidence_id:
                evidenceId,

            sha256:
                uploaded.sha256,

            transaction_hash:
                tx.hash,

            block_number:
                receipt.blockNumber
        });

    }
    catch (error) {

        console.error(error);

        show(
            `등록 실패:\n${error.message}`
        );
    }
}


/*
 * 증거 조회
 */
async function queryEvidence() {

    try {

        const id =
            document
                .getElementById(
                    "queryId"
                )
                .value
                .trim();


        if (!id) {
            throw new Error(
                "Evidence ID를 입력하세요."
            );
        }


        const data =
            await api(
                `${API_URL}/blockchain/evidence/${encodeURIComponent(id)}`
            );


        show(data);

    }
    catch (error) {

        show(
            `조회 실패:\n${error.message}`
        );
    }
}


/*
 * 인수인계
 */
async function transferEvidence() {

    try {

        const evidenceId =
            document
                .getElementById(
                    "transferId"
                )
                .value
                .trim();


        const newCustodian =
            document
                .getElementById(
                    "newCustodian"
                )
                .value
                .trim();


        if (!evidenceId) {
            throw new Error(
                "Evidence ID를 입력하세요."
            );
        }


        if (!isAddress(
            newCustodian
        )) {
            throw new Error(
                "새 담당자의 Ethereum Address가 올바르지 않습니다."
            );
        }


        const contract =
            await getContract();


        show(
            "MetaMask 인수인계 Transaction 승인 대기 중..."
        );


        const tx =
            await contract.transferEvidence(
                evidenceId,
                newCustodian
            );


        const receipt =
            await tx.wait();


        show({
            result:
                "인수인계 성공",

            evidence_id:
                evidenceId,

            new_custodian:
                newCustodian,

            transaction_hash:
                tx.hash,

            block_number:
                receipt.blockNumber
        });

    }
    catch (error) {

        console.error(error);

        show(
            `인수인계 실패:\n${error.message}`
        );
    }
}


/*
 * 인수인계 이력
 */
async function getHistory() {

    try {

        const id =
            document
                .getElementById(
                    "queryId"
                )
                .value
                .trim();


        if (!id) {
            throw new Error(
                "Evidence ID를 입력하세요."
            );
        }


        const data =
            await api(
                `${API_URL}/blockchain/evidence/${encodeURIComponent(id)}/history`
            );


        show(data);

    }
    catch (error) {

        show(
            `이력 조회 실패:\n${error.message}`
        );
    }
}


/*
 * 파일 무결성 검증
 */
async function verifyEvidence() {

    try {

        const id =
            document
                .getElementById(
                    "verifyId"
                )
                .value
                .trim();


        const file =
            document
                .getElementById(
                    "verifyFile"
                )
                .files[0];


        if (!id) {
            throw new Error(
                "Evidence ID를 입력하세요."
            );
        }


        if (!file) {
            throw new Error(
                "검증할 파일을 선택하세요."
            );
        }


        const formData =
            new FormData();

        formData.append(
            "file",
            file
        );


        const data =
            await api(
                `${API_URL}/evidence/verify/${encodeURIComponent(id)}`,
                {
                    method: "POST",
                    body: formData
                }
            );


        if (data.match) {

            show({
                result:
                    "무결성 정상",

                evidence_id:
                    id,

                blockchain_hash:
                    data.blockchain_hash,

                current_hash:
                    data.current_hash,

                match:
                    true
            });

        }
        else {

            show({
                result:
                    "파일 변조 감지",

                evidence_id:
                    id,

                blockchain_hash:
                    data.blockchain_hash,

                current_hash:
                    data.current_hash,

                match:
                    false
            });
        }

    }
    catch (error) {

        show(
            `검증 실패:\n${error.message}`
        );
    }
}


document
    .getElementById(
        "connectWallet"
    )
    .addEventListener(
        "click",
        connectWallet
    );


document
    .getElementById(
        "registerButton"
    )
    .addEventListener(
        "click",
        registerEvidence
    );


document
    .getElementById(
        "queryButton"
    )
    .addEventListener(
        "click",
        queryEvidence
    );


document
    .getElementById(
        "transferButton"
    )
    .addEventListener(
        "click",
        transferEvidence
    );


document
    .getElementById(
        "historyButton"
    )
    .addEventListener(
        "click",
        getHistory
    );


document
    .getElementById(
        "verifyButton"
    )
    .addEventListener(
        "click",
        verifyEvidence
    );


if (window.ethereum) {

    window.ethereum.on(
        "accountsChanged",
        () => location.reload()
    );

    window.ethereum.on(
        "chainChanged",
        () => location.reload()
    );
}