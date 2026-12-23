// Law Downloader Gemini - Popup Controller (v0.4.1)
// รองรับการบันทึก/เรียกคืนข้อมูลแยกตามบริบทหน้าเว็บ สถานะดาวน์โหลดรายเอกสาร
// ประวัติการดาวน์โหลด และการแสดงผลแบบจัดกลุ่มคดีสำหรับศาลปกครอง

const CONTEXTS_STORAGE_KEY = "ld_contexts_v1";
const MAX_SAVED_CONTEXTS = 20;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

const contextUtils = globalThis.__LAW_DOWNLOADER_CONTEXT__;

// UI references
const appVersion = document.getElementById("app-version");
const historyToggleButton = document.getElementById("history-toggle-button");
const otherQueueBanner = document.getElementById("other-queue-banner");
const otherQueueText = document.getElementById("other-queue-text");
const mainView = document.getElementById("main-view");
const historyPanel = document.getElementById("history-panel");
const historyCloseButton = document.getElementById("history-close-button");
const historyActiveSection = document.getElementById("history-active-section");
const historyActiveList = document.getElementById("history-active-list");
const historyList = document.getElementById("history-list");
const historyEmpty = document.getElementById("history-empty");

const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const siteAdapter = document.getElementById("site-adapter");
const scanButton = document.getElementById("scan-button");
const scanButtonText = document.getElementById("scan-button-text");
const scanMeta = document.getElementById("scan-meta");

const statusBanner = document.getElementById("status-banner");
const statusText = document.getElementById("status-text");
const redownloadButton = document.getElementById("redownload-button");

const queueCard = document.getElementById("queue-card");
const queueTitle = document.getElementById("queue-title");
const queueProgressText = document.getElementById("queue-progress-text");
const progressTrack = document.getElementById("progress-track");
const progressFill = document.getElementById("progress-fill");
const queuePending = document.getElementById("queue-pending");
const queueCompleted = document.getElementById("queue-completed");
const queueFailed = document.getElementById("queue-failed");
const queueCurrent = document.getElementById("queue-current");
const queueFailedDetails = document.getElementById("queue-failed-details");
const queueFailedSummaryCount = document.getElementById("queue-failed-summary-count");
const queueFailedList = document.getElementById("queue-failed-list");
const cancelQueueButton = document.getElementById("cancel-queue-button");
const retryFailedButton = document.getElementById("retry-failed-button");
const clearQueueButton = document.getElementById("clear-queue-button");

const controlsPanel = document.getElementById("controls-panel");
const searchInput = document.getElementById("search-input");
const tabAll = document.getElementById("tab-all");
const tabSelected = document.getElementById("tab-selected");
const tabAllCount = document.getElementById("tab-all-count");
const tabSelectedCount = document.getElementById("tab-selected-count");
const selectVisibleButton = document.getElementById("select-visible-button");
const clearSelectionButton = document.getElementById("clear-selection-button");
const filterSummary = document.getElementById("filter-summary");
const selectedSummary = document.getElementById("selected-summary");
const documentList = document.getElementById("document-list");

const downloadBar = document.getElementById("download-bar");
const downloadButton = document.getElementById("download-button");
const downloadButtonText = document.getElementById("download-button-text");

// Popup state (scoped strictly to the active tab's contextKey)
const state = {
  contextKey: "",
  pageUrl: "",
  origin: "",
  siteName: "",
  adapterId: "default",
  adapterName: "",
  scannedAt: null,
  resultFingerprint: "",
  documents: [],
  selectedIds: new Set(),
  searchQuery: "",
  viewMode: "all",
  historyOpen: false,
  urlStatusMap: {},
  otherActiveQueues: [],
  queue: {
    status: "idle",
    total: 0,
    pending: 0,
    downloading: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    finishedCount: 0,
    currentTitle: "",
    failedItems: []
  }
};

// Reusable SVG icon template for external open link
const openIconTemplate = document.createElement("span");
openIconTemplate.innerHTML =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />' +
  '<polyline points="15 3 21 3 21 9" />' +
  '<line x1="10" y1="14" x2="21" y2="3" />' +
  "</svg>";

let saveDebounceTimer = null;

function loadVersion() {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
    appVersion.textContent = chrome.runtime.getManifest().version;
  }
}

function buildContextKey(rawUrl) {
  if (contextUtils && typeof contextUtils.buildContextKey === "function") {
    return contextUtils.buildContextKey(rawUrl);
  }
  return String(rawUrl || "").split("#")[0];
}

function buildResultFingerprint(docs) {
  if (contextUtils && typeof contextUtils.buildResultFingerprint === "function") {
    return contextUtils.buildResultFingerprint(docs);
  }
  return String(Array.isArray(docs) ? docs.length : 0);
}

function formatTimeShort(timestamp) {
  if (!timestamp) {
    return "";
  }
  try {
    const d = new Date(timestamp);
    return d.toLocaleString("th-TH", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (_err) {
    return "";
  }
}

function showStatus(text, type = "info", showRedownload = false) {
  if (!text) {
    statusBanner.hidden = true;
    redownloadButton.hidden = true;
    return;
  }
  statusText.textContent = text;
  statusBanner.className = `status-banner status-${type}`;
  redownloadButton.hidden = !showRedownload;
  statusBanner.hidden = false;
}

function setScanningState(isScanning) {
  scanButton.disabled = isScanning;
  scanButton.classList.toggle("is-scanning", isScanning);
  scanButtonText.textContent = isScanning ? "กำลังสแกน..." : "สแกน";
}

function updateSiteInfo(title, url, adapterName) {
  siteTitle.textContent = title || "ไม่ทราบชื่อหน้าเว็บ";
  siteTitle.title = title || "";
  siteUrl.textContent = url || "";
  siteUrl.title = url || "";

  if (adapterName) {
    siteAdapter.textContent = adapterName;
    siteAdapter.hidden = false;
  } else {
    siteAdapter.hidden = true;
  }
}

function updateScanMeta() {
  if (state.scannedAt && state.documents.length > 0) {
    scanMeta.textContent = `สแกนเมื่อ ${formatTimeShort(state.scannedAt)} · กด “สแกน” เพื่ออัปเดต`;
    scanMeta.hidden = false;
  } else {
    scanMeta.hidden = true;
  }
}

function isRestrictedUrl(rawUrl) {
  if (!rawUrl) {
    return true;
  }
  const lower = rawUrl.toLowerCase();
  const restrictedPrefixes = [
    "chrome://",
    "chrome-extension://",
    "edge://",
    "about:",
    "view-source:",
    "devtools://",
    "https://chrome.google.com/webstore",
    "https://chromewebstore.google.com"
  ];
  return restrictedPrefixes.some((prefix) => lower.startsWith(prefix));
}

function isSafeDocumentUrl(rawUrl) {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(rawUrl).protocol);
  } catch (_err) {
    return false;
  }
}

