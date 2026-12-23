// อ้างอิงองค์ประกอบ UI ภายใน Popup
const appVersion = document.getElementById("app-version");
const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const siteAdapter = document.getElementById("site-adapter");
const scanButton = document.getElementById("scan-button");
const scanButtonText = document.getElementById("scan-button-text");
const statusMessage = document.getElementById("status-message");

// ส่วนติดตามคิวดาวน์โหลดเบื้องหลัง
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

// ส่วนค้นหา กรอง และรายการเอกสาร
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

// แถบปุ่มดาวน์โหลดด้านล่าง
const downloadBar = document.getElementById("download-bar");
const downloadButton = document.getElementById("download-button");
const downloadButtonText = document.getElementById("download-button-text");

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

// สถานะข้อมูลภายใน Popup
const state = {
  documents: [], // รายการเอกสารทั้งหมดที่สแกนได้ (มี order เก็บลำดับเดิม)
  selectedIds: new Set(), // รหัสเอกสารที่เลือกไว้ (ไม่หายเมื่อค้นหา/เปลี่ยนแท็บ)
  searchQuery: "",
  viewMode: "all", // "all" | "selected"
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

// สร้าง template ไอคอนเปิดลิงก์ภายนอกครั้งเดียวเพื่อนำมา clone (เร็วขึ้นเมื่อมี 500 รายการ)
const openIconTemplate = document.createElement("span");
openIconTemplate.innerHTML =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />' +
  '<polyline points="15 3 21 3 21 9" />' +
  '<line x1="10" y1="14" x2="21" y2="3" />' +
  "</svg>";

function loadVersion() {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
    appVersion.textContent = chrome.runtime.getManifest().version;
  }
}

function showStatus(text, type = "info") {
  if (!text) {
    statusMessage.hidden = true;
    return;
  }
  statusMessage.textContent = text;
  statusMessage.className = `status-banner status-${type}`;
  statusMessage.hidden = false;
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
    const parsed = new URL(rawUrl);
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch (_err) {
    return false;
  }
}

function isHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_err) {
    return false;
  }
}

function isDirectPdfUrl(rawUrl) {
  try {
    const urlObj = new URL(rawUrl);
    return urlObj.pathname.toLowerCase().endsWith(".pdf");
  } catch (_err) {
    return false;
  }
}

function getFilenameFromUrl(rawUrl) {
  try {
    const urlObj = new URL(rawUrl);
    const segments = urlObj.pathname.split("/").filter(Boolean);
    const lastSegment = segments[segments.length - 1] || "";
    return decodeURIComponent(lastSegment) || urlObj.hostname || "เอกสาร PDF";
  } catch (_err) {
    return "เอกสาร PDF";
  }
}

// จัดโครงสร้างเอกสารมาตรฐาน ป้องกันซ้ำ และเก็บลำดับเดิม (order)
function normalizeDocuments(rawDocs) {
  const uniqueMap = new Map();
  let orderIndex = 0;

  rawDocs.forEach((raw) => {
    if (!raw || !raw.url || !isSafeDocumentUrl(raw.url)) {
      return;
    }

    const normalizedUrlObj = new URL(raw.url);
    normalizedUrlObj.hash = "";
    const id = normalizedUrlObj.href;

    if (uniqueMap.has(id)) {
      return;
    }

    const title = String(raw.title || getFilenameFromUrl(id)).trim() || "เอกสาร PDF";

    uniqueMap.set(id, {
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
      metadata: raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {},
      searchText: title.toLowerCase()
    });
    orderIndex += 1;
  });

  return Array.from(uniqueMap.values());
}

// กรองตามแท็บและคำค้นหา (แสดงเฉพาะที่ตรงคำค้นหา) แล้วเรียงเอกสารที่เลือกไว้ขึ้นด้านบน
// โดยรักษาลำดับเดิมภายในกลุ่มที่เลือกและกลุ่มที่ยังไม่ได้เลือก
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
    const aSelected = state.selectedIds.has(a.id) ? 0 : 1;
    const bSelected = state.selectedIds.has(b.id) ? 0 : 1;
    if (aSelected !== bSelected) {
      return aSelected - bSelected;
    }
    return a.order - b.order;
  });

  return filtered;
}

