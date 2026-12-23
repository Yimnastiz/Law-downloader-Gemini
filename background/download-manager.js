// Background Service Worker สำหรับจัดการคิวดาวน์โหลดเอกสาร PDF เบื้องหลัง
// ทำงานต่อได้แม้ผู้ใช้ปิดหน้าต่าง Popup และบันทึกสถานะไว้ใน chrome.storage.local

const STORAGE_KEY = "lawDownloaderQueueState";
const DOWNLOAD_FOLDER = "Law Downloader";
const DOWNLOAD_DELAY_MS = 800; // ระยะห่างระหว่างการเริ่มดาวน์โหลดแต่ละไฟล์ (มิลลิวินาที)
const MAX_FILENAME_LENGTH = 120; // จำกัดความยาวชื่อไฟล์เพื่อไม่ให้เกินข้อจำกัดของระบบไฟล์ Windows

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// ล็อกคิวแบบง่ายป้องกันการทำงานซ้อนกันจากหลายเหตุการณ์พร้อมกัน
let lockChain = Promise.resolve();
let nextTimerId = null;

function withQueueLock(task) {
  const run = lockChain.then(task, task);
  lockChain = run.catch(() => {});
  return run;
}

function createIdleState() {
  return {
    status: "idle", // "idle" | "running" | "completed" | "cancelled"
    startedAt: null,
    finishedAt: null,
    currentItemId: null,
    items: []
  };
}

async function readState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const raw = stored && stored[STORAGE_KEY];
  if (!raw || !Array.isArray(raw.items)) {
    return createIdleState();
  }
  return raw;
}

async function writeState(state) {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  broadcastState(state);
  return state;
}

// ส่งสถานะล่าสุดไปยัง Popup หากกำลังเปิดอยู่ (ถ้าปิดอยู่จะไม่เกิด error)
function broadcastState(state) {
  try {
    const maybePromise = chrome.runtime.sendMessage({
      type: "QUEUE_UPDATED",
      state: summarizeState(state)
    });
    if (maybePromise && typeof maybePromise.catch === "function") {
      maybePromise.catch(() => {});
    }
  } catch (_err) {
    // Popup ไม่ได้เปิดอยู่ ไม่ต้องดำเนินการใด ๆ
  }
}

// ตรวจสอบ URL ให้รองรับเฉพาะ HTTP และ HTTPS เท่านั้น
function isAllowedDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_err) {
    return false;
  }
}

// ดึงชื่อไฟล์สำรองจาก URL หากไม่มีชื่อเอกสาร
function getFilenameFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const lastSegment = segments[segments.length - 1] || "document.pdf";
    return decodeURIComponent(lastSegment);
  } catch (_err) {
    return "document.pdf";
  }
}

// ตัดสตริงตามจำนวน code point เพื่อไม่ให้ตัดกลางอักขระพิเศษ
function truncateByChars(str, maxLength) {
  const chars = Array.from(str);
  if (chars.length <= maxLength) {
    return str;
  }
  return chars.slice(0, maxLength).join("").trim();
}

// ทำความสะอาดชื่อไฟล์ให้รองรับภาษาไทย/อังกฤษ และปลอดภัยสำหรับ Windows
function sanitizeBaseFilename(rawName) {
  let name = String(rawName || "").trim();

  // ตัดนามสกุล .pdf ท้ายชื่อออกชั่วคราวเพื่อไม่ให้ซ้ำเป็น .pdf.pdf
  name = name.replace(/\.pdf$/i, "");

  // แทนที่อักขระต้องห้ามบน Windows (< > : " / \ | ? * และอักขระควบคุม)
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ");

  // ยุบช่องว่างซ้ำและตัดจุด/ช่องว่างหัวท้าย (Windows ไม่อนุญาตให้ลงท้ายด้วยจุดหรือช่องว่าง)
  name = name.replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "");

  if (!name) {
    return "document";
  }

  name = truncateByChars(name, MAX_FILENAME_LENGTH).replace(/[.\s]+$/g, "");

  if (!name) {
    return "document";
  }

  if (WINDOWS_RESERVED_NAMES.test(name)) {
    name = `_${name}`;
  }

  return name;
}

// สร้าง path ไฟล์ปลายทางในโฟลเดอร์ Downloads/Law Downloader
function buildTargetFilename(title, url) {
  const sourceName = String(title || "").trim() || getFilenameFromUrl(url);
  const safeBase = sanitizeBaseFilename(sourceName);
  return `${DOWNLOAD_FOLDER}/${safeBase}.pdf`;
}