function isHttpUrl(rawUrl) {
  try {
    const protocol = new URL(rawUrl).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch (_err) {
    return false;
  }
}

function isDirectPdfUrl(rawUrl) {
  try {
    return new URL(rawUrl).pathname.toLowerCase().endsWith(".pdf");
  } catch (_err) {
    return false;
  }
}

function getFilenameFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const lastSegment = segments[segments.length - 1] || "";
    return decodeURIComponent(lastSegment) || parsed.hostname || "เอกสาร PDF";
  } catch (_err) {
    return "เอกสาร PDF";
  }
}

// รวมข้อความสำหรับค้นหา (ชื่อเอกสาร, เลขคดี, ชื่อศาล, เรื่อง, ประเภทเอกสาร)
function buildSearchText(doc) {
  return [
    doc.title,
    doc.docType,
    doc.court,
    doc.caseType,
    doc.blackCaseNo,
    doc.redCaseNo,
    doc.caseSubject
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function normalizeDocuments(rawDocs) {
  const uniqueMap = new Map();
  let orderIndex = 0;

  rawDocs.forEach((raw) => {
    if (!raw || !raw.url || !isSafeDocumentUrl(raw.url)) {
      return;
    }
    const parsed = new URL(raw.url);
    parsed.hash = "";
    const id = parsed.href;
    if (uniqueMap.has(id)) {
      return;
    }

    const title = String(raw.title || getFilenameFromUrl(id)).trim() || "เอกสาร PDF";
    const normalized = {
      id,
      order: orderIndex,
      title,
      url: id,
      fileType: raw.fileType || "PDF",
      source: raw.source || "link",
      siteId: raw.siteId || "default",
      category: raw.category ?? null,
      subCategory: raw.subCategory ?? null,
      publishedDate: raw.publishedDate ?? null,
      issue: raw.issue ?? null,
      court: raw.court ?? null,
      caseType: raw.caseType ?? null,
      blackCaseNo: raw.blackCaseNo ?? null,
      redCaseNo: raw.redCaseNo ?? null,
      caseSubject: raw.caseSubject ?? null,
      docType: raw.docType ?? null,
      fileSize: raw.fileSize ?? null,
      groupKey: raw.groupKey ?? null,
      suggestedFilename: raw.suggestedFilename ?? null,
      metadata: raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {}
    };
    normalized.searchText = buildSearchText(normalized);

    uniqueMap.set(id, normalized);
    orderIndex += 1;
  });

  return Array.from(uniqueMap.values());
}

// =====================================
// Persistent Scan Context (chrome.storage.local)
// =====================================
async function loadContextFromStorage(contextKey) {
  try {
    const stored = await chrome.storage.local.get(CONTEXTS_STORAGE_KEY);
    const map = stored && stored[CONTEXTS_STORAGE_KEY];
    if (map && typeof map === "object" && map[contextKey]) {
      return map[contextKey];
    }
  } catch (_err) {
    // ข้ามหากอ่าน storage ไม่ได้
  }
  return null;
}

function pruneContextsMap(map) {
  const entries = Object.entries(map);
  if (entries.length <= MAX_SAVED_CONTEXTS) {
    return map;
  }
  entries.sort((a, b) => (b[1].updatedAt || b[1].scannedAt || 0) - (a[1].updatedAt || a[1].scannedAt || 0));
  const next = {};
  entries.slice(0, MAX_SAVED_CONTEXTS).forEach(([k, v]) => {
    next[k] = v;
  });
  return next;
}

async function saveCurrentContextNow() {
  if (!state.contextKey || state.documents.length === 0) {
    return;
  }
  try {
    const stored = await chrome.storage.local.get(CONTEXTS_STORAGE_KEY);
    const map =
      stored && stored[CONTEXTS_STORAGE_KEY] && typeof stored[CONTEXTS_STORAGE_KEY] === "object"
        ? { ...stored[CONTEXTS_STORAGE_KEY] }
        : {};

    map[state.contextKey] = {
      contextKey: state.contextKey,
      pageUrl: state.pageUrl,
      origin: state.origin,
      siteName: state.siteName,
      adapterId: state.adapterId,
      adapterName: state.adapterName,
      scannedAt: state.scannedAt || Date.now(),
      updatedAt: Date.now(),
      resultFingerprint: state.resultFingerprint,
      documents: state.documents.map(({ searchText, ...rest }) => rest),
      selectedIds: Array.from(state.selectedIds),
      searchQuery: state.searchQuery,
      viewMode: state.viewMode
    };

    await chrome.storage.local.set({ [CONTEXTS_STORAGE_KEY]: pruneContextsMap(map) });
  } catch (_err) {
    // ไม่ให้การบันทึก storage ขัดขวางการทำงานหลัก
  }
}

function scheduleSaveContext() {
  if (saveDebounceTimer !== null) {
    clearTimeout(saveDebounceTimer);
  }
  saveDebounceTimer = setTimeout(() => {
    saveDebounceTimer = null;
    saveCurrentContextNow();
  }, 150);
}

// =====================================
// Filtering, Sorting & Rendering
// =====================================
function getFilteredAndSortedDocuments() {
  const query = state.searchQuery.trim().toLowerCase();

  const filtered = state.documents.filter((doc) => {
    if (state.viewMode === "selected" && !state.selectedIds.has(doc.id)) {
      return false;
    }
    if (query && !doc.searchText.includes(query)) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const aSel = state.selectedIds.has(a.id) ? 0 : 1;
    const bSel = state.selectedIds.has(b.id) ? 0 : 1;
    if (aSel !== bSel) {
      return aSel - bSel;
    }
    return a.order - b.order;
  });

  return filtered;
}

function getDocumentStatusInfo(url) {
  const entry = state.urlStatusMap && state.urlStatusMap[url];
  if (!entry || !entry.status) {
    return null;
  }

  if (entry.status === "complete") {
    if (entry.fileExists === false) {
      return { className: "doc-status-history", symbol: "✓", label: "เคยดาวน์โหลดแล้ว" };
    }
    return { className: "doc-status-complete", symbol: "✓", label: "ดาวน์โหลดสำเร็จ" };
  }
  if (entry.status === "downloading") {
    return { className: "doc-status-downloading", symbol: "↓", label: "กำลังดาวน์โหลด" };
  }
  if (entry.status === "pending") {
    return { className: "doc-status-pending", symbol: "…", label: "รอดาวน์โหลด" };
  }
  if (entry.status === "failed") {
    return {
      className: "doc-status-failed",
      symbol: "!",
      label: entry.error ? `ดาวน์โหลดไม่สำเร็จ: ${entry.error}` : "ดาวน์โหลดไม่สำเร็จ"
    };
  }
  if (entry.status === "cancelled") {
    return { className: "doc-status-cancelled", symbol: "−", label: "ยกเลิกแล้ว" };
  }
  return null;
}

function updateCountersAndControls(visibleDocs) {
  const total = state.documents.length;
  const selectedTotal = state.selectedIds.size;
  const visibleTotal = visibleDocs.length;
  const hasDocs = total > 0;
  const isQueueRunning = state.queue && state.queue.status === "running";

  controlsPanel.hidden = !hasDocs;
  downloadBar.hidden = !hasDocs || state.historyOpen;

  tabAllCount.textContent = String(total);
  tabSelectedCount.textContent = String(selectedTotal);
  tabAll.classList.toggle("is-active", state.viewMode === "all");
  tabSelected.classList.toggle("is-active", state.viewMode === "selected");
  tabAll.setAttribute("aria-selected", String(state.viewMode === "all"));
  tabSelected.setAttribute("aria-selected", String(state.viewMode === "selected"));

  selectVisibleButton.disabled = visibleTotal === 0;
  clearSelectionButton.disabled = selectedTotal === 0;
  selectedSummary.textContent = `เลือกแล้ว ${selectedTotal} รายการ`;

  const isFiltered = state.searchQuery.trim().length > 0 || state.viewMode === "selected";
  filterSummary.textContent = isFiltered ? `แสดง ${visibleTotal} จาก ${total} รายการ` : `${total} รายการ`;

  if (isQueueRunning) {
    downloadButton.disabled = true;
    downloadButtonText.textContent = "กำลังดาวน์โหลดคิวของหน้านี้...";
  } else {
    downloadButton.disabled = selectedTotal === 0;
    downloadButtonText.textContent = `ดาวน์โหลดที่เลือก (${selectedTotal} ไฟล์)`;
  }
}

function renderEmptyState(title, hint) {
  documentList.classList.remove("has-items");
  documentList.replaceChildren();

  const wrapper = document.createElement("div");
  wrapper.className = "empty-state";

  const iconWrap = document.createElement("div");
  iconWrap.className = "empty-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  iconWrap.innerHTML =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />' +
    '<path d="M14 2v6h6" />' +
    '<path d="M8 13h8" />' +
    '<path d="M8 17h5" />' +
    "</svg>";

  const titleEl = document.createElement("p");
  titleEl.className = "empty-title";
  titleEl.textContent = title;

  const hintEl = document.createElement("p");
  hintEl.className = "empty-hint";
  hintEl.textContent = hint;

  wrapper.append(iconWrap, titleEl, hintEl);
  documentList.appendChild(wrapper);
}

function createDocumentRow(doc, insideCaseGroup) {
  const isSelected = state.selectedIds.has(doc.id);
  const row = document.createElement("div");
  row.className = isSelected ? "doc-item is-selected" : "doc-item";
  row.setAttribute("role", "listitem");

  const label = document.createElement("label");
  label.className = "doc-checkbox-wrap";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "doc-checkbox";
  checkbox.checked = isSelected;
  checkbox.dataset.docId = doc.id;
  checkbox.setAttribute("aria-label", `เลือกเอกสาร ${doc.title}`);

  const content = document.createElement("div");
  content.className = "doc-content";

  const titleRow = document.createElement("div");
  titleRow.className = "doc-title-row";

  const badge = document.createElement("span");
  badge.className = "doc-badge";
  badge.textContent = doc.fileType;

  const titleEl = document.createElement("span");
  titleEl.className = "doc-title";
  titleEl.textContent = insideCaseGroup
    ? [doc.docType || doc.title, doc.fileSize].filter(Boolean).join(" · ")
    : doc.title;
  titleEl.title = doc.title;

  titleRow.append(badge, titleEl);
  content.appendChild(titleRow);

  if (!insideCaseGroup) {
    const subEl = document.createElement("span");
    subEl.className = "doc-sub";
    subEl.textContent = doc.fileSize ? `${doc.fileSize}` : getFilenameFromUrl(doc.url);
    subEl.title = doc.url;
    content.appendChild(subEl);
  }

  label.append(checkbox, content);
  row.appendChild(label);

  const statusInfo = getDocumentStatusInfo(doc.url);
  if (statusInfo) {
    const statusIcon = document.createElement("span");
    statusIcon.className = `doc-status-icon ${statusInfo.className}`;
    statusIcon.textContent = statusInfo.symbol;
    statusIcon.title = statusInfo.label;
    statusIcon.setAttribute("aria-label", statusInfo.label);
    row.appendChild(statusIcon);
  }

  const openLink = document.createElement("a");
  openLink.className = "doc-open-link";
  openLink.href = doc.url;
  openLink.target = "_blank";
  openLink.rel = "noopener noreferrer";
  openLink.title = `เปิดดูเอกสารต้นฉบับในแท็บใหม่\n${doc.url}`;
  openLink.setAttribute("aria-label", `เปิดดู ${doc.title}`);
  openLink.appendChild(openIconTemplate.firstChild.cloneNode(true));

  row.appendChild(openLink);
  return row;
}

function renderGroupedByCase(visibleDocs) {
  const groupsMap = new Map();

  visibleDocs.forEach((doc) => {
    const key = doc.groupKey || `__ungrouped__:${doc.id}`;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        key,
        isCase: Boolean(doc.groupKey),
        sample: doc,
        docs: [],
        firstOrder: doc.order,
        hasSelected: false
      });
    }
    const g = groupsMap.get(key);
    g.docs.push(doc);
    if (state.selectedIds.has(doc.id)) {
      g.hasSelected = true;
    }
    if (doc.order < g.firstOrder) {
      g.firstOrder = doc.order;
    }
  });

  const groups = Array.from(groupsMap.values());
  groups.sort((a, b) => {
    const aSel = a.hasSelected ? 0 : 1;
    const bSel = b.hasSelected ? 0 : 1;
    if (aSel !== bSel) {
      return aSel - bSel;
    }
    return a.firstOrder - b.firstOrder;
  });

  const fragment = document.createDocumentFragment();
  groups.forEach((group) => {
    if (!group.isCase) {
      fragment.appendChild(createDocumentRow(group.docs[0], false));
      return;
    }

    const sample = group.sample;
    const allSelected = group.docs.every((d) => state.selectedIds.has(d.id));
    const someSelected = group.docs.some((d) => state.selectedIds.has(d.id));

    const wrapper = document.createElement("div");
    wrapper.className = "case-group";

    const header = document.createElement("label");
    header.className = allSelected ? "case-header is-selected" : "case-header";

    const groupCb = document.createElement("input");
    groupCb.type = "checkbox";
    groupCb.className = "doc-checkbox case-checkbox";
    groupCb.checked = allSelected;
    groupCb.indeterminate = !allSelected && someSelected;
    groupCb.dataset.caseIds = JSON.stringify(group.docs.map((d) => d.id));
    groupCb.setAttribute("aria-label", "เลือกเอกสารทั้งหมดในคดีนี้");

    const meta = document.createElement("div");
    meta.className = "case-header-meta";

    const title = document.createElement("p");
    title.className = "case-title";
    title.textContent = sample.redCaseNo
      ? `คดีแดง ${sample.redCaseNo}`
      : `คดีดำ ${sample.blackCaseNo}`;

    const subtitleParts = [];
    if (sample.redCaseNo && sample.blackCaseNo) {
      subtitleParts.push(`คดีดำ ${sample.blackCaseNo}`);
    }
    if (sample.court) {
      subtitleParts.push(sample.court);
    }
    if (sample.caseType) {
      subtitleParts.push(sample.caseType);
    }

    meta.appendChild(title);
    if (subtitleParts.length > 0) {
      const sub = document.createElement("p");
      sub.className = "case-subtitle";
      sub.textContent = subtitleParts.join(" · ");
      sub.title = subtitleParts.join(" · ");
      meta.appendChild(sub);
    }

    header.append(groupCb, meta);

    const children = document.createElement("div");
    children.className = "case-children";
    group.docs.forEach((doc) => {
      children.appendChild(createDocumentRow(doc, true));
    });

    wrapper.append(header, children);
    fragment.appendChild(wrapper);
  });

  documentList.replaceChildren(fragment);
}

