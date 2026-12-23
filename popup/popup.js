// อ้างอิงองค์ประกอบบนหน้าต่างส่วนขยาย
const scanButton = document.getElementById("scan-button");
const scanButtonText = document.getElementById("scan-button-text");
const statusMessage = document.getElementById("status-message");
const documentCount = document.getElementById("document-count");
const documentList = document.getElementById("document-list");
const siteTitle = document.getElementById("site-title");
const siteUrl = document.getElementById("site-url");
const siteAdapter = document.getElementById("site-adapter");
const appVersion = document.getElementById("app-version");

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

// แสดงสถานะเมื่อยังไม่มีรายการเอกสาร
function renderEmptyState(title, hint) {
  documentCount.textContent = "0 รายการ";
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

// แสดงรายการเอกสาร PDF ที่ค้นพบภายใน Popup (ใช้ textContent เพื่อความปลอดภัย)
function renderDocuments(documents) {
  documentCount.textContent = `${documents.length} รายการ`;
  documentList.classList.add("has-items");
  documentList.replaceChildren();

  documents.forEach((doc, index) => {
    const item = document.createElement("a");
    item.className = "doc-item";
    item.href = doc.url;
    item.target = "_blank";
    item.rel = "noopener noreferrer";
    item.title = `${doc.title}\n${doc.url}`;

    const badge = document.createElement("span");
    badge.className = "doc-badge";
    badge.textContent = `PDF`;

    const content = document.createElement("div");
    content.className = "doc-content";

    const titleEl = document.createElement("span");
    titleEl.className = "doc-title";
    titleEl.textContent = `${index + 1}. ${doc.title}`;

    const urlEl = document.createElement("span");
    urlEl.className = "doc-url";
    urlEl.textContent = doc.url;

    content.append(titleEl, urlEl);
    item.append(badge, content);
    documentList.appendChild(item);
  });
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
      renderEmptyState("ไม่พบหน้าเว็บไซต์", "กรุณาเปิดหน้าเว็บไซต์ที่ต้องการแล้วลองใหม่อีกครั้ง");
      showStatus("ไม่สามารถระบุแท็บปัจจุบันได้", "error");
      return;
    }

    updateSiteInfo(tab.title || "หน้าเว็บปัจจุบัน", tab.url, "");

    // กรณีที่ 1: หน้าพิเศษของ Chrome / Browser ที่ไม่อนุญาตให้สแกน
    if (isRestrictedUrl(tab.url)) {
      renderEmptyState(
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
        source: "direct-tab"
      };

      updateSiteInfo(directDoc.title, normalized.href, "ไฟล์ PDF โดยตรง");
      renderDocuments([directDoc]);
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
      renderEmptyState("ไม่สามารถสแกนหน้านี้ได้", "ไม่พบผลลัพธ์จากการตรวจสอบหน้าเว็บไซต์");
      showStatus("ไม่สามารถอ่านโครงสร้างของหน้าเว็บไซต์นี้ได้", "error");
      return;
    }

    updateSiteInfo(scanResult.siteName, scanResult.pageUrl, scanResult.adapterName);

    const docs = Array.isArray(scanResult.documents) ? scanResult.documents : [];
    if (docs.length === 0) {
      renderEmptyState(
        "ไม่พบไฟล์ PDF ในหน้านี้",
        scanResult.emptyHint || "ลองตรวจสอบว่าเป็นหน้ารายการเอกสารที่มีลิงก์ไฟล์ PDF หรือไม่"
      );
      const notice = scanResult.limitationNote || scanResult.emptyHint || "ไม่พบลิงก์ไฟล์ PDF ในหน้านี้";
      showStatus(notice, "warning");
      return;
    }

    renderDocuments(docs);

    const baseMessage = `สแกนเสร็จสิ้น พบเอกสาร PDF ทั้งหมด ${docs.length} รายการ (คัดลิงก์ซ้ำออกแล้ว)`;
    if (scanResult.limitationNote) {
      showStatus(`${baseMessage} — ${scanResult.limitationNote}`, "warning");
    } else {
      showStatus(baseMessage, "success");
    }
  } catch (err) {
    renderEmptyState(
      "ไม่สามารถสแกนหน้านี้ได้",
      "ตรวจสอบข้อจำกัดของหน้าเว็บหรือสิทธิ์การเข้าถึงไฟล์ในเครื่อง"
    );
    showStatus(getFriendlyErrorMessage(err, siteUrl.textContent), "error");
  } finally {
    setScanningState(false);
  }
}

loadVersion();
loadCurrentSitePreview();
scanButton.addEventListener("click", handleScanClick);
