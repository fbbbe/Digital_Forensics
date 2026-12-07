import {
    byId, el, button, link, empty, notice, badge, value, fields, time, evidenceLink, transactionLink,
    shortAddress, evidenceTable, recentTransfers, evidenceDetail, transactionInfo, filesize,
} from "./ui.js";
import {
    api, authorized, readWallet, readBalance, connectWallet, clearWalletSession, sameAddress, ethers,
    registrySigner, waitForTransaction, errorText,
} from "./services.js";

const labels = {
    dashboard: "대시보드", evidence: "증거 목록", detail: "증거 상세", register: "증거 등록",
    transfer: "인수인계", verify: "무결성 검증", transactions: "거래 조회",
};
const number = new Intl.NumberFormat("ko-KR");
const views = [...document.querySelectorAll("[data-view]")];
const readTimeout = () => AbortSignal.timeout(8000);

let route = { page: "dashboard", key: "" };
let scope = "all";
let search = "";
let wallet = null;
let activeDetail = null;
let toastTimer;
let listRequest = 0;
let detailRequest = 0;
let dashboardRequest = 0;
let lookupRequest = 0;
let walletRequest = 0;

function showToast(message) {
    const element = byId("toast");
    element.hidden = false;
    element.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { element.hidden = true; }, 2800);
}

function retry(action) {
    return button("다시 시도", "refresh", action);
}

function loading(container, message = "기록을 불러오는 중입니다.") {
    container.replaceChildren(empty(message, null, "schedule"));
}

async function refreshNetwork() {
    const control = byId("refreshNetwork");
    if (control.disabled) return;
    control.disabled = true;
    try {
        const state = await api("/blockchain/status", { signal: readTimeout() });
        control.dataset.state = state.connected ? "connected" : "offline";
        byId("networkLabel").textContent = state.connected ? "노드 연결됨" : "노드 연결 끊김";
        byId("networkName").textContent = state.chain_id === 31337 ? "Hardhat Local" : "블록체인 네트워크";
        byId("networkBlock").textContent = state.connected
            ? `체인 ${state.chain_id} · 블록 ${number.format(state.block_number)}` : "노드 실행 상태를 확인하세요.";
    } catch {
        control.dataset.state = "offline";
        byId("networkLabel").textContent = "API 연결 끊김";
        byId("networkName").textContent = "블록체인 네트워크";
        byId("networkBlock").textContent = "증거 관리 서버를 확인하세요.";
    } finally {
        control.disabled = false;
    }
}

async function loadDashboard() {
    const request = ++dashboardRequest;
    const feedback = byId("dashboardNotice");
    const recent = byId("recentEvidence");
    const transfers = byId("recentTransfers");
    feedback.hidden = true;
    for (const id of ["evidenceCount", "transferCount", "mismatchCount"]) byId(id).textContent = "—";
    loading(recent);
    loading(transfers);
    try {
        const data = await api("/dashboard", { signal: readTimeout() });
        if (request !== dashboardRequest) return;
        byId("evidenceCount").textContent = number.format(data.evidence_count);
        byId("transferCount").textContent = number.format(data.transfer_count);
        byId("mismatchCount").textContent = number.format(data.mismatch_count);
        recent.replaceChildren(data.recent_evidence.length ? evidenceTable(data.recent_evidence, true)
            : empty("등록된 증거가 없습니다.", "첫 증거를 등록하면 여기에 표시됩니다.", "folder_open", link("#register", "증거 등록", "button button-secondary", "add")));
        transfers.replaceChildren(data.recent_transfers.length ? recentTransfers(data.recent_transfers)
            : empty("인수인계 기록이 없습니다.", null, "history"));
    } catch (error) {
        if (request !== dashboardRequest) return;
        feedback.className = "notice error";
        feedback.replaceChildren(errorText(error), retry(loadDashboard));
        feedback.hidden = false;
        recent.replaceChildren(empty("등록 증거를 불러올 수 없습니다.", null, "folder_open"));
        transfers.replaceChildren(empty("인수인계 기록을 불러올 수 없습니다.", null, "history"));
    }
}