function renderCurrentView() {
  const visibleDocs = getFilteredAndSortedDocuments();
  updateCountersAndControls(visibleDocs);
  updateScanMeta();

  if (state.documents.length === 0) {
    return;
  }

  if (visibleDocs.length === 0) {
    if (state.viewMode === "selected" && state.selectedIds.size === 0) {
      renderEmptyState(
        "ยังไม่มีเอกสารที่เลือก",
        "สลับไปแท็บ “ทั้งหมด” แล้วติ๊กเลือกเอกสารที่ต้องการ"
      );
      return;
    }
    renderEmptyState(
      "ไม่พบเอกสารที่ตรงกับคำค้นหา",
      "ลองเปลี่ยนหรือล้างคำค้นหาเพื่อดูรายการทั้งหมด"
    );
    return;
  }

  documentList.classList.add("has-items");

  const hasCaseGroups = visibleDocs.some((doc) => Boolean(doc.groupKey));
  if (hasCaseGroups) {
    renderGroupedByCase(visibleDocs);
    return;
  }

  const fragment = document.createDocumentFragment();
  visibleDocs.forEach((doc) => {
    fragment.appendChild(createDocumentRow(doc, false));
  });
  documentList.replaceChildren(fragment);
}

// =====================================
// Background Queue & History UI
// =====================================
function renderOtherActiveQueues(otherQueues) {
  state.otherActiveQueues = Array.isArray(otherQueues) ? otherQueues : [];
  if (state.otherActiveQueues.length === 0) {
    otherQueueBanner.hidden = true;
    return;
  }
  const first = state.otherActiveQueues[0];
  otherQueueText.textContent = `มีคิวอื่นกำลังดาวน์โหลด (${first.finishedCount}/${first.total}) · ดูประวัติ`;
  otherQueueBanner.hidden = false;
}

