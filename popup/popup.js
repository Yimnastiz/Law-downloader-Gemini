// อ้างอิงองค์ประกอบบนหน้าต่างส่วนขยาย
const scanButton = document.getElementById("scan-button");
const scanButtonText = document.getElementById("scan-button-text");
const statusMessage = document.getElementById("status-message");
const documentCount = document.getElementById("document-count");
const selectedCount = document.getElementById("selected-count");
const controlsPanel = document.getElementById("controls-panel");
const searchInput = document.getElementById("search-input");
const tabAll = document.getElementById("tab-all");
const tabSelected = document.getElementById("tab-selected");
const selectVisibleButton = document.getElementById("select-visible-button");
const clearSelectionButton = document.getElementById("clear-selection-button");
const filterSummary = document.getElementById("filter-summary");
const documentList = document.getElementById("document-list");
const downloadPanel = document.getElementById("download-panel");
const downloadButton = document.getElementById("download-button");
const downloadButtonText = document.getElementById("download-button-text");
const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const siteAdapter = document.getElementById("site-adapter");
const appVersion = document.getElementById("app-version");

// สถานะข้อมูลภายใน Popup (แยกข้อมูลเอกสารกับสถานะการเลือกเพื่อให้ค้นหา/กรองได้โดยรายการที่เลือกไม่หาย)
const state = {
  documents: [], // รายการเอกสารทั้งหมดที่สแกนได้ (ไม่ซ้ำ)
  selectedIds: new Set(), // ชุดรหัสเอกสาร (id = normalized URL) ที่ผู้ใช้เลือกไว้
  searchQuery: "", // คำค้นหาปัจจุบัน
  viewMode: "all" // "all" = แสดงทั้งหมด | "selected" = แสดงเฉพาะที่เลือกแล้ว
};

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

// แสดงหมายเลขเวอร์ชันจากไฟล์ manifest.json โดยอัตโนมัติ
function loadVersion() {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
    appVersion.textContent = chrome.runtime.getManifest().version;
  }
}

// แสดงข้อความสถานะพร้อมโทนสีตามประเภท
function showStatus(text, type = "info") {
  statusMessage.textContent = text;
  statusMessage.className = `status-message status-${type}`;
  statusMessage.hidden = false;
}

// สลับสถานะกำลังสแกนของปุ่ม
function setScanningState(isScanning) {
  scanButton.disabled = isScanning;
  scanButton.classList.toggle("is-scanning", isScanning);
  scanButtonText.textContent = isScanning ? "กำลังสแกน..." : "สแกนหาเอกสาร";
}

// อัปเดตกล่องแสดงข้อมูลเว็บไซต์ปัจจุบัน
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

// ตรวจสอบว่า URL เป็นหน้าพิเศษของเบราว์เซอร์ที่ห้ามสแกนหรือไม่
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

// ตรวจสอบว่า URL มีโปรโตคอลที่ปลอดภัยสำหรับการเปิดลิงก์
function isSafeDocumentUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch (_err) {
    return false;
  }
}

// ตรวจสอบว่าแท็บปัจจุบันเปิดไฟล์ PDF โดยตรงหรือไม่
function isDirectPdfUrl(rawUrl) {
  try {
    const urlObj = new URL(rawUrl);
    return urlObj.pathname.toLowerCase().endsWith(".pdf");
  } catch (_err) {
    return false;
  }
}

// ดึงชื่อไฟล์จาก URL เพื่อใช้แสดงเป็นชื่อเอกสารกรณีเปิดไฟล์ PDF โดยตรง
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

// จัดโครงสร้างเอกสารให้เป็นมาตรฐานเดียวกันและป้องกันเอกสารซ้ำ
// (รองรับฟิลด์สำหรับอนาคต เช่น หมวดหมู่ วันที่ประกาศ ตอนที่ประกาศ โดยไม่สร้างข้อมูลขึ้นมาเอง)
function normalizeDocuments(rawDocs) {
  const uniqueMap = new Map();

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
      // เก็บข้อความตัวพิมพ์เล็กไว้ล่วงหน้าเพื่อให้ค้นหา 500+ รายการได้รวดเร็ว
      searchText: title.toLowerCase()
    });
  });

  return Array.from(uniqueMap.values());
}