async function loadEvidence() {
    const request = ++listRequest;
    const target = byId("evidenceList");
    const count = byId("listCount");
    count.textContent = "";
    if (scope === "mine" && !wallet) {
        target.replaceChildren(empty("지갑을 연결하세요.", "현재 지갑이 담당하는 증거를 표시합니다.", "account_balance_wallet", button("지갑 연결", null, () => handleWallet(false), "primary")));
        return;
    }
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (scope === "mine") params.set("custodian", wallet.address);
    loading(target);
    try {
        const data = await api(`/blockchain/evidence?${params}`, { signal: readTimeout() });
        if (request !== listRequest) return;
        count.textContent = `${number.format(data.items.length)}건`;
        const description = search ? "사건 번호, 증거 ID 또는 파일명을 확인하세요."
            : scope === "mine" ? "연결된 지갑으로 인수한 증거가 여기에 표시됩니다." : "증거를 등록하면 여기에 표시됩니다.";
        target.replaceChildren(data.items.length ? evidenceTable(data.items)
            : empty(search ? "검색 결과가 없습니다." : "표시할 증거가 없습니다.", description, "folder_open"));
    } catch (error) {
        if (request !== listRequest) return;
        target.replaceChildren(empty("증거 목록을 불러올 수 없습니다.", errorText(error), "error", retry(loadEvidence)));
    }
}

function paintDetailActions(record) {
    const target = byId("detailActions");
    target.replaceChildren();
    if (!record) return;
    const id = encodeURIComponent(record.evidence_id);
    target.append(link(`#verify/${id}`, "무결성 검증", "button button-secondary", "verified_user"));

    if (wallet && !sameAddress(record.current_custodian, wallet.address)) {
        byId("detailSubtitle").textContent = "현재 담당자의 지갑으로 인수인계와 원본 다운로드를 할 수 있습니다.";
        return;
    }
    byId("detailSubtitle").textContent = record.file_available ? "" : "서버에 연결된 원본 파일이 없습니다.";
    target.append(link(`#transfer/${id}`, "인수인계", "button button-secondary", "swap_horiz"));
    if (!record.file_available) return;
    target.append(button("원본 다운로드", "download", (event) => download(record, event.currentTarget), "primary"));
}

async function loadDetail(id) {
    const request = ++detailRequest;
    const target = byId("detailContent");
    if (!id) {
        target.replaceChildren(empty("증거 ID가 필요합니다.", "목록에서 증거를 선택하세요.", "folder_open", link("#evidence", "증거 목록", "button button-secondary")));
        return;
    }
    loading(target);
    try {
        const data = await api(`/evidence/${encodeURIComponent(id)}/details`, { signal: readTimeout() });
        if (request !== detailRequest || route.page !== "detail") return;
        activeDetail = data.evidence;
        byId("detailTitle").textContent = `증거 ${data.evidence.evidence_id}`;
        paintDetailActions(activeDetail);
        target.replaceChildren(evidenceDetail(data));
    } catch (error) {
        if (request !== detailRequest || route.page !== "detail") return;
        target.replaceChildren(empty("증거를 불러올 수 없습니다.", errorText(error), "error", retry(() => loadDetail(id))));
    }
}

function refreshRecords() {
    if (route.page === "dashboard") loadDashboard();
    if (route.page === "evidence") loadEvidence();
    if (route.page === "detail") loadDetail(route.key);
}

async function download(record, control) {
    if (control.disabled) return;
    control.disabled = true;
    const feedback = notice("지갑 확인과 원본 SHA-256 확인을 진행 중입니다.");
    byId("detailContent").prepend(feedback);
    try {
        const response = await authorized(`/evidence/${encodeURIComponent(record.evidence_id)}/download`, { raw: true }, wallet?.address);
        const url = URL.createObjectURL(await response.blob());
        const anchor = link(url, "");
        const filename = response.headers.get("Content-Disposition")?.split("filename*=UTF-8''")[1];
        anchor.download = filename ? decodeURIComponent(filename) : record.filename || "evidence.bin";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        feedback.remove();
        showToast("원본 파일을 다운로드했습니다.");
    } catch (error) {
        feedback.replaceWith(notice(errorText(error), "error"));
    } finally {
        control.disabled = false;
    }
}

