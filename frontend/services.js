const API = "http://127.0.0.1:8000";
const HARDHAT_ID = 31337;
const EVIDENCE_ABI = [
    "function registerEvidence(string _evidenceId, string _fileHash)",
    "function transferEvidence(string _evidenceId, address _newCustodian)",
];

let session;
let signing;
let walletRequest;
let ethersImport;

class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

export async function api(path, { json, token, raw, ...options } = {}) {
    const headers = new Headers(options.headers);
    if (json !== undefined) headers.set("Content-Type", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let response;
    try {
        response = await fetch(API + path, {
            ...options, headers, body: json === undefined ? options.body : JSON.stringify(json),
        });
    } catch {
        throw new Error("증거 관리 서버에 연결할 수 없습니다. 서버 상태를 확인한 후 다시 시도하세요.");
    }

    if (response.ok && raw) return response;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const detail = typeof body.detail === "string" ? body.detail : "요청을 처리할 수 없습니다. 입력 내용을 확인하세요.";
        throw new ApiError(detail, response.status);
    }
    return body;
}

function ethereum() {
    if (!window.ethereum) throw new Error("이 브라우저에서 MetaMask를 사용할 수 없습니다. 지갑 확장 프로그램을 확인하세요.");
    return window.ethereum;
}

export async function readWallet() {
    if (!window.ethereum) return null;
    const wallet = window.ethereum;
    const [accounts, chainId] = await Promise.all([
        wallet.request({ method: "eth_accounts" }), wallet.request({ method: "eth_chainId" }),
    ]);
    return accounts.length ? { address: accounts[0], chainId: Number(chainId) } : null;
}

export async function readBalance(address) {
    const balance = BigInt(await ethereum().request({ method: "eth_getBalance", params: [address, "latest"] }));
    const weiPerEther = 10n ** 18n;
    const fraction = (balance % weiPerEther).toString().padStart(18, "0").replace(/0+$/, "");
    return fraction ? `${balance / weiPerEther}.${fraction} ETH` : `${balance / weiPerEther} ETH`;
}

export function clearWalletSession() {
    session = null;
}

export async function connectWallet() {
    const current = await readWallet();
    if (current) return current;
    if (!walletRequest) {
        walletRequest = (async () => {
            await ethereum().request({ method: "eth_requestAccounts" });
            const connected = await readWallet();
            if (!connected) throw new Error("MetaMask에서 사용할 계정을 연결하세요.");
            return connected;
        })().finally(() => { walletRequest = null; });
    }
    return walletRequest;
}

async function attestWallet() {
    const wallet = await connectWallet();
    if (session && sameAddress(wallet.address, session.address) && session.expires_at > Date.now() / 1000 + 5) {
        return session;
    }
    if (!signing) {
        signing = (async () => {
            const challenge = await api("/auth/challenge", { method: "POST", json: { address: wallet.address } });
            const message = "0x" + Array.from(new TextEncoder().encode(challenge.message), (byte) => byte.toString(16).padStart(2, "0")).join("");
            const signature = await ethereum().request({ method: "personal_sign", params: [message, wallet.address] });
            const next = await api("/auth/session", { method: "POST", json: { id: challenge.id, signature } });
            if (!sameAddress((await readWallet())?.address, next.address)) {
                throw new Error("본인 확인 중 지갑 계정이 변경되었습니다. 다시 시도하세요.");
            }
            session = next;
            return next;
        })().finally(() => { signing = null; });
    }
    const attested = await signing;
    if (!sameAddress(wallet.address, attested.address)) throw new Error("지갑 계정이 변경되었습니다. 다시 시도하세요.");
    return attested;
}

export async function authorized(path, options = {}, expectedAddress) {
    const current = await attestWallet();
    if (expectedAddress && !sameAddress(current.address, expectedAddress)) {
        throw new Error("작업 중 지갑 계정이 변경되었습니다. 다시 시도하세요.");
    }
    try {
        return await api(path, { ...options, token: current.token });
    } catch (error) {
        if (error.status !== 401) throw error;
        if (session === current) clearWalletSession();
        const renewed = await attestWallet();
        if (!sameAddress(renewed.address, current.address)) {
            throw new Error("작업 중 지갑 계정이 변경되었습니다. 다시 시도하세요.");
        }
        return api(path, { ...options, token: renewed.token });
    }
}

export function sameAddress(first, second) {
    return Boolean(first && second && first.toLowerCase() === second.toLowerCase());
}

export function ethers() {
    if (!ethersImport) {
        ethersImport = import("https://cdn.jsdelivr.net/npm/ethers@6.17.0/+esm").catch(() => {
            ethersImport = null;
            throw new Error("MetaMask 연결 모듈을 불러올 수 없습니다. 연결을 확인하고 다시 시도하세요.");
        });
    }
    return ethersImport;
}