// กรองรายการเอกสารตามโหมดมุมมอง ("all" / "selected") และคำค้นหาปัจจุบัน
function getFilteredDocuments() {
  const query = state.searchQuery.trim().toLowerCase();

  return state.documents.filter((doc) => {
    if (state.viewMode === "selected" && !state.selectedIds.has(doc.id)) {
      return false;
    }

    if (query && !doc.searchText.includes(query)) {
      return false;
    }

    return true;
  });
}

// อัปเดตตัวเลขสรุป ปุ่มแท็บ และสถานะปุ่มคำสั่งทั้งหมด
function updateCountersAndControls(filteredDocs) {
  const total = state.documents.length;
  const selectedTotal = state.selectedIds.size;
  const visibleTotal = filteredDocs.length;
  const hasDocs = total > 0;

  documentCount.textContent = `ทั้งหมด ${total} รายการ`;
  selectedCount.textContent = `เลือกแล้ว ${selectedTotal} รายการ`;

  controlsPanel.hidden = !hasDocs;
  downloadPanel.hidden = !hasDocs;

  tabAll.textContent = `ทั้งหมด (${total})`;
  tabSelected.textContent = `ที่เลือกแล้ว (${selectedTotal})`;
  tabAll.classList.toggle("is-active", state.viewMode === "all");
  tabSelected.classList.toggle("is-active", state.viewMode === "selected");
  tabAll.setAttribute("aria-selected", String(state.viewMode === "all"));
  tabSelected.setAttribute("aria-selected", String(state.viewMode === "selected"));

  selectVisibleButton.textContent = `เลือกทั้งหมดที่ตรงค้นหา (${visibleTotal})`;
  selectVisibleButton.disabled = visibleTotal === 0;
  clearSelectionButton.disabled = selectedTotal === 0;

  downloadButtonText.textContent = `ดาวน์โหลดเอกสารที่เลือก (${selectedTotal} ไฟล์)`;
  downloadButton.disabled = selectedTotal === 0;

  const isFiltered = state.searchQuery.trim().length > 0 || state.viewMode === "selected";
  if (hasDocs && isFiltered) {
    filterSummary.textContent = `กำลังแสดง ${visibleTotal} จาก ${total} รายการ`;
    filterSummary.hidden = false;
  } else {
    filterSummary.hidden = true;
  }
}

// แสดงสถานะว่างพร้อมข้อความที่เหมาะสมกับสถานการณ์
function renderEmptyState(title, hint) {
  documentList.classList.remove("has-items");
  documentList.replaceChildren();

  const wrapper = document.createElement("div");
  wrapper.className = "empty-state";

  const iconWrap = document.createElement("div");
  iconWrap.className = "empty-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  iconWrap.innerHTML =
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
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

// วาดรายการเอกสารตามผลการค้นหาและตัวกรองปัจจุบัน (ใช้ DocumentFragment เพื่อรองรับ 500+ รายการ)
function renderCurrentView() {
  const filteredDocs = getFilteredDocuments();
  updateCountersAndControls(filteredDocs);

  if (state.documents.length === 0) {
    return;
  }

  if (filteredDocs.length === 0) {
    if (state.viewMode === "selected" && state.selectedIds.size === 0) {
      renderEmptyState(
        "ยังไม่มีเอกสารที่เลือก",
        "สลับกลับไปแท็บ \"ทั้งหมด\" แล้วติ๊กเลือกเอกสารที่ต้องการ"
      );
      return;
    }

    renderEmptyState(
      "ไม่พบเอกสารที่ตรงกับคำค้นหา",
      "ลองเปลี่ยนคำค้นหาหรือล้างช่องค้นหาเพื่อดูรายการทั้งหมด"
    );
    return;
  }

  documentList.classList.add("has-items");
  const fragment = document.createDocumentFragment();

  filteredDocs.forEach((doc, index) => {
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
    titleEl.textContent = `${index + 1}. ${doc.title}`;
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
    openLink.textContent = "เปิดดู";
    openLink.title = `เปิดดูเอกสารต้นฉบับในแท็บใหม่\n${doc.url}`;

    row.append(label, openLink);
    fragment.appendChild(row);
  });

  documentList.replaceChildren(fragment);
}

// รีเซ็ตผลลัพธ์เมื่อเริ่มสแกนไม่สำเร็จหรือเปลี่ยนไปหน้าที่ไม่พบเอกสาร
function setEmptyScanResult(title, hint) {
  state.documents = [];
  state.selectedIds.clear();
  state.searchQuery = "";
  state.viewMode = "all";
  searchInput.value = "";
  updateCountersAndControls([]);
  renderEmptyState(title, hint);
}

// ดึงแท็บที่กำลังเปิดใช้งานอยู่ปัจจุบัน
async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs.length > 0 ? tabs[0] : null;
}

