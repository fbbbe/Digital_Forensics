export const byId = (id) => document.getElementById(id);

export function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined && content !== null) node.append(content);
    return node;
}

export function icon(name, className = "") {
    const node = el("span", `icon ${className}`, name);
    node.setAttribute("aria-hidden", "true");
    return node;
}

export function button(label, symbol, onClick, style = "secondary") {
    const node = el("button", `button button-${style}`);
    node.type = "button";
    if (symbol) node.append(icon(symbol));
    node.append(label);
    node.addEventListener("click", onClick);
    return node;
}

export function link(href, label, className = "text-link", symbol) {
    const node = el("a", className);
    node.href = href;
    if (symbol) node.append(icon(symbol));
    node.append(label);
    return node;
}

export const evidenceLink = (id) => `#detail/${encodeURIComponent(id)}`;
export const transactionLink = (hash) => `#transactions/${encodeURIComponent(hash)}`;
export const shortAddress = (value) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "—";

const dateFormat = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function time(timestamp) {
    if (timestamp === undefined || timestamp === null) return "—";
    const date = new Date(timestamp * 1000);
    const node = el("time", "", dateFormat.format(date));
    node.dateTime = date.toISOString();
    node.title = "한국 표준시 (KST)";
    return node;
}

export function notice(text, state = "") {
    return el("div", `notice ${state}`, text);
}

export function empty(title, message, symbol = "info", action) {
    const node = el("div", "empty");
    if (symbol) node.append(icon(symbol));
    node.append(el("strong", "", title));
    if (message) node.append(el("p", "", message));
    if (action) node.append(action);
    return node;
}

export function badge(text, state = "") {
    return el("span", `badge ${state}`, text);
}

export function value(text, label = "값") {
    if (text === null || text === undefined || text === "") return "—";
    const copy = el("button", "icon-button", icon("content_copy"));
    copy.type = "button";
    copy.dataset.copy = text;
    copy.setAttribute("aria-label", `${label} 복사`);
    copy.title = `${label} 복사`;
    const node = el("div", "copy-value");
    node.append(el("span", "mono", text), copy);
    return node;
}

export function identity(address, profile, compact = false) {
    if (!address) return "—";
    const node = el("div");
    if (profile?.name) node.append(el("span", "identity", profile.organization ? `${profile.name} · ${profile.organization}` : profile.name));
    if (compact) {
        const abbreviated = el("span", "mono table-secondary", shortAddress(address));
        abbreviated.title = address;
        node.append(abbreviated);
    } else {
        node.append(value(address, "지갑 주소"));
    }
    return node;
}

export function fields(rows) {
    const list = el("dl", "record-fields");
    for (const [label, data] of rows) {
        const row = el("div");
        row.append(el("dt", "", label), el("dd", "", data === "" || data == null ? "—" : data));
        list.append(row);
    }
    return list;
}

export function card(title, body, className = "") {
    const node = el("section", `card ${className}`);
    node.append(el("div", "card-heading", el("h2", "", title)), body);
    return node;
}

function table(label, headings, rows, wide = true) {
    const wrapper = el("div", "table-scroll");
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", label);
    const node = el("table", wide ? "wide" : "");
    node.append(el("caption", "sr-only", label));
    const head = el("tr");
    for (const label of headings) {
        const column = el("th", "", label);
        column.scope = "col";
        head.append(column);
    }
    node.append(el("thead", "", head));
    const body = el("tbody");
    for (const values of rows) {
        const row = el("tr");
        for (const data of values) row.append(el("td", "", data));
        body.append(row);
    }
    node.append(body);
    wrapper.append(node);
    return wrapper;
}

export function evidenceTable(items, compact = false) {
    const rows = items.map((item) => {
        const info = el("div", "table-primary", link(evidenceLink(item.evidence_id), item.evidence_id));
        if (item.filename) info.append(el("span", "table-secondary", item.filename));
        const date = el("span", "table-date", time(item.registered_at));
        return compact
            ? [info, item.case_number || "—", date]
            : [info, item.case_number || "—", item.evidence_type || "—", identity(item.current_custodian, item.custodian_profile, true), date];
    });
    const result = table("등록된 증거", compact
        ? ["증거 ID / 파일명", "사건 번호", "등록 시간 (KST)"]
        : ["증거 ID / 파일명", "사건 번호", "증거 유형", "현재 담당자", "등록 시간 (KST)"], rows, !compact);
    if (compact) result.classList.add("compact-evidence");
    return result;
}

export function recentTransfers(items) {
    const list = el("ul", "compact-list");
    for (const item of items) {
        const row = el("li", "", icon("swap_horiz", "list-icon"));
        const content = el("div", "", link(evidenceLink(item.evidence_id), item.evidence_id));
        const from = item.from_profile?.name || shortAddress(item.from);
        const to = item.to_profile?.name || shortAddress(item.to);
        content.append(el("p", "", `${from} → ${to}`), time(item.transferred_at));
        row.append(content);
        list.append(row);
    }
    return list;
}

export function transactionInfo(record) {
    const transaction = el("div");
    transaction.append(value(record.transaction_hash, "트랜잭션 해시"));
    transaction.append(link(transactionLink(record.transaction_hash), "거래 상세"));
    return transaction;
}

export function evidenceDetail({ evidence, history, verifications }) {
    const details = el("div");
    const basics = fields([
        ["증거 ID", evidence.evidence_id], ["파일명", evidence.filename],
        ["SHA-256", value(evidence.file_hash, "SHA-256 해시")],
        ["등록자", identity(evidence.registrant, evidence.registrant_profile)],
        ["현재 담당자", identity(evidence.current_custodian, evidence.custodian_profile)],
        ["등록 시간 (KST)", time(evidence.registered_at)],
        ["등록 트랜잭션", transactionInfo(evidence)], ["블록 번호", evidence.block_number],
    ]);
    const metadata = fields([
        ["사건 번호", evidence.case_number], ["증거 유형", evidence.evidence_type],
        ["수집 장소", evidence.collection_location], ["설명", evidence.description],
    ]);
    const cards = el("div", "details-grid");
    cards.append(card("등록 정보", el("div", "result", basics)), card("증거 메타데이터", el("div", "result", metadata)));
    details.append(cards);

    const transfers = history.length ? table("인수인계 기록", ["이전 담당자", "새 담당자", "인계 시간 (KST)", "트랜잭션"], [...history].reverse().map((item) => [
        identity(item.from, item.from_profile, true), identity(item.to, item.to_profile, true),
        time(item.transferred_at), link(transactionLink(item.transaction_hash), "거래 조회"),
    ])) : empty("인수인계 기록이 없습니다.", null, "history");
    const checks = verifications.length ? table("무결성 검증 기록", ["검증 결과", "검증자", "검증 시간 (KST)", "검증 파일 SHA-256"], verifications.map((item) => [
        badge(item.match ? "일치" : "불일치", item.match ? "success" : "error"),
        identity(item.verifier, { name: item.verifier_name, organization: item.verifier_organization }, true),
        time(item.verified_at), value(item.current_hash, "검증 파일 해시"),
    ])) : empty("기록된 검증 결과가 없습니다.", "검증할 때 이력 기록을 선택하면 여기에 표시됩니다.", "verified_user");
    details.append(card("인수인계 이력", transfers, "history-card"), card("무결성 검증 이력", checks, "history-card"));
    return details;
}

export function filesize(bytes) {
    const units = ["B", "KB", "MB", "GB", "TB"];
    const unit = bytes ? Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1) : 0;
    const format = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
    return `${format.format(bytes / 1024 ** unit)} ${units[unit]}`;
}