function renderRoute({ focus = false } = {}) {
    const [candidate, encoded = ""] = location.hash.slice(1).split("/");
    let key = "";
    try { key = decodeURIComponent(encoded); } catch { /* Invalid links use the empty state. */ }
    const page = Object.hasOwn(labels, candidate) ? candidate : "dashboard";
    route = { page, key };
    activeDetail = null;
    for (const view of views) view.hidden = view.dataset.view !== page;
    for (const item of document.querySelectorAll("[data-nav]")) {
        if (item.dataset.nav === (page === "detail" ? "evidence" : page)) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    }
    byId("pageLabel").textContent = labels[page];
    document.title = `${labels[page]} | 디지털 포렌식`;
    if (page === "dashboard") loadDashboard();
    if (page === "evidence") loadEvidence();
    if (page === "detail") {
        byId("detailTitle").textContent = key ? `증거 ${key}` : "증거 상세";
        byId("detailSubtitle").textContent = "";
        paintDetailActions(null);
        loadDetail(key);
    }
    if (page === "verify" && key) byId("verifyId").value = key;
    if (page === "transfer" && key) byId("transferId").value = key;
    if (page === "transactions" && key) {
        byId("txHash").value = key;
        if (validHash(key)) lookupTransaction(key);
        else byId("transactionResult").replaceChildren(notice("올바른 트랜잭션 해시를 입력하세요.", "error"));
    }
    if (focus) {
        window.scrollTo(0, 0);
        views.find((view) => view.dataset.view === page).querySelector("h1").focus({ preventScroll: true });
        const activeNav = document.querySelector("[data-nav][aria-current]");
        if (activeNav && matchMedia("(max-width: 790px)").matches) {
            activeNav.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
    }
}

async function updateWallet() {
    const request = ++walletRequest;
    const next = await readWallet().catch(() => null);
    if (request !== walletRequest) return;
    const changed = Boolean(wallet) !== Boolean(next) || (wallet && next && !sameAddress(wallet.address, next.address));
    wallet = next;
    byId("walletLabel").textContent = wallet ? shortAddress(wallet.address) : "지갑 연결";
    byId("connectWallet").title = wallet ? "담당자 프로필" : "MetaMask 지갑 연결";
    if (changed) {
        if (byId("walletDialog").open) byId("walletDialog").close();
        if (route.page === "evidence" && scope === "mine") loadEvidence();
        if (activeDetail) paintDetailActions(activeDetail);
    }
}

async function handleWallet(openProfile) {
    const control = byId("connectWallet");
    if (control.disabled) return;
    control.disabled = true;
    try {
        await connectWallet();
        await updateWallet();
        if (openProfile && wallet) openWalletProfile();
        else if (wallet) showToast("지갑을 연결했습니다.");
    } catch (error) {
        showToast(errorText(error));
    } finally {
        control.disabled = false;
    }
}

async function openWalletProfile() {
    const dialog = byId("walletDialog");
    const { address, chainId } = wallet;
    const profile = byId("profileForm");
    const info = byId("walletDetails");
    const feedback = byId("profileResult");
    feedback.replaceChildren();
    profile.reset();
    profile.querySelector("fieldset").disabled = true;
    const rows = [
        ["지갑 주소", value(address, "지갑 주소")],
        ["지갑 네트워크", chainId === 31337 ? "Hardhat Local (31337)" : String(chainId)],
    ];
    info.replaceChildren(fields(rows));
    if (!dialog.open) dialog.showModal();
    readBalance(address).then((balance) => {
        if (dialog.open && sameAddress(address, wallet?.address) && wallet.chainId === chainId) {
            info.replaceChildren(fields([...rows, ["잔액", balance]]));
        }
    }).catch(() => {});
    try {
        const data = await api(`/profiles/${encodeURIComponent(address)}`, { signal: readTimeout() });
        if (!dialog.open || !sameAddress(address, wallet?.address)) return;
        byId("profileName").value = data.name;
        byId("profileOrganization").value = data.organization;
        profile.querySelector("fieldset").disabled = false;
    } catch (error) {
        if (dialog.open && sameAddress(address, wallet?.address)) {
            feedback.replaceChildren(notice(errorText(error), "error"), retry(openWalletProfile));
        }
    }
}

function copyClick(event) {
    const control = event.target.closest("[data-copy]");
    if (!control) return;
    if (!navigator.clipboard) {
        showToast("값을 선택해 직접 복사하세요.");
        return;
    }
    navigator.clipboard.writeText(control.dataset.copy)
        .then(() => showToast("클립보드에 복사했습니다."))
        .catch(() => showToast("복사할 수 없습니다. 값을 선택해 직접 복사하세요."));
}

function initPicker(input) {
    const picker = input.parentElement;
    const output = picker.nextElementSibling;
    const update = () => {
        const file = input.files[0];
        output.hidden = !file;
        output.querySelector(".selected-name").textContent = file ? `${file.name} · ${filesize(file.size)}` : "";
    };
    input.addEventListener("change", update);
    output.querySelector("button").addEventListener("click", () => {
        input.value = "";
        update();
        input.focus();
    });
    picker.addEventListener("dragover", (event) => {
        event.preventDefault();
        if (!input.matches(":disabled")) picker.classList.add("dragging");
    });
    picker.addEventListener("dragleave", () => picker.classList.remove("dragging"));
    picker.addEventListener("drop", (event) => {
        event.preventDefault();
        picker.classList.remove("dragging");
        if (input.matches(":disabled") || !event.dataTransfer.files.length) return;
        if (event.dataTransfer.files.length !== 1) {
            showToast("한 번에 하나의 파일을 선택하세요.");
            return;
        }
        input.files = event.dataTransfer.files;
        update();
    });
    input.form.addEventListener("reset", () => queueMicrotask(update));
}

function validId(input) {
    const id = input.value.trim();
    const valid = /^[A-Za-z0-9_-]{1,64}$/.test(id);
    input.setCustomValidity(valid ? "" : "증거 ID는 영문, 숫자, 밑줄, 하이픈으로 1~64자까지 입력하세요.");
    if (!valid) input.reportValidity();
    return valid;
}

function bindForm(formId, resultId, idleMessage, action) {
    const form = byId(formId);
    const result = byId(resultId);
    const group = form.querySelector("fieldset");
    const idInput = form.querySelector("[data-evidence-id]");
    result.replaceChildren(empty(idleMessage, null, "info"));
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (group.disabled || (idInput && !validId(idInput))) return;
        const data = new FormData(form);
        group.disabled = true;
        form.setAttribute("aria-busy", "true");
        let stage = "";
        const progress = (message, currentStage = "") => {
            stage = currentStage;
            result.replaceChildren(notice(message));
        };
        try {
            await action({ data, id: idInput?.value.trim(), result, progress, form });
        } catch (error) {
            result.replaceChildren(notice(errorText(error, stage), "error"));
        } finally {
            group.disabled = false;
            form.removeAttribute("aria-busy");
        }
    });
}

