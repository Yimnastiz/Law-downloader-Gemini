// อ้างอิงองค์ประกอบบนหน้าต่างส่วนขยาย
const scanButton = document.getElementById("scan-button");
const statusMessage = document.getElementById("status-message");
const appVersion = document.getElementById("app-version");

// แสดงหมายเลขเวอร์ชันจากไฟล์ manifest.json โดยอัตโนมัติ
function loadVersion() {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
    appVersion.textContent = chrome.runtime.getManifest().version;
  }
}

// จัดการเมื่อผู้ใช้กดปุ่มสแกนหาเอกสาร (ขั้นตอนที่ 1 ยังไม่ทำการสแกนจริง)
function handleScanClick() {
  statusMessage.textContent =
    "ยังไม่ได้สแกนเอกสาร — ระบบค้นหาและดาวน์โหลดเอกสารจริงจะถูกเพิ่มในขั้นตอนถัดไป";
  statusMessage.hidden = false;
}

loadVersion();
scanButton.addEventListener("click", handleScanClick);