function renderQueueState(queueState) {
  if (!queueState) {
    return;
  }
  state.queue = queueState;
  const { status, total, pending, downloading, completed, failed, cancelled, finishedCount, currentTitle, failedItems } = queueState;

  if (status === "idle" || total === 0) {
    queueCard.hidden = true;
    updateCountersAndControls(getFilteredAndSortedDocuments());
    return;
  }

  queueCard.hidden = false;
  queueCard.classList.toggle("is-complete", status === "completed" && failed === 0);
  queueCard.classList.toggle("is-cancelled", status === "cancelled");

  const percent = total > 0 ? Math.min(100, Math.round((finishedCount / total) * 100)) : 0;
  progressFill.style.width = `${percent}%`;
  progressTrack.setAttribute("aria-valuenow", String(percent));
  queueProgressText.textContent = `${finishedCount} / ${total}`;

  queuePending.textContent = String(pending + downloading);
  queueCompleted.textContent = String(completed);
  queueFailed.textContent = String(failed);

  if (status === "running") {
    queueTitle.textContent = "กำลังดาวน์โหลด...";
    queueCurrent.textContent = currentTitle ? `ไฟล์ปัจจุบัน: ${currentTitle}` : "กำลังเตรียมไฟล์ถัดไป...";
    queueCurrent.hidden = false;
    cancelQueueButton.hidden = false;
    retryFailedButton.hidden = true;
    clearQueueButton.hidden = true;
  } else if (status === "completed") {
    queueTitle.textContent =
      failed === 0
        ? `ดาวน์โหลดเสร็จสิ้น (${completed} ไฟล์)`
        : `เสร็จสิ้น — สำเร็จ ${completed}, ล้มเหลว ${failed}`;
    queueCurrent.hidden = true;
    cancelQueueButton.hidden = true;
    retryFailedButton.hidden = failed === 0;
    clearQueueButton.hidden = false;
  } else if (status === "cancelled") {
    queueTitle.textContent = `ยกเลิกคิวแล้ว (สำเร็จ ${completed}, ยกเลิก ${cancelled})`;
    queueCurrent.hidden = true;
    cancelQueueButton.hidden = true;
    retryFailedButton.hidden = failed === 0;
    clearQueueButton.hidden = false;
  }

  const safeFailed = Array.isArray(failedItems) ? failedItems : [];
  if (safeFailed.length > 0) {
    queueFailedDetails.hidden = false;
    queueFailedSummaryCount.textContent = String(safeFailed.length);
    const frag = document.createDocumentFragment();
    safeFailed.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `${item.title} — ${item.error}`;
      frag.appendChild(li);
    });
    queueFailedList.replaceChildren(frag);
  } else {
    queueFailedDetails.hidden = true;
    queueFailedDetails.open = false;
    queueFailedList.replaceChildren();
  }

  updateCountersAndControls(getFilteredAndSortedDocuments());
}