function completion(result, heading, rows, actions = []) {
    const group = el("div", "action-group");
    group.append(...actions);
    result.replaceChildren(notice(heading, "success"), fields(rows), group);
}

async function trackTransaction(tx, result) {
    const tracking = fields([["트랜잭션", transactionInfo({ transaction_hash: tx.hash })]]);
    result.replaceChildren(notice("서명했습니다. 블록체인 확정을 기다리고 있습니다."), tracking);
    try {
        return await waitForTransaction(tx);
    } catch (error) {
        result.replaceChildren(notice(errorText(error, "거래 확정"), "error"), tracking);
        return null;
    }
}

function validHash(hash) {
    return /^0x[0-9a-fA-F]{64}$/.test(hash);
}

async function lookupTransaction(hash) {
    const request = ++lookupRequest;
    const target = byId("transactionResult");
    target.replaceChildren(notice("트랜잭션을 조회하고 있습니다."));
    try {
        const tx = await api(`/blockchain/transactions/${encodeURIComponent(hash)}`, { signal: readTimeout() });
        if (request !== lookupRequest) return;
        const result = {
            confirmed: badge("처리 성공", "success"),
            failed: badge("처리 실패", "error"),
            pending: badge("처리 대기", "warning"),
        };
        const rows = fields([
            ["처리 결과", result[tx.status]], ["트랜잭션 해시", value(tx.transaction_hash, "트랜잭션 해시")],
            ["블록 번호", tx.block_number], ["보낸 주소", value(tx.from, "보낸 주소")], ["받는 주소", value(tx.to, "받는 주소")],
        ]);
        target.replaceChildren(rows);
        if (tx.status === "pending") target.append(retry(() => lookupTransaction(hash)));
    } catch (error) {
        if (request === lookupRequest) target.replaceChildren(notice(errorText(error), "error"));
    }
}