// แปลงรหัสข้อผิดพลาดของ Chrome Downloads API เป็นภาษาไทยที่เข้าใจง่าย
function getFriendlyDownloadError(errorCode) {
  const code = String(errorCode || "");
  if (!code) {
    return "ดาวน์โหลดไม่สำเร็จ";
  }

  const map = {
    NETWORK_FAILED: "การเชื่อมต่อเครือข่ายขัดข้อง",
    NETWORK_TIMEOUT: "หมดเวลาในการเชื่อมต่อเว็บไซต์",
    NETWORK_DISCONNECTED: "ขาดการเชื่อมต่ออินเทอร์เน็ต",
    NETWORK_SERVER_DOWN: "เซิร์ฟเวอร์ไม่ตอบสนอง",
    SERVER_FAILED: "เซิร์ฟเวอร์เกิดข้อผิดพลาด",
    SERVER_NO_RANGE: "เซิร์ฟเวอร์ไม่รองรับการส่งไฟล์ต่อ",
    SERVER_BAD_CONTENT: "ไฟล์จากเซิร์ฟเวอร์ไม่สมบูรณ์",
    SERVER_UNAUTHORIZED: "ต้องเข้าสู่ระบบหรือไม่มีสิทธิ์เข้าถึงไฟล์",
    SERVER_FORBIDDEN: "เว็บไซต์ปฏิเสธการเข้าถึงไฟล์",
    SERVER_UNREACHABLE: "ไม่พบไฟล์หรือ URL เสีย",
    SERVER_CERT_PROBLEM: "ใบรับรองความปลอดภัยของเว็บไซต์มีปัญหา",
    FILE_FAILED: "ไม่สามารถบันทึกไฟล์ลงเครื่องได้",
    FILE_ACCESS_DENIED: "ไม่มีสิทธิ์เขียนไฟล์ในโฟลเดอร์ Downloads",
    FILE_NO_SPACE: "พื้นที่จัดเก็บในเครื่องไม่เพียงพอ",
    FILE_NAME_TOO_LONG: "ชื่อไฟล์ยาวเกินขีดจำกัดของระบบ",
    FILE_VIRUS_INFECTED: "ไฟล์ถูกบล็อกโดยระบบป้องกันไวรัส",
    USER_CANCELED: "ยกเลิกการดาวน์โหลดแล้ว",
    CRASH: "กระบวนการดาวน์โหลดหยุดทำงานผิดปกติ"
  };

  return map[code] || `ดาวน์โหลดไม่สำเร็จ (${code})`;
}

// สร้างข้อมูลสรุปสำหรับส่งกลับให้ Popup
function summarizeState(state) {
  const items = Array.isArray(state.items) ? state.items : [];
  let pending = 0;
  let downloading = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let currentTitle = "";

  items.forEach((item) => {
    if (item.status === "pending") pending += 1;
    else if (item.status === "downloading") {
      downloading += 1;
      currentTitle = item.title;
    } else if (item.status === "complete") completed += 1;
    else if (item.status === "failed") failed += 1;
    else if (item.status === "cancelled") cancelled += 1;
  });

  const finishedCount = completed + failed + cancelled;
  const total = items.length;

  return {
    status: state.status,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    total,
    pending,
    downloading,
    completed,
    failed,
    cancelled,
    finishedCount,
    currentTitle,
    failedItems: items
      .filter((item) => item.status === "failed")
      .map((item) => ({
        id: item.id,
        title: item.title,
        url: item.url,
        error: item.error || "ดาวน์โหลดไม่สำเร็จ"
      }))
  };
}

function clearPendingTimer() {
  if (nextTimerId !== null) {
    clearTimeout(nextTimerId);
    nextTimerId = null;
  }
}

// หน่วงเวลาเล็กน้อยก่อนเริ่มดาวน์โหลดไฟล์ถัดไป เพื่อไม่ส่งคำขอถี่เกินไป
function scheduleNextItem(delayMs = DOWNLOAD_DELAY_MS) {
  clearPendingTimer();
  nextTimerId = setTimeout(() => {
    nextTimerId = null;
    withQueueLock(processNextItem).catch(() => {});
  }, delayMs);
}