async function sendBackgroundMessage(payload) {
  if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
    return { ok: false, error: "ไม่สามารถติดต่อระบบเบื้องหลังได้" };
  }
  try {
    return await chrome.runtime.sendMessage(payload);
  } catch (_err) {
    return { ok: false, error: "ไม่สามารถติดต่อระบบเบื้องหลังได้" };
  }
}

async function syncContextStateFromBackground() {
  if (!state.contextKey) {
    return;
  }
  const response = await sendBackgroundMessage({
    type: "GET_CONTEXT_STATE",
    contextKey: state.contextKey
  });
  if (!response || !response.ok) {
    return;
  }
  state.urlStatusMap = response.urlStatusMap || {};
  renderOtherActiveQueues(response.otherActiveQueues);
  renderQueueState(response.queueState);
  renderCurrentView();
}

function getHistoryBadgeInfo(entry) {
  if (entry.status === "complete") {
    if (entry.fileExists === true) {
      return { text: "สำเร็จ", cls: "doc-status-complete" };
    }
    return { text: "เคยดาวน์โหลดแล้ว", cls: "doc-status-history" };
  }
  if (entry.status === "downloading") {
    return { text: "กำลังโหลด", cls: "doc-status-downloading" };
  }
  if (entry.status === "pending") {
    return { text: "รอดาวน์โหลด", cls: "doc-status-pending" };
  }
  if (entry.status === "failed") {
    return { text: "ล้มเหลว", cls: "doc-status-failed" };
  }
  return { text: "ยกเลิก", cls: "doc-status-cancelled" };
}