bindForm("registerForm", "registerResult", "등록하면 트랜잭션과 해시가 표시됩니다.", async ({ id, data, form, progress, result }) => {
    data.set("evidence_id", id);
    progress("MetaMask 지갑과 블록체인을 확인하고 있습니다.", "지갑 연결");
    const { address, send } = await registrySigner();
    progress("원본 저장을 위해 지갑을 확인하고 파일을 업로드합니다.", "원본 업로드");
    const uploaded = await authorized("/evidence/upload", { method: "POST", body: data }, address);
    progress("MetaMask에서 등록 트랜잭션을 승인하세요.", "등록 거래 제출");
    const tx = await send("registerEvidence", id, uploaded.sha256);
    const receipt = await trackTransaction(tx, result);
    if (!receipt) return;
    completion(result, "증거가 등록되었습니다.", [
        ["증거 ID", id], ["파일명", uploaded.filename], ["SHA-256", value(uploaded.sha256, "SHA-256 해시")],
        ["트랜잭션", transactionInfo({ transaction_hash: receipt.hash })], ["블록 번호", receipt.blockNumber],
    ], [link(evidenceLink(id), "증거 상세 보기", "button button-secondary")]);
    form.reset();
    refreshNetwork();
    refreshRecords();
});

bindForm("transferForm", "transferResult", "인수인계가 확정되면 이곳에 표시됩니다.", async ({ id, form, progress, result }) => {
    const { isAddress, getAddress, ZeroAddress } = await ethers();
    const recipient = byId("newCustodian").value.trim();
    if (!isAddress(recipient) || sameAddress(recipient, ZeroAddress)) throw new Error("새 담당자의 Ethereum 지갑 주소를 확인하세요.");
    const address = getAddress(recipient);
    progress("현재 담당자를 확인하고 있습니다.");
    const evidence = await api(`/blockchain/evidence/${encodeURIComponent(id)}`);
    if (sameAddress(address, evidence.current_custodian)) throw new Error("현재 담당자와 다른 지갑 주소를 입력하세요.");

    const prompt = byId("transferDialog");
    byId("confirmDetails").replaceChildren(fields([
        ["증거 ID", id], ["현재 담당자", value(evidence.current_custodian, "현재 담당자 주소")],
        ["새 담당자", value(address, "새 담당자 주소")],
    ]));
    prompt.returnValue = "";
    const confirmed = new Promise((resolve) => {
        prompt.addEventListener("close", () => resolve(prompt.returnValue === "confirm"), { once: true });
    });
    prompt.showModal();
    if (!await confirmed) {
        result.replaceChildren(notice("인수인계 요청을 취소했습니다."));
        return;
    }
    const current = await connectWallet();
    if (!sameAddress(current.address, evidence.current_custodian)) throw new Error("현재 담당자의 지갑으로 연결해야 인수인계할 수 있습니다.");
    const { address: signer, send } = await registrySigner();
    if (!sameAddress(signer, evidence.current_custodian)) throw new Error("인수인계 중 지갑이 변경되었습니다. 다시 시도하세요.");
    progress("MetaMask에서 인수인계 트랜잭션을 승인하세요.", "인수인계 거래 제출");
    const tx = await send("transferEvidence", id, address);
    const receipt = await trackTransaction(tx, result);
    if (!receipt) return;
    completion(result, "인수인계가 완료되었습니다.", [
        ["증거 ID", id], ["새 담당자", value(address, "새 담당자 주소")],
        ["트랜잭션", transactionInfo({ transaction_hash: receipt.hash })], ["블록 번호", receipt.blockNumber],
    ], [link(evidenceLink(id), "인수인계 이력 보기", "button button-secondary")]);
    form.reset();
    refreshNetwork();
    refreshRecords();
});