// ตรวจสอบและซิงก์สถานะของไฟล์ที่กำลังดาวน์โหลดอยู่กับ Chrome Downloads API จริง
// ป้องกันการเริ่มดาวน์โหลดซ้ำเมื่อ Service Worker ถูกพักแล้วกลับมาทำงานใหม่
async function syncActiveDownloadLocked(state) {
  if (state.status !== "running") {
    return false;
  }

  let changed = false;
  const activeItem = state.items.find(
    (item) => item.status === "downloading" && typeof item.downloadId === "number"
  );

  if (!activeItem) {
    return false;
  }

  let results = [];
  try {
    results = await chrome.downloads.search({ id: activeItem.downloadId });
  } catch (_err) {
    return false;
  }

  if (!results || results.length === 0) {
    activeItem.status = "failed";
    activeItem.error = "ไม่พบรายการดาวน์โหลดนี้ในประวัติของ Chrome";
    state.currentItemId = null;
    changed = true;
  } else {
    const dl = results[0];
    if (dl.state === "complete") {
      activeItem.status = "complete";
      activeItem.error = null;
      state.currentItemId = null;
      changed = true;
    } else if (dl.state === "interrupted") {
      activeItem.status = "failed";
      activeItem.error = getFriendlyDownloadError(dl.error);
      state.currentItemId = null;
      changed = true;
    }
    // หาก dl.state === "in_progress" ให้รอเหตุการณ์ onChanged ต่อไป โดยไม่สั่งโหลดซ้ำ
  }

  return changed;
}

// ดำเนินการกับไฟล์ถัดไปในคิว (ทีละหนึ่งไฟล์เท่านั้น)
async function processNextItem() {
  const state = await readState();
  if (state.status !== "running") {
    return state;
  }

  const synced = await syncActiveDownloadLocked(state);
  if (synced) {
    await writeState(state);
  }

  // หากยังมีไฟล์กำลังดาวน์โหลดอยู่ ห้ามเริ่มไฟล์ใหม่ซ้อนกัน
  const alreadyDownloading = state.items.some((item) => item.status === "downloading");
  if (alreadyDownloading) {
    return state;
  }

  const nextItem = state.items.find((item) => item.status === "pending");
  if (!nextItem) {
    state.status = "completed";
    state.finishedAt = Date.now();
    state.currentItemId = null;
    await writeState(state);
    return state;
  }

  // ตรวจสอบความปลอดภัยของ URL ก่อนส่งคำสั่งให้ Chrome Downloads API
  if (!isAllowedDownloadUrl(nextItem.url)) {
    nextItem.status = "failed";
    nextItem.error = "รองรับเฉพาะลิงก์ HTTP และ HTTPS เท่านั้น";
    state.currentItemId = null;
    await writeState(state);
    scheduleNextItem(200);
    return state;
  }

  nextItem.status = "downloading";
  nextItem.error = null;
  state.currentItemId = nextItem.id;
  await writeState(state);

  try {
    const downloadId = await chrome.downloads.download({
      url: nextItem.url,
      filename: nextItem.filename,
      conflictAction: "uniquify", // ไม่เขียนทับไฟล์เดิมเมื่อชื่อซ้ำ
      saveAs: false
    });

    // บันทึกหมายเลข downloadId ที่ได้จาก Chrome จริงเพื่อใช้ติดตามผล
    const latestState = await readState();
    const targetItem = latestState.items.find((item) => item.id === nextItem.id);
    if (!targetItem) {
      return latestState;
    }

    targetItem.downloadId = downloadId;

    // กรณีผู้ใช้กดยกเลิกคิวระหว่างที่ chrome.downloads.download กำลังเริ่ม
    if (latestState.status === "cancelled" || targetItem.status === "cancelled") {
      try {
        await chrome.downloads.cancel(downloadId);
      } catch (_err) {
        // ข้ามหากไฟล์หยุดไปแล้ว
      }
      targetItem.status = "cancelled";
      targetItem.error = null;
      latestState.currentItemId = null;
      await writeState(latestState);
      return latestState;
    }

    await writeState(latestState);
    return latestState;
  } catch (err) {
    const latestState = await readState();
    const targetItem = latestState.items.find((item) => item.id === nextItem.id);
    if (targetItem && targetItem.status === "downloading") {
      targetItem.status = "failed";
      targetItem.error = getFriendlyDownloadError(err && err.message ? err.message : "");
      latestState.currentItemId = null;
      await writeState(latestState);
    }

    if (latestState.status === "running") {
      scheduleNextItem(DOWNLOAD_DELAY_MS);
    }
    return latestState;
  }
}