// อัปเดตตัวนับ ปุ่มแท็บ และปุ่มดาวน์โหลดหลัก
function updateCountersAndControls(visibleDocs) {
  const total = state.documents.length;
  const selectedTotal = state.selectedIds.size;
  const visibleTotal = visibleDocs.length;
  const hasDocs = total > 0;
  const isQueueRunning = state.queue && state.queue.status === "running";

  controlsPanel.hidden = !hasDocs;
  downloadBar.hidden = !hasDocs;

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
  if (isFiltered) {
    filterSummary.textContent = `แสดง ${visibleTotal} จาก ${total} รายการ`;
  } else {
    filterSummary.textContent = `${total} รายการ`;
  }

  if (isQueueRunning) {
    downloadButton.disabled = true;
    downloadButtonText.textContent = "กำลังดาวน์โหลดคิวปัจจุบัน...";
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

// วาดรายการเอกสาร (ใช้ DocumentFragment เพื่อรองรับ 500+ รายการได้อย่างลื่นไหล)
function renderCurrentView() {
  const visibleDocs = getFilteredAndSortedDocuments();
  updateCountersAndControls(visibleDocs);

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
  const fragment = document.createDocumentFragment();

  visibleDocs.forEach((doc) => {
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
    titleEl.textContent = doc.title;
    titleEl.title = doc.title;

    const urlEl = document.createElement("span");
    urlEl.className = "doc-url";
    urlEl.textContent = doc.url;
    urlEl.title = doc.url;

    titleRow.append(badge, titleEl);
    content.append(titleRow, urlEl);
    label.append(checkbox, content);

    const openLink = document.createElement("a");
    openLink.className = "doc-open-link";
    openLink.href = doc.url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.title = `เปิดดูเอกสารต้นฉบับในแท็บใหม่`;
    openLink.setAttribute("aria-label", `เปิดดู ${doc.title} ในแท็บใหม่`);
    openLink.appendChild(openIconTemplate.firstChild.cloneNode(true));

    row.append(label, openLink);
    fragment.appendChild(row);
  });

  documentList.replaceChildren(fragment);
}

// อัปเดตการ์ดสถานะคิวดาวน์โหลดจาก Background Service Worker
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
    queueTitle.textContent = "กำลังดาวน์โหลดเอกสาร...";
    if (currentTitle) {
      queueCurrent.textContent = `ไฟล์ปัจจุบัน: ${currentTitle}`;
      queueCurrent.hidden = false;
    } else {
      queueCurrent.textContent = "กำลังเตรียมไฟล์ถัดไป...";
      queueCurrent.hidden = false;
    }
    cancelQueueButton.hidden = false;
    retryFailedButton.hidden = true;
    clearQueueButton.hidden = true;
  } else if (status === "completed") {
    if (failed === 0) {
      queueTitle.textContent = `ดาวน์โหลดเสร็จสิ้น (${completed} ไฟล์)`;
    } else {
      queueTitle.textContent = `เสร็จสิ้น — สำเร็จ ${completed}, ล้มเหลว ${failed}`;
    }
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

  const safeFailedItems = Array.isArray(failedItems) ? failedItems : [];
  if (safeFailedItems.length > 0) {
    queueFailedDetails.hidden = false;
    queueFailedSummaryCount.textContent = String(safeFailedItems.length);
    const listFragment = document.createDocumentFragment();
    safeFailedItems.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `${item.title} — ${item.error}`;
      listFragment.appendChild(li);
    });
    queueFailedList.replaceChildren(listFragment);
  } else {
    queueFailedDetails.hidden = true;
    queueFailedDetails.open = false;
    queueFailedList.replaceChildren();
  }

  updateCountersAndControls(getFilteredAndSortedDocuments());
}

// ติดต่อ Background Service Worker
async function sendQueueMessage(payload) {
  if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
    return { ok: false, error: "ไม่สามารถติดต่อระบบดาวน์โหลดเบื้องหลังได้" };
  }
  try {
    return await chrome.runtime.sendMessage(payload);
  } catch (_err) {
    return { ok: false, error: "ไม่สามารถติดต่อระบบดาวน์โหลดเบื้องหลังได้" };
  }
}

async function syncQueueStateFromBackground() {
  const response = await sendQueueMessage({ type: "GET_QUEUE_STATE" });
  if (response && response.ok && response.state) {
    renderQueueState(response.state);
  }
}

function setEmptyScanResult(title, hint) {
  state.documents = [];
  state.selectedIds.clear();
  state.searchQuery = "";
  state.viewMode = "all";
  searchInput.value = "";
  updateCountersAndControls([]);
  renderEmptyState(title, hint);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs.length > 0 ? tabs[0] : null;
}

async function loadCurrentSitePreview() {
  try {
    if (typeof chrome === "undefined" || !chrome.tabs) {
      updateSiteInfo("ไม่สามารถอ่านข้อมูลแท็บได้", "", "");
      return;
    }

    const tab = await getActiveTab();
    if (!tab) {
      updateSiteInfo("ไม่พบแท็บที่กำลังเปิดอยู่", "", "");
      return;
    }

    updateSiteInfo(tab.title || "หน้าเว็บปัจจุบัน", tab.url || "", "");
  } catch (_err) {
    updateSiteInfo("ไม่สามารถอ่านข้อมูลแท็บได้", "", "");
  }
}