export async function registrySigner() {
    const { address } = await connectWallet();
    const config = await api("/blockchain/config");
    const wallet = ethereum();
    if (Number(await wallet.request({ method: "eth_chainId" })) !== config.chain_id) {
        const chainId = `0x${config.chain_id.toString(16)}`;
        try {
            await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
        } catch (error) {
            if (error.code !== 4902 || config.chain_id !== HARDHAT_ID) throw error;
            await wallet.request({ method: "wallet_addEthereumChain", params: [{
                chainId, chainName: "Hardhat Local", rpcUrls: ["http://127.0.0.1:8545"],
                nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            }] });
        }
    }

    async function checkWallet() {
        const current = await readWallet();
        if (current?.chainId !== config.chain_id || !sameAddress(current.address, address)) {
            throw new Error("MetaMask의 연결 계정과 네트워크를 확인한 뒤 다시 시도하세요.");
        }
    }

    await checkWallet();
    if (config.genesis_hash) {
        let genesis;
        try {
            genesis = await wallet.request({ method: "eth_getBlockByNumber", params: ["0x0", false] });
        } catch (cause) {
            throw new Error("MetaMask의 RPC에 연결할 수 없습니다. Hardhat Local의 RPC 주소를 확인하세요.", { cause });
        }
        if (genesis?.hash?.toLowerCase() !== config.genesis_hash.toLowerCase()) {
            throw new Error("MetaMask와 서버가 서로 다른 블록체인에 연결되어 있습니다. Hardhat Local의 RPC 주소를 확인하세요.");
        }
    }
    if (config.chain_id === HARDHAT_ID) await api("/dev/fund", { method: "POST", json: { address } });
    const { BrowserProvider, Interface, isHexString } = await ethers();
    const abi = new Interface(EVIDENCE_ABI);

    async function send(method, ...args) {
        await checkWallet();
        const data = abi.encodeFunctionData(method, args);
        const hash = await wallet.request({
            method: "eth_sendTransaction",
            params: [{ from: address, to: config.contract_address, data }],
        });
        if (!isHexString(hash, 32)) throw new Error("MetaMask가 거래 해시를 반환하지 않았습니다. 지갑 활동 내역을 확인하세요.");
        return {
            hash,
            async wait() {
                const provider = new BrowserProvider(wallet);
                try {
                    const tx = await provider.getTransaction(hash);
                    if (tx && Number.isInteger(config.block_number)) {
                        return await tx.replaceableTransaction(config.block_number).wait(1, 120_000);
                    }
                    return await provider.waitForTransaction(hash, 1, 120_000);
                } finally {
                    provider.destroy();
                }
            },
        };
    }

    return { address, send };
}

export async function waitForTransaction(tx) {
    try {
        return await tx.wait();
    } catch (error) {
        if (error.code === "TRANSACTION_REPLACED" && !error.cancelled && error.reason === "repriced") return error.receipt;
        throw error;
    }
}

function errorDetails(error) {
    const entries = new Set([error]);
    const codes = new Set();
    const messages = [];
    for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.code != null) codes.add(String(entry.code));
        messages.push(...[entry.message, entry.reason, entry.shortMessage, entry.details, entry.data]
            .filter((item) => typeof item === "string"));
        for (const nested of [entry.error, entry.info?.error, entry.data, entry.originalError, entry.cause]) {
            if (nested && typeof nested === "object") entries.add(nested);
        }
    }
    return { codes, messages };
}

export function errorText(error, stage = "") {
    if (error instanceof ApiError || (error instanceof Error && !error.code && !error.cause)) return error.message;
    const { codes, messages } = errorDetails(error);
    const message = messages.join(" ");
    if (codes.has("-32002") || (codes.has("ACTION_REJECTED") && error.reason === "pending")) {
        return "MetaMask에서 대기 중인 요청을 확인하세요.";
    }
    if (codes.has("ACTION_REJECTED") || codes.has("4001")) return "MetaMask 요청을 취소했습니다. 필요할 때 다시 시도하세요.";
    if (codes.has("INSUFFICIENT_FUNDS") || /insufficient funds/i.test(message)) return "트랜잭션 수수료를 지불할 잔액이 부족합니다.";
    if (codes.has("TRANSACTION_REPLACED")) return "트랜잭션이 취소되었거나 다른 거래로 대체되었습니다.";
    if (codes.has("NONCE_EXPIRED") || codes.has("REPLACEMENT_UNDERPRICED") ||
        /nonce (?:is )?too (?:high|low)|nonce mismatch|expected nonce|replacement transaction underpriced/i.test(message)) {
        return "MetaMask의 거래 순번이 Hardhat의 현재 기록과 다릅니다. 해당 테스트 계정의 대기 거래를 확인하세요.";
    }
    if (message.includes("Only current custodian")) return "현재 담당자의 지갑으로만 인수인계할 수 있습니다.";
    if (message.includes("Evidence already exists")) return "이미 등록된 증거 ID입니다.";
    if (message.includes("Evidence does not exist")) return "등록되지 않은 증거입니다.";
    if (/Invalid address/i.test(message)) return "사용한 Ethereum 지갑 주소를 확인하세요.";
    if (codes.has("TIMEOUT")) return "거래 확정 응답이 지연되고 있습니다. 거래 조회에서 처리 상태를 확인하세요.";
    if (codes.has("4900") || codes.has("4901") || codes.has("NETWORK_ERROR")) {
        return "MetaMask와 네트워크의 연결이 끊겼습니다. Hardhat Local에 연결한 후 다시 시도하세요.";
    }
    if (codes.has("CALL_EXCEPTION")) return "블록체인에서 트랜잭션을 처리하지 못했습니다. 증거 상세와 거래 상태를 확인하세요.";
    const detail = [...messages].reverse().find((text) =>
        text.length <= 180 && !/^(?:could not coalesce error|internal JSON-RPC error|unknown error|missing revert data)\.?$/i.test(text)
    );
    const label = stage || "요청 처리";
    const code = [...codes].find((item) => /^-?\d+$/.test(item));
    const context = code ? ` (${code})` : "";
    if (detail) return `${label} 실패${context} — ${detail}`;
    return `${label} 실패${context}. MetaMask의 활동 내역에서 상세 오류를 확인하세요.`;
}