async function openHistoryPanel() {
  state.historyOpen = true;
  mainView.hidden = true;
  downloadBar.hidden = true;
  historyPanel.hidden = false;
  historyToggleButton.classList.add("is-active");

  historyList.replaceChildren();
  historyEmpty.hidden = true;

  const response = await sendBackgroundMessage({ type: "GET_HISTORY" });
  if (!response || !response.ok) {
    historyEmpty.textContent = "ไม่สามารถโหลดประวัติได้";
    historyEmpty.hidden = false;
    return;
  }

  const activeQueues = Array.isArray(response.activeQueues) ? response.activeQueues : [];
  if (activeQueues.length > 0) {
    historyActiveSection.hidden = false;
    const frag = document.createDocumentFragment();
    activeQueues.forEach((q) => {
      const li = document.createElement("li");
      li.className = "history-item";
      const top = document.createElement("div");
      top.className = "history-item-top";
      const title = document.createElement("span");
      title.className = "history-item-title";
      title.textContent = q.siteName || q.contextKey;
      const badge = document.createElement("span");
      badge.className = "history-badge doc-status-downloading";
      badge.textContent = `${q.finishedCount}/${q.total}`;
      top.append(title, badge);
      li.appendChild(top);
      frag.appendChild(li);
    });
    historyActiveList.replaceChildren(frag);
  } else {
    historyActiveSection.hidden = true;
  }

  const items = Array.isArray(response.history) ? response.history : [];
  if (items.length === 0) {
    historyEmpty.textContent = "ยังไม่มีประวัติการดาวน์โหลด";
    historyEmpty.hidden = false;
    return;
  }

  const frag = document.createDocumentFragment();
  items.forEach((entry) => {
    const li = document.createElement("li");
    li.className = "history-item";

    const top = document.createElement("div");
    top.className = "history-item-top";

    const title = document.createElement("span");
    title.className = "history-item-title";
    title.textContent = entry.title || entry.url;
    title.title = entry.url;

    const info = getHistoryBadgeInfo(entry);
    const badge = document.createElement("span");
    badge.className = `history-badge ${info.cls}`;
    badge.textContent = info.text;

    top.append(title, badge);

    const meta = document.createElement("span");
    meta.className = "history-item-meta";
    const parts = [];
    if (entry.sourceSiteName) {
      parts.push(entry.sourceSiteName);
    }
    if (entry.filename) {
      parts.push(entry.filename.replace(/^Law Downloader\//, ""));
    }
    if (entry.downloadedAt) {
      parts.push(formatTimeShort(entry.downloadedAt));
    }
    meta.textContent = parts.join(" · ");
    meta.title = parts.join(" · ");

    li.append(top, meta);
    frag.appendChild(li);
  });

  historyList.replaceChildren(frag);
}

function closeHistoryPanel() {
  state.historyOpen = false;
  historyPanel.hidden = true;
  mainView.hidden = false;
  historyToggleButton.classList.remove("is-active");
  updateCountersAndControls(getFilteredAndSortedDocuments());
}

// =====================================
// Initialize active tab & restore saved context
// =====================================
async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs.length > 0 ? tabs[0] : null;
}

async function initializePopup() {
  loadVersion();

  const tab = await getActiveTab();
  if (!tab || !tab.url) {
    updateSiteInfo("ไม่พบแท็บที่กำลังเปิดอยู่", "", "");
    return;
  }

  state.pageUrl = tab.url;
  state.contextKey = buildContextKey(tab.url);
  try {
    state.origin = new URL(tab.url).origin;
  } catch (_err) {
    state.origin = "";
  }
  state.siteName = tab.title || state.origin || "หน้าเว็บปัจจุบัน";

  updateSiteInfo(state.siteName, state.pageUrl, "");

  // เรียกคืนข้อมูลที่เคยบันทึกไว้เฉพาะของ contextKey นี้เท่านั้น
  const saved = await loadContextFromStorage(state.contextKey);
  if (saved && Array.isArray(saved.documents) && saved.documents.length > 0) {
    state.siteName = saved.siteName || state.siteName;
    state.adapterId = saved.adapterId || "default";
    state.adapterName = saved.adapterName || "";
    state.scannedAt = saved.scannedAt || null;
    state.resultFingerprint = saved.resultFingerprint || "";
    state.documents = normalizeDocuments(saved.documents);
    const validIds = new Set(state.documents.map((d) => d.id));
    state.selectedIds = new Set(
      (Array.isArray(saved.selectedIds) ? saved.selectedIds : []).filter((id) => validIds.has(id))
    );
    state.searchQuery = saved.searchQuery || "";
    state.viewMode = saved.viewMode === "selected" ? "selected" : "all";
    searchInput.value = state.searchQuery;

    updateSiteInfo(state.siteName, state.pageUrl, state.adapterName);
    renderCurrentView();
  } else {
    renderEmptyState("ยังไม่ได้สแกนเอกสารหน้านี้", "กดปุ่ม “สแกน” เพื่อค้นหาไฟล์ PDF");
  }

  await syncContextStateFromBackground();
}

// =====================================
// Scan handler (preserves valid selection on re-scan)
// =====================================
function getFriendlyErrorMessage(err, tabUrl) {
  const message = String((err && err.message) || err || "");
  if (tabUrl && tabUrl.toLowerCase().startsWith("file://")) {
    return "กรุณาเปิดสิทธิ์ “Allow access to file URLs” ในหน้าตั้งค่าส่วนขยายเพื่อสแกนไฟล์ HTML ในเครื่อง";
  }
  if (message.includes("Cannot access") || message.includes("extensions gallery") || message.includes("chrome://")) {
    return "เบราว์เซอร์จำกัดสิทธิ์ไม่ให้สแกนหน้านี้";
  }
  return "เกิดข้อผิดพลาดขณะสแกน กรุณารีเฟรชหน้าเว็บแล้วลองอีกครั้ง";
}

async function handleScanClick() {
  setScanningState(true);
  showStatus("กำลังสแกนหาลิงก์ PDF...", "info");

  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id || !tab.url) {
      showStatus("ไม่สามารถระบุแท็บปัจจุบันได้", "error");
      return;
    }

    const nextContextKey = buildContextKey(tab.url);
    const isSameContext = nextContextKey === state.contextKey;
    const prevSelectedIds = isSameContext ? new Set(state.selectedIds) : new Set();
    const prevFingerprint = isSameContext ? state.resultFingerprint : "";

    state.pageUrl = tab.url;
    state.contextKey = nextContextKey;
    try {
      state.origin = new URL(tab.url).origin;
    } catch (_err) {
      state.origin = "";
    }

    if (isRestrictedUrl(tab.url)) {
      renderEmptyState(
        "ไม่สามารถสแกนหน้านี้ได้",
        "เบราว์เซอร์ไม่อนุญาตให้ส่วนขยายอ่านหน้าตั้งค่าหรือ Chrome Web Store"
      );
      showStatus("กรุณาเปิดเว็บไซต์ทั่วไปหรือไฟล์ PDF แล้วลองอีกครั้ง", "warning");
      return;
    }

    let scanResult = null;
    if (isDirectPdfUrl(tab.url)) {
      const normalized = new URL(tab.url);
      normalized.hash = "";
      const directDoc = {
        title: getFilenameFromUrl(normalized.href),
        url: normalized.href,
        fileType: "PDF",
        source: "direct-tab",
        siteId: "direct-tab"
      };
      scanResult = {
        ok: true,
        contextKey: nextContextKey,
        resultFingerprint: buildResultFingerprint([directDoc]),
        scannedAt: Date.now(),
        siteName: directDoc.title,
        pageUrl: normalized.href,
        adapterId: "direct-tab",
        adapterName: "PDF โดยตรง",
        limitationNote: "",
        emptyHint: "",
        documents: [directDoc]
      };
    } else {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: [
          "shared/context-utils.js",
          "scanner/admincourt-adapter.js",
          "scanner/site-adapters.js",
          "scanner/page-scanner.js"
        ]
      });
      scanResult = results && results[0] ? results[0].result : null;
    }

    if (!scanResult || !scanResult.ok) {
      showStatus("ไม่สามารถอ่านโครงสร้างของหน้าเว็บนี้ได้", "error");
      return;
    }

    const normalizedDocs = normalizeDocuments(Array.isArray(scanResult.documents) ? scanResult.documents : []);
    const newIdSet = new Set(normalizedDocs.map((d) => d.id));
    const nextFingerprint = scanResult.resultFingerprint || buildResultFingerprint(normalizedDocs);

    // ตรวจสอบการรักษาสถานะการเลือกเมื่อสแกนซ้ำบน URL เดิม
    let keptSelected = new Set();
    let droppedCount = 0;
    let changedCompletely = false;

    if (isSameContext && prevSelectedIds.size > 0) {
      const overlapCount = normalizedDocs.filter((d) => prevSelectedIds.has(d.id)).length;
      if (overlapCount === 0 && prevFingerprint && prevFingerprint !== nextFingerprint) {
        // ผลการค้นหาบน URL เดิมเปลี่ยนไปคนละชุด -> ไม่นำรายการที่เลือกเก่ามาปะปน
        changedCompletely = true;
      } else {
        prevSelectedIds.forEach((id) => {
          if (newIdSet.has(id)) {
            keptSelected.add(id);
          } else {
            droppedCount += 1;
          }
        });
      }
    }

    state.siteName = scanResult.siteName || state.siteName;
    state.adapterId = scanResult.adapterId || "default";
    state.adapterName = scanResult.adapterName || "";
    state.scannedAt = scanResult.scannedAt || Date.now();
    state.resultFingerprint = nextFingerprint;
    state.documents = normalizedDocs;
    state.selectedIds = keptSelected;

    updateSiteInfo(state.siteName, state.pageUrl, state.adapterName);

    if (normalizedDocs.length === 0) {
      state.searchQuery = "";
      state.viewMode = "all";
      searchInput.value = "";
      updateCountersAndControls([]);
      renderEmptyState(
        "ไม่พบไฟล์ PDF ในหน้านี้",
        scanResult.emptyHint || "ตรวจสอบว่าเป็นหน้ารายการเอกสารที่มีลิงก์ PDF หรือไม่"
      );
      showStatus(scanResult.limitationNote || "ไม่พบลิงก์ไฟล์ PDF ในหน้านี้", "warning");
      return;
    }

    renderCurrentView();
    await saveCurrentContextNow();
    await syncContextStateFromBackground();

    if (changedCompletely) {
      showStatus(
        `พบเอกสารชุดใหม่ ${normalizedDocs.length} รายการ (รีเซ็ตการเลือกเดิมเนื่องจากผลการค้นหาเปลี่ยนไป)`,
        "warning"
      );
    } else if (droppedCount > 0) {
      showStatus(
        `อัปเดตแล้ว ${normalizedDocs.length} รายการ (นำออก ${droppedCount} รายการที่เลือกไว้แต่ไม่พบแล้ว)`,
        "warning"
      );
    } else if (scanResult.limitationNote) {
      showStatus(`พบ ${normalizedDocs.length} รายการ — ${scanResult.limitationNote}`, "warning");
    } else {
      showStatus(`พบเอกสาร PDF ${normalizedDocs.length} รายการ`, "success");
    }
  } catch (err) {
    showStatus(getFriendlyErrorMessage(err, state.pageUrl), "error");
  } finally {
    setScanningState(false);
  }
}