function getFriendlyErrorMessage(err, tabUrl) {
  const message = String((err && err.message) || err || "");

  if (tabUrl && tabUrl.toLowerCase().startsWith("file://")) {
    return "กรุณาเปิดสิทธิ์ “Allow access to file URLs” ในหน้าตั้งค่าส่วนขยายเพื่อสแกนไฟล์ HTML ในเครื่อง";
  }

  if (
    message.includes("Cannot access") ||
    message.includes("extensions gallery") ||
    message.includes("chrome://")
  ) {
    return "เบราว์เซอร์จำกัดสิทธิ์ไม่ให้สแกนหน้านี้";
  }

  return "เกิดข้อผิดพลาดขณะสแกน กรุณารีเฟรชหน้าเว็บแล้วลองอีกครั้ง";
}

// สแกนหน้าเว็บปัจจุบัน
async function handleScanClick() {
  setScanningState(true);
  showStatus("กำลังสแกนหาลิงก์ PDF...", "info");

  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id || !tab.url) {
      updateSiteInfo("ไม่พบแท็บที่สามารถสแกนได้", "", "");
      setEmptyScanResult("ไม่พบหน้าเว็บไซต์", "กรุณาเปิดหน้าเว็บไซต์ที่ต้องการแล้วลองใหม่");
      showStatus("ไม่สามารถระบุแท็บปัจจุบันได้", "error");
      return;
    }

    updateSiteInfo(tab.title || "หน้าเว็บปัจจุบัน", tab.url, "");

    if (isRestrictedUrl(tab.url)) {
      setEmptyScanResult(
        "ไม่สามารถสแกนหน้านี้ได้",
        "เบราว์เซอร์ไม่อนุญาตให้ส่วนขยายอ่านหน้าตั้งค่าหรือ Chrome Web Store"
      );
      showStatus("กรุณาเปิดเว็บไซต์ทั่วไปหรือไฟล์ PDF แล้วลองอีกครั้ง", "warning");
      return;
    }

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

      state.documents = normalizeDocuments([directDoc]);
      state.selectedIds.clear();
      state.searchQuery = "";
      state.viewMode = "all";
      searchInput.value = "";

      updateSiteInfo(directDoc.title, normalized.href, "PDF โดยตรง");
      renderCurrentView();
      showStatus("พบไฟล์ PDF ที่เปิดอยู่โดยตรงในแท็บนี้", "success");
      return;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["scanner/site-adapters.js", "scanner/page-scanner.js"]
    });

    const scanResult = results && results[0] ? results[0].result : null;
    if (!scanResult || !scanResult.ok) {
      setEmptyScanResult("ไม่สามารถสแกนหน้านี้ได้", "ไม่พบผลลัพธ์จากการตรวจสอบหน้าเว็บ");
      showStatus("ไม่สามารถอ่านโครงสร้างของหน้าเว็บนี้ได้", "error");
      return;
    }

    updateSiteInfo(scanResult.siteName, scanResult.pageUrl, scanResult.adapterName);

    const rawDocs = Array.isArray(scanResult.documents) ? scanResult.documents : [];
    const normalizedDocs = normalizeDocuments(rawDocs);

    if (normalizedDocs.length === 0) {
      setEmptyScanResult(
        "ไม่พบไฟล์ PDF ในหน้านี้",
        scanResult.emptyHint || "ตรวจสอบว่าเป็นหน้ารายการเอกสารที่มีลิงก์ PDF หรือไม่"
      );
      showStatus(scanResult.limitationNote || "ไม่พบลิงก์ไฟล์ PDF ในหน้านี้", "warning");
      return;
    }

    state.documents = normalizedDocs;
    state.selectedIds.clear();
    state.searchQuery = "";
    state.viewMode = "all";
    searchInput.value = "";

    renderCurrentView();

    if (scanResult.limitationNote) {
      showStatus(`พบ ${normalizedDocs.length} รายการ — ${scanResult.limitationNote}`, "warning");
    } else {
      showStatus(`พบเอกสาร PDF ${normalizedDocs.length} รายการ`, "success");
    }
  } catch (err) {
    setEmptyScanResult("ไม่สามารถสแกนหน้านี้ได้", "ตรวจสอบสิทธิ์หรือข้อจำกัดของหน้าเว็บ");
    showStatus(getFriendlyErrorMessage(err, siteUrl.textContent), "error");
  } finally {
    setScanningState(false);
  }
}

// เมื่อเลือก/ยกเลิกการเลือก ให้จัดลำดับใหม่ทันที (รายการที่เลือกอยู่ด้านบน)
function handleDocumentListChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.classList.contains("doc-checkbox")) {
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
}

function handleSearchInput(event) {
  state.searchQuery = event.target.value || "";
  renderCurrentView();
}