// โหลดข้อมูลเว็บไซต์ปัจจุบันทันทีที่เปิด Popup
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

// แปลงข้อความผิดพลาดจากการสแกนให้เข้าใจง่ายสำหรับผู้เริ่มต้น
function getFriendlyErrorMessage(err, tabUrl) {
  const message = String((err && err.message) || err || "");

  if (tabUrl && tabUrl.toLowerCase().startsWith("file://")) {
    return "ไม่สามารถสแกนไฟล์ HTML ในเครื่องได้ กรุณาเปิดสิทธิ์ \"Allow access to file URLs\" (อนุญาตให้เข้าถึง URL ของไฟล์) ในหน้าตั้งค่าส่วนขยายของ Chrome ก่อน";
  }

  if (
    message.includes("Cannot access") ||
    message.includes("extensions gallery") ||
    message.includes("chrome://")
  ) {
    return "ไม่สามารถสแกนหน้านี้ได้ เนื่องจากเบราว์เซอร์จำกัดสิทธิ์การเข้าถึงหน้าดังกล่าว";
  }

  return "เกิดข้อผิดพลาดขณะสแกนหน้าเว็บไซต์นี้ กรุณาลองรีเฟรชหน้าเว็บแล้วสแกนใหม่อีกครั้ง";
}

// ทำงานเมื่อผู้ใช้กดปุ่ม "สแกนหาเอกสาร"
async function handleScanClick() {
  setScanningState(true);
  showStatus("กำลังตรวจสอบหน้าเว็บไซต์และค้นหาลิงก์ PDF...", "info");

  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id || !tab.url) {
      updateSiteInfo("ไม่พบแท็บที่สามารถสแกนได้", "", "");
      setEmptyScanResult("ไม่พบหน้าเว็บไซต์", "กรุณาเปิดหน้าเว็บไซต์ที่ต้องการแล้วลองใหม่อีกครั้ง");
      showStatus("ไม่สามารถระบุแท็บปัจจุบันได้", "error");
      return;
    }

    updateSiteInfo(tab.title || "หน้าเว็บปัจจุบัน", tab.url, "");

    // กรณีที่ 1: หน้าพิเศษของ Chrome / Browser ที่ไม่อนุญาตให้สแกน
    if (isRestrictedUrl(tab.url)) {
      setEmptyScanResult(
        "ไม่สามารถสแกนหน้านี้ได้",
        "เบราว์เซอร์ไม่อนุญาตให้ส่วนขยายอ่านข้อมูลจากหน้าตั้งค่าหรือ Chrome Web Store"
      );
      showStatus("กรุณาเปิดเว็บไซต์ทั่วไปหรือหน้าเอกสาร PDF แล้วลองสแกนใหม่อีกครั้ง", "warning");
      return;
    }

    // กรณีที่ 2: แท็บปัจจุบันเปิดไฟล์ PDF โดยตรง (ไม่ต้องอ่านโครงสร้างภายใน PDF Viewer)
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

      updateSiteInfo(directDoc.title, normalized.href, "ไฟล์ PDF โดยตรง");
      renderCurrentView();
      showStatus("ตรวจพบไฟล์ PDF ที่เปิดอยู่โดยตรงในแท็บปัจจุบัน (1 รายการ)", "success");
      return;
    }

    // กรณีที่ 3: สแกนโครงสร้างหน้าเว็บไซต์ปัจจุบันด้วย Site Adapter + ตัวสแกน PDF
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["scanner/site-adapters.js", "scanner/page-scanner.js"]
    });

    const scanResult = results && results[0] ? results[0].result : null;
    if (!scanResult || !scanResult.ok) {
      setEmptyScanResult("ไม่สามารถสแกนหน้านี้ได้", "ไม่พบผลลัพธ์จากการตรวจสอบหน้าเว็บไซต์");
      showStatus("ไม่สามารถอ่านโครงสร้างของหน้าเว็บไซต์นี้ได้", "error");
      return;
    }

    updateSiteInfo(scanResult.siteName, scanResult.pageUrl, scanResult.adapterName);

    const rawDocs = Array.isArray(scanResult.documents) ? scanResult.documents : [];
    const normalizedDocs = normalizeDocuments(rawDocs);

    if (normalizedDocs.length === 0) {
      setEmptyScanResult(
        "ไม่พบไฟล์ PDF ในหน้านี้",
        scanResult.emptyHint || "ลองตรวจสอบว่าเป็นหน้ารายการเอกสารที่มีลิงก์ไฟล์ PDF หรือไม่"
      );
      const notice = scanResult.limitationNote || scanResult.emptyHint || "ไม่พบลิงก์ไฟล์ PDF ในหน้านี้";
      showStatus(notice, "warning");
      return;
    }

    state.documents = normalizedDocs;
    state.selectedIds.clear();
    state.searchQuery = "";
    state.viewMode = "all";
    searchInput.value = "";

    renderCurrentView();

    const baseMessage = `สแกนเสร็จสิ้น พบเอกสาร PDF ทั้งหมด ${normalizedDocs.length} รายการ (คัดลิงก์ซ้ำออกแล้ว)`;
    if (scanResult.limitationNote) {
      showStatus(`${baseMessage} — ${scanResult.limitationNote}`, "warning");
    } else {
      showStatus(baseMessage, "success");
    }
  } catch (err) {
    setEmptyScanResult(
      "ไม่สามารถสแกนหน้านี้ได้",
      "ตรวจสอบข้อจำกัดของหน้าเว็บหรือสิทธิ์การเข้าถึงไฟล์ในเครื่อง"
    );
    showStatus(getFriendlyErrorMessage(err, siteUrl.textContent), "error");
  } finally {
    setScanningState(false);
  }
}