// เริ่มคิวดาวน์โหลดใหม่จากรายการเอกสารที่ผู้ใช้เลือก
async function startDownloadQueue(rawItems) {
  const currentState = await readState();
  if (currentState.status === "running") {
    return {
      ok: false,
      error: "มีคิวดาวน์โหลดกำลังทำงานอยู่ กรุณารอให้เสร็จหรือกดยกเลิกคิวก่อน",
      state: summarizeState(currentState)
    };
  }

  const inputItems = Array.isArray(rawItems) ? rawItems : [];
  const uniqueMap = new Map();

  inputItems.forEach((raw) => {
    if (!raw || !raw.url) {
      return;
    }

    let normalizedHref = "";
    try {
      const parsed = new URL(raw.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return;
      }
      parsed.hash = "";
      normalizedHref = parsed.href;
    } catch (_err) {
      return;
    }

    // ป้องกัน URL ซ้ำภายในคิวดาวน์โหลดเดียวกัน
    if (uniqueMap.has(normalizedHref)) {
      return;
    }

    const title = String(raw.title || "").trim() || getFilenameFromUrl(normalizedHref);
    uniqueMap.set(normalizedHref, {
      id: normalizedHref,
      title,
      url: normalizedHref,
      filename: buildTargetFilename(title, normalizedHref),
      status: "pending",
      downloadId: null,
      error: null
    });
  });

  const queueItems = Array.from(uniqueMap.values());
  if (queueItems.length === 0) {
    return {
      ok: false,
      error: "ไม่พบเอกสารที่มีลิงก์ HTTP/HTTPS ที่สามารถดาวน์โหลดได้",
      state: summarizeState(currentState)
    };
  }

  clearPendingTimer();
  const nextState = {
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    currentItemId: null,
    items: queueItems
  };

  await writeState(nextState);
  // เริ่มไฟล์แรกทันทีโดยไม่บล็อกการตอบกลับ Popup
  scheduleNextItem(0);

  return {
    ok: true,
    state: summarizeState(nextState)
  };
}

// ยกเลิกคิวดาวน์โหลดและหยุดไฟล์ที่กำลังโหลด โดยไม่ลบไฟล์ที่ดาวน์โหลดสำเร็จแล้ว
async function cancelDownloadQueue() {
  clearPendingTimer();
  const state = await readState();

  const activeDownloadIds = [];
  state.items.forEach((item) => {
    if (item.status === "pending") {
      item.status = "cancelled";
      item.error = null;
    } else if (item.status === "downloading") {
      if (typeof item.downloadId === "number") {
        activeDownloadIds.push(item.downloadId);
      }
      item.status = "cancelled";
      item.error = null;
    }
  });

  state.status = "cancelled";
  state.finishedAt = Date.now();
  state.currentItemId = null;
  await writeState(state);

  for (const dlId of activeDownloadIds) {
    try {
      await chrome.downloads.cancel(dlId);
    } catch (_err) {
      // ข้ามหาก Chrome หยุดไฟล์นั้นไปแล้ว
    }
  }

  return {
    ok: true,
    state: summarizeState(state)
  };
}

// ลองดาวน์โหลดซ้ำเฉพาะไฟล์ที่ล้มเหลว
async function retryFailedItems() {
  const state = await readState();
  if (state.status === "running") {
    return {
      ok: false,
      error: "กรุณารอให้คิวปัจจุบันทำงานเสร็จก่อนลองดาวน์โหลดซ้ำ",
      state: summarizeState(state)
    };
  }

  let retryCount = 0;
  state.items.forEach((item) => {
    if (item.status === "failed") {
      item.status = "pending";
      item.downloadId = null;
      item.error = null;
      retryCount += 1;
    }
  });

  if (retryCount === 0) {
    return {
      ok: false,
      error: "ไม่มีไฟล์ที่ล้มเหลวสำหรับลองดาวน์โหลดซ้ำ",
      state: summarizeState(state)
    };
  }

  clearPendingTimer();
  state.status = "running";
  state.finishedAt = null;
  state.currentItemId = null;
  await writeState(state);
  scheduleNextItem(0);

  return {
    ok: true,
    state: summarizeState(state)
  };
}