bindForm("verifyForm", "verifyResult", "검증하면 해시 일치 여부와 비교한 값을 표시합니다.", async ({ id, data, progress, result }) => {
    const endpoint = `/evidence/verify/${encodeURIComponent(id)}`;
    const recorded = byId("recordVerification").checked;
    progress(recorded ? "지갑을 확인한 뒤 파일 해시를 비교합니다." : "파일 해시를 비교하고 있습니다.");
    const options = { method: "POST", body: data };
    const verification = recorded ? await authorized(endpoint, options) : await api(endpoint, options);
    const message = verification.match ? "등록 해시와 일치합니다." : "등록 해시와 다릅니다. 선택한 파일을 확인하세요.";
    const comparison = fields([
        ["증거 ID", id], ["블록체인 SHA-256", value(verification.blockchain_hash, "블록체인 해시")],
        ["비교 파일 SHA-256", value(verification.current_hash, "비교 파일 해시")],
        ["검증자", value(verification.verifier, "검증자 주소")],
        ["검증 시간 (KST)", time(verification.verified_at)], ["이력", recorded ? "기록됨" : "기록하지 않음"],
    ]);
    const actions = el("div", "action-group", link(evidenceLink(id), "증거 상세 보기", "button button-secondary"));
    result.replaceChildren(notice(message, verification.match ? "success" : "error"), comparison, actions);
    if (recorded) refreshRecords();
});

byId("profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const group = event.currentTarget.querySelector("fieldset");
    const feedback = byId("profileResult");
    const address = wallet?.address;
    if (!address || group.disabled) return;
    const name = byId("profileName").value.trim();
    const organization = byId("profileOrganization").value.trim();
    if (!name || !organization) {
        feedback.replaceChildren(notice("이름과 소속 기관을 입력하세요.", "error"));
        return;
    }
    group.disabled = true;
    feedback.replaceChildren(notice("지갑을 확인한 뒤 프로필을 저장합니다."));
    try {
        await authorized("/profiles/me", { method: "PUT", json: { name, organization } }, address);
        feedback.replaceChildren(notice("프로필을 저장했습니다.", "success"));
        refreshRecords();
    } catch (error) {
        feedback.replaceChildren(notice(errorText(error), "error"));
    } finally {
        group.disabled = false;
    }
});

byId("transactionResult").replaceChildren(empty("해시를 입력해 거래 결과를 조회하세요.", null, "receipt_long"));
byId("transactionForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const hash = byId("txHash").value.trim();
    if (location.hash === transactionLink(hash)) lookupTransaction(hash);
    else location.hash = transactionLink(hash);
});

byId("searchForm").addEventListener("submit", (event) => {
    event.preventDefault();
    search = byId("searchEvidence").value.trim();
    loadEvidence();
});
byId("searchEvidence").addEventListener("input", (event) => {
    if (!event.target.value && search) {
        search = "";
        loadEvidence();
    }
});
for (const control of document.querySelectorAll("[data-scope]")) {
    control.addEventListener("click", () => {
        scope = control.dataset.scope;
        for (const item of document.querySelectorAll("[data-scope]")) item.setAttribute("aria-pressed", String(item === control));
        loadEvidence();
    });
}

for (const input of document.querySelectorAll("[type='file']")) initPicker(input);
for (const input of document.querySelectorAll("[data-evidence-id]")) {
    input.addEventListener("input", () => input.setCustomValidity(""));
}
byId("connectWallet").addEventListener("click", () => handleWallet(true));
byId("refreshNetwork").addEventListener("click", () => {
    refreshNetwork();
    if (route.page === "dashboard") loadDashboard();
});
document.querySelector(".skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    byId("workspace").focus();
});
document.addEventListener("click", copyClick);
window.addEventListener("hashchange", () => renderRoute({ focus: true }));

function watchWallet() {
    updateWallet();
    window.ethereum?.on?.("accountsChanged", () => {
        clearWalletSession();
        updateWallet();
    });
    window.ethereum?.on?.("chainChanged", updateWallet);
}
if (window.ethereum) watchWallet();
else window.addEventListener("ethereum#initialized", watchWallet, { once: true });

renderRoute();
refreshNetwork();
setInterval(refreshNetwork, 30000);