// =====================================
// Selection, Search & Download Actions
// =====================================
function handleDocumentListChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  if (target.classList.contains("case-checkbox")) {
    try {
      const ids = JSON.parse(target.dataset.caseIds || "[]");
      ids.forEach((id) => {
        if (target.checked) {
          state.selectedIds.add(id);
        } else {
          state.selectedIds.delete(id);
        }
      });
      renderCurrentView();
      scheduleSaveContext();
    } catch (_err) {
      // ข้ามหาก parse ไม่สำเร็จ
    }
    return;
  }

  if (!target.classList.contains("doc-checkbox")) {
    return;
  }

  const docId = target.dataset.docId;
  if (!docId) {
    return;
  }

  if (target.checked) {
    state.selectedIds.add(docId);
  } else {
    state.selectedIds.delete(docId);
  }

  renderCurrentView();
  scheduleSaveContext();
}

function handleSearchInput(event) {
  state.searchQuery = event.target.value || "";
  renderCurrentView();
  scheduleSaveContext();
}

function handleViewTabClick(mode) {
  if (state.viewMode === mode) {
    return;
  }
  state.viewMode = mode;
  renderCurrentView();
  scheduleSaveContext();
}

function handleSelectVisible() {
  const visibleDocs = getFilteredAndSortedDocuments();
  visibleDocs.forEach((doc) => {
    state.selectedIds.add(doc.id);
  });
  renderCurrentView();
  scheduleSaveContext();
}