// ล้างกล่องสรุปคิวเมื่อไม่ได้กำลังดาวน์โหลดอยู่
async function clearQueueSummary() {
  const state = await readState();
  if (state.status === "running") {
    return {
      ok: false,
      error: "ไม่สามารถล้างสรุปได้ขณะกำลังดาวน์โหลด",
      state: summarizeState(state)
    };
  }

  const idle = createIdleState();
  await writeState(idle);
  return {
    ok: true,
    state: summarizeState(idle)
  };
}

// รับเหตุการณ์สถานะการดาวน์โหลดจริงจาก Chrome Downloads API
chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || !delta.state || typeof delta.id !== "number") {
    return;
  }

  const nextChromeState = delta.state.current;
  if (nextChromeState !== "complete" && nextChromeState !== "interrupted") {
    return;
  }

  withQueueLock(async () => {
    const state = await readState();
    const item = state.items.find((entry) => entry.downloadId === delta.id);
    if (!item) {
      return;
    }

    // หากถูกยกเลิกไว้ก่อนแล้ว ไม่ต้องเขียนทับสถานะเป็น failed
    if (item.status === "cancelled") {
      return;
    }

    if (nextChromeState === "complete") {
      item.status = "complete";
      item.error = null;
    } else if (nextChromeState === "interrupted") {
      item.status = "failed";
      item.error = getFriendlyDownloadError(delta.error && delta.error.current);
    }

    if (state.currentItemId === item.id) {
      state.currentItemId = null;
    }

    await writeState(state);

    if (state.status === "running") {
      scheduleNextItem(DOWNLOAD_DELAY_MS);
    }
  }).catch(() => {});
});

// รับคำสั่งจาก Popup UI
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  let promise = null;

  if (message.type === "START_DOWNLOAD") {
    promise = withQueueLock(() => startDownloadQueue(message.items));
  } else if (message.type === "GET_QUEUE_STATE") {
    promise = withQueueLock(async () => {
      const state = await readState();
      const synced = await syncActiveDownloadLocked(state);
      if (synced) {
        await writeState(state);
      }

      // หาก Service Worker เคยพักระหว่างช่องว่างหน่วงเวลา ให้ดำเนินคิวต่อทันที
      if (
        state.status === "running" &&
        !state.items.some((item) => item.status === "downloading")
      ) {
        if (state.items.some((item) => item.status === "pending")) {
          scheduleNextItem(0);
        } else {
          state.status = "completed";
          state.finishedAt = Date.now();
          state.currentItemId = null;
          await writeState(state);
        }
      }

      return { ok: true, state: summarizeState(state) };
    });
  } else if (message.type === "CANCEL_DOWNLOAD") {
    promise = withQueueLock(cancelDownloadQueue);
  } else if (message.type === "RETRY_FAILED") {
    promise = withQueueLock(retryFailedItems);
  } else if (message.type === "CLEAR_QUEUE_SUMMARY") {
    promise = withQueueLock(clearQueueSummary);
  }

  if (!promise) {
    return false;
  }

  promise
    .then((result) => sendResponse(result))
    .catch(() => {
      sendResponse({ ok: false, error: "เกิดข้อผิดพลาดในการติดต่อระบบดาวน์โหลดเบื้องหลัง" });
    });

  return true; // ตอบกลับแบบ asynchronous
});

// ซิงก์สถานะเมื่อ Service Worker กลับมาทำงานหรือเบราว์เซอร์เริ่มต้นใหม่
function reconcileOnWake() {
  withQueueLock(async () => {
    const state = await readState();
    if (state.status !== "running") {
      return;
    }

    const synced = await syncActiveDownloadLocked(state);
    if (synced) {
      await writeState(state);
    }

    const hasActive = state.items.some((item) => item.status === "downloading");
    const hasPending = state.items.some((item) => item.status === "pending");

    if (!hasActive && hasPending) {
      scheduleNextItem(DOWNLOAD_DELAY_MS);
    } else if (!hasActive && !hasPending) {
      state.status = "completed";
      state.finishedAt = Date.now();
      state.currentItemId = null;
      await writeState(state);
    }
  }).catch(() => {});
}

chrome.runtime.onStartup.addListener(reconcileOnWake);
chrome.runtime.onInstalled.addListener(reconcileOnWake);