function handleViewTabClick(mode) {
  if (state.viewMode === mode) {
    return;
  }
  state.viewMode = mode;
  renderCurrentView();
}

// เลือกเฉพาะเอกสารที่ตรงกับผลการค้นหาปัจจุบัน (ไม่ล้างรายการที่เลือกไว้เดิม)
function handleSelectVisible() {
  const visibleDocs = getFilteredAndSortedDocuments();
  visibleDocs.forEach((doc) => {
    state.selectedIds.add(doc.id);
  });
  renderCurrentView();
}

function handleClearSelection() {
  state.selectedIds.clear();
  renderCurrentView();
}

// ส่งคำสั่งดาวน์โหลดเอกสารที่เลือกทั้งหมด (รวมถึงที่ซ่อนอยู่จากการค้นหา) ไปยัง Background Worker
async function handleDownloadClick() {
  if (state.queue && state.queue.status === "running") {
    showStatus("มีคิวดาวน์โหลดกำลังทำงานอยู่ กรุณารอให้เสร็จหรือยกเลิกคิวก่อน", "warning");
    return;
  }

  const selectedDocs = state.documents.filter((doc) => state.selectedIds.has(doc.id));
  if (selectedDocs.length === 0) {
    return;
  }

  const httpDocs = selectedDocs.filter((doc) => isHttpUrl(doc.url));
  const skippedCount = selectedDocs.length - httpDocs.length;

  if (httpDocs.length === 0) {
    showStatus("รองรับการดาวน์โหลดเฉพาะลิงก์ HTTP และ HTTPS เท่านั้น", "warning");
    return;
  }

  downloadButton.disabled = true;
  downloadButtonText.textContent = "กำลังเริ่มคิวดาวน์โหลด...";

  const response = await sendQueueMessage({
    type: "START_DOWNLOAD",
    items: httpDocs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      url: doc.url
    }))
  });

  if (!response || !response.ok) {
    showStatus(
      (response && response.error) || "ไม่สามารถเริ่มคิวดาวน์โหลดได้",
      "error"
    );
    if (response && response.state) {
      renderQueueState(response.state);
    } else {
      updateCountersAndControls(getFilteredAndSortedDocuments());
    }
    return;
  }

  renderQueueState(response.state);

  if (skippedCount > 0) {
    showStatus(
      `เริ่มดาวน์โหลด ${httpDocs.length} ไฟล์ (ข้าม ${skippedCount} ลิงก์ที่ไม่ใช่ HTTP/HTTPS) — บันทึกไว้ใน Downloads/Law Downloader`,
      "info"
    );
  } else {
    showStatus(
      `เริ่มดาวน์โหลด ${httpDocs.length} ไฟล์ในเบื้องหลังแล้ว สามารถปิดหน้าต่างนี้ได้`,
      "info"
    );
  }
}

async function handleCancelQueue() {
  const response = await sendQueueMessage({ type: "CANCEL_DOWNLOAD" });
  if (response && response.state) {
    renderQueueState(response.state);
    showStatus("ยกเลิกคิวดาวน์โหลดแล้ว (ไฟล์ที่สำเร็จแล้วไม่ถูกลบ)", "warning");
  }
}

async function handleRetryFailed() {
  const response = await sendQueueMessage({ type: "RETRY_FAILED" });
  if (!response || !response.ok) {
    showStatus((response && response.error) || "ไม่สามารถลองดาวน์โหลดซ้ำได้", "error");
    return;
  }
  renderQueueState(response.state);
  showStatus("กำลังลองดาวน์โหลดซ้ำเฉพาะไฟล์ที่ล้มเหลว...", "info");
}

async function handleClearQueueSummary() {
  const response = await sendQueueMessage({ type: "CLEAR_QUEUE_SUMMARY" });
  if (response && response.ok && response.state) {
    renderQueueState(response.state);
    showStatus("", "info");
  }
}

// รับอัปเดตแบบเรียลไทม์จาก Background Service Worker
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "QUEUE_UPDATED" && message.state) {
      renderQueueState(message.state);
    }
  });
}

loadVersion();
loadCurrentSitePreview();
syncQueueStateFromBackground();

scanButton.addEventListener("click", handleScanClick);
documentList.addEventListener("change", handleDocumentListChange);
searchInput.addEventListener("input", handleSearchInput);
tabAll.addEventListener("click", () => handleViewTabClick("all"));
tabSelected.addEventListener("click", () => handleViewTabClick("selected"));
selectVisibleButton.addEventListener("click", handleSelectVisible);
clearSelectionButton.addEventListener("click", handleClearSelection);
downloadButton.addEventListener("click", handleDownloadClick);
cancelQueueButton.addEventListener("click", handleCancelQueue);
retryFailedButton.addEventListener("click", handleRetryFailed);
clearQueueButton.addEventListener("click", handleClearQueueSummary);