function handleClearSelection() {
  state.selectedIds.clear();
  renderCurrentView();
  scheduleSaveContext();
}

async function triggerDownload(allowRedownload = false) {
  if (state.queue && state.queue.status === "running") {
    showStatus("หน้านี้มีคิวดาวน์โหลดกำลังทำงานอยู่แล้ว", "warning");
    return;
  }

  const selectedDocs = state.documents.filter((doc) => state.selectedIds.has(doc.id));
  if (selectedDocs.length === 0) {
    return;
  }

  const httpDocs = selectedDocs.filter((doc) => isHttpUrl(doc.url));
  if (httpDocs.length === 0) {
    showStatus("รองรับการดาวน์โหลดเฉพาะลิงก์ HTTP และ HTTPS เท่านั้น", "warning");
    return;
  }

  downloadButton.disabled = true;
  downloadButtonText.textContent = "กำลังเริ่มคิว...";

  const response = await sendBackgroundMessage({
    type: "START_DOWNLOAD",
    contextKey: state.contextKey,
    siteName: state.siteName,
    sourceOrigin: state.origin,
    allowRedownload,
    items: httpDocs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      url: doc.url,
      suggestedFilename: doc.suggestedFilename || null
    }))
  });

  if (!response) {
    showStatus("ไม่สามารถเริ่มคิวดาวน์โหลดได้", "error");
    updateCountersAndControls(getFilteredAndSortedDocuments());
    return;
  }

  if (response.urlStatusMap) {
    state.urlStatusMap = response.urlStatusMap;
  }
  if (response.otherActiveQueues) {
    renderOtherActiveQueues(response.otherActiveQueues);
  }
  if (response.queueState) {
    renderQueueState(response.queueState);
  }
  renderCurrentView();

  if (!response.ok) {
    if (response.code === "ALL_ALREADY_COMPLETED") {
      showStatus(response.error, "warning", true);
    } else {
      showStatus(response.error || "ไม่สามารถเริ่มคิวดาวน์โหลดได้", "error");
    }
    return;
  }

  if (response.skippedCompletedCount > 0) {
    showStatus(
      `เริ่มดาวน์โหลด ${response.queueState.total} ไฟล์ (ข้าม ${response.skippedCompletedCount} ไฟล์ที่เคยดาวน์โหลดแล้ว)`,
      "info",
      true
    );
  } else {
    showStatus(
      `เริ่มดาวน์โหลด ${response.queueState.total} ไฟล์ในเบื้องหลังแล้ว สามารถปิดหน้าต่างนี้ได้`,
      "info"
    );
  }
}

async function handleCancelQueue() {
  const response = await sendBackgroundMessage({
    type: "CANCEL_DOWNLOAD",
    contextKey: state.contextKey
  });
  if (response && response.ok) {
    state.urlStatusMap = response.urlStatusMap || state.urlStatusMap;
    renderOtherActiveQueues(response.otherActiveQueues);
    renderQueueState(response.queueState);
    renderCurrentView();
    showStatus("ยกเลิกคิวของหน้านี้แล้ว (ไฟล์ที่สำเร็จแล้วไม่ถูกลบ)", "warning");
  }
}

async function handleRetryFailed() {
  const response = await sendBackgroundMessage({
    type: "RETRY_FAILED",
    contextKey: state.contextKey
  });
  if (!response || !response.ok) {
    showStatus((response && response.error) || "ไม่สามารถลองดาวน์โหลดซ้ำได้", "error");
    return;
  }
  state.urlStatusMap = response.urlStatusMap || state.urlStatusMap;
  renderOtherActiveQueues(response.otherActiveQueues);
  renderQueueState(response.queueState);
  renderCurrentView();
  showStatus("กำลังลองดาวน์โหลดซ้ำเฉพาะไฟล์ที่ล้มเหลว...", "info");
}

async function handleClearQueueSummary() {
  const response = await sendBackgroundMessage({
    type: "CLEAR_QUEUE_SUMMARY",
    contextKey: state.contextKey
  });
  if (response && response.ok) {
    renderQueueState(response.queueState);
    showStatus("", "info");
  }
}

// Live updates from Background Service Worker
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== "QUEUE_UPDATED") {
      return;
    }

    if (message.urlStatusMap) {
      state.urlStatusMap = message.urlStatusMap;
    }

    if (message.contextKey === state.contextKey && message.queueState) {
      renderQueueState(message.queueState);
      if (message.otherActiveQueues) {
        renderOtherActiveQueues(message.otherActiveQueues);
      }
      renderCurrentView();
    } else {
      // อัปเดตจากเว็บไซต์อื่น -> รีเฟรชเฉพาะตัวบ่งชี้ขนาดเล็กและสถานะราย URL
      syncContextStateFromBackground();
    }
  });
}

// Event listeners
scanButton.addEventListener("click", handleScanClick);
documentList.addEventListener("change", handleDocumentListChange);
searchInput.addEventListener("input", handleSearchInput);
tabAll.addEventListener("click", () => handleViewTabClick("all"));
tabSelected.addEventListener("click", () => handleViewTabClick("selected"));
selectVisibleButton.addEventListener("click", handleSelectVisible);
clearSelectionButton.addEventListener("click", handleClearSelection);
downloadButton.addEventListener("click", () => triggerDownload(false));
redownloadButton.addEventListener("click", () => triggerDownload(true));
cancelQueueButton.addEventListener("click", handleCancelQueue);
retryFailedButton.addEventListener("click", handleRetryFailed);
clearQueueButton.addEventListener("click", handleClearQueueSummary);
historyToggleButton.addEventListener("click", () => {
  if (state.historyOpen) {
    closeHistoryPanel();
  } else {
    openHistoryPanel();
  }
});
historyCloseButton.addEventListener("click", closeHistoryPanel);
otherQueueBanner.addEventListener("click", openHistoryPanel);

initializePopup();