// ใช้ Event Delegation เพื่อรับการคลิก Checkbox ในรายการจำนวนมากได้อย่างมีประสิทธิภาพ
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

  const row = target.closest(".doc-item");
  if (row) {
    row.classList.toggle("is-selected", target.checked);
  }

  // หากอยู่ในแท็บ "ที่เลือกแล้ว" และผู้ใช้ติ๊กออก ให้วาดรายการใหม่เพื่อนำรายการนั้นออกจากมุมมอง
  if (state.viewMode === "selected" && !target.checked) {
    renderCurrentView();
    return;
  }

  updateCountersAndControls(getFilteredDocuments());
}

// ค้นหาจากชื่อเอกสารแบบทันที
function handleSearchInput(event) {
  state.searchQuery = event.target.value || "";
  renderCurrentView();
}

// สลับมุมมองระหว่าง "ทั้งหมด" กับ "ที่เลือกแล้ว"
function handleViewTabClick(mode) {
  if (state.viewMode === mode) {
    return;
  }
  state.viewMode = mode;
  renderCurrentView();
}

// เลือกเอกสารทั้งหมดที่ตรงกับผลการค้นหาปัจจุบัน (โดยไม่ลบรายการที่เลือกไว้ก่อนหน้า)
function handleSelectVisible() {
  const filteredDocs = getFilteredDocuments();
  filteredDocs.forEach((doc) => {
    state.selectedIds.add(doc.id);
  });
  renderCurrentView();
}

// ยกเลิกการเลือกเอกสารทั้งหมด
function handleClearSelection() {
  state.selectedIds.clear();
  renderCurrentView();
}

// ปุ่มดาวน์โหลดเอกสารที่เลือก (ขั้นตอนที่ 3 ยังไม่ดาวน์โหลดไฟล์จริง)
function handleDownloadClick() {
  const count = state.selectedIds.size;
  if (count === 0) {
    return;
  }

  showStatus(
    `เลือกเอกสารไว้ ${count} ไฟล์ — ระบบดาวน์โหลดไฟล์จริงจะถูกพัฒนาในขั้นตอนถัดไป`,
    "info"
  );
}

loadVersion();
loadCurrentSitePreview();

scanButton.addEventListener("click", handleScanClick);
documentList.addEventListener("change", handleDocumentListChange);
searchInput.addEventListener("input", handleSearchInput);
tabAll.addEventListener("click", () => handleViewTabClick("all"));
tabSelected.addEventListener("click", () => handleViewTabClick("selected"));
selectVisibleButton.addEventListener("click", handleSelectVisible);
clearSelectionButton.addEventListener("click", handleClearSelection);
downloadButton.addEventListener("click", handleDownloadClick);
