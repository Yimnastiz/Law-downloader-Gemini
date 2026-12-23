// Background Service Worker สำหรับจัดการคิวดาวน์โหลดแยกตามบริบทหน้าเว็บ
// และจัดเก็บประวัติการดาวน์โหลดถาวรใน chrome.storage.local (เวอร์ชัน 0.4.1)

const QUEUES_STORAGE_KEY = "ld_queues_v1";
const HISTORY_STORAGE_KEY = "ld_history_v1";
const LEGACY_QUEUE_KEY = "lawDownloaderQueueState";

const DOWNLOAD_FOLDER = "Law Downloader";
const DOWNLOAD_DELAY_MS = 800;
const MAX_FILENAME_LENGTH = 120;
const MAX_SAVED_QUEUES = 15;
const MAX_HISTORY_ITEMS = 500;

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

let lockChain = Promise.resolve();
let nextTimerId = null;

function withLock(task) {
  const run = lockChain.then(task, task);
  lockChain = run.catch(() => {});
  return run;
}

function createEmptyQueue(contextKey, siteName) {
  return {
    contextKey: contextKey || "default",
    siteName: siteName || "",
    status: "idle", // "idle" | "running" | "completed" | "cancelled"
    startedAt: null,
    finishedAt: null,
    currentItemId: null,
    items: []
  };
}

// อ่านและย้ายข้อมูลจากเวอร์ชัน 0.4.0 (ถ้ามี) อย่างปลอดภัยโดยไม่ล้าง chrome.storage
async function readAllData() {
  const stored = await chrome.storage.local.get([
    QUEUES_STORAGE_KEY,
    HISTORY_STORAGE_KEY,
    LEGACY_QUEUE_KEY
  ]);

  const queues =
    stored && stored[QUEUES_STORAGE_KEY] && typeof stored[QUEUES_STORAGE_KEY] === "object"
      ? { ...stored[QUEUES_STORAGE_KEY] }
      : {};

  let history = Array.isArray(stored && stored[HISTORY_STORAGE_KEY])
    ? [...stored[HISTORY_STORAGE_KEY]]
    : [];

  // Migration จากเวอร์ชัน 0.4.0 เฉพาะกรณีที่ยังไม่มี ld_history_v1 และพบข้อมูลเก่า
  const legacy = stored && stored[LEGACY_QUEUE_KEY];
  if (
    history.length === 0 &&
    legacy &&
    Array.isArray(legacy.items) &&
    legacy.items.length > 0
  ) {
    history = legacy.items.map((item) => ({
      id: item.url || item.id,
      title: item.title || "เอกสาร PDF",
      url: item.url || item.id,
      sourceOrigin: getOriginSafe(item.url),
      sourceSiteName: "ข้อมูลจากเวอร์ชัน 0.4.0",
      contextKey: "legacy:v0.4.0",
      filename: item.filename || "",
      downloadId: typeof item.downloadId === "number" ? item.downloadId : null,
      downloadedAt: legacy.finishedAt || legacy.startedAt || Date.now(),
      status: item.status || "complete",
      error: item.error || null,
      fileExists: null
    }));
    await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: history.slice(0, MAX_HISTORY_ITEMS) });
  }

  return { queues, history };
}

function getOriginSafe(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch (_err) {
    return "";
  }
}

// จำกัดจำนวนคิวที่เก็บไว้เพื่อไม่ให้เกินพื้นที่ Chrome Storage
function pruneQueues(queues) {
  const entries = Object.entries(queues);
  if (entries.length <= MAX_SAVED_QUEUES) {
    return queues;
  }

  entries.sort((a, b) => {
    const aRunning = a[1].status === "running" ? 1 : 0;
    const bRunning = b[1].status === "running" ? 1 : 0;
    if (aRunning !== bRunning) {
      return bRunning - aRunning;
    }
    const aTime = a[1].finishedAt || a[1].startedAt || 0;
    const bTime = b[1].finishedAt || b[1].startedAt || 0;
    return bTime - aTime;
  });

  const next = {};
  entries.slice(0, MAX_SAVED_QUEUES).forEach(([key, val]) => {
    next[key] = val;
  });
  return next;
}

async function saveQueues(queues) {
  const pruned = pruneQueues(queues);
  await chrome.storage.local.set({ [QUEUES_STORAGE_KEY]: pruned });
  return pruned;
}

async function saveHistory(history) {
  const trimmed = history.slice(0, MAX_HISTORY_ITEMS);
  await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: trimmed });
  return trimmed;
}

// บันทึกหรืออัปเดตประวัติการดาวน์โหลดตาม URL (เก็บรายการล่าสุดไว้ด้านบน)
function upsertHistoryEntry(history, item, queue) {
  const entry = {
    id: item.url,
    title: item.title,
    url: item.url,
    sourceOrigin: item.sourceOrigin || getOriginSafe(item.url),
    sourceSiteName: item.sourceSiteName || queue.siteName || getOriginSafe(item.url),
    contextKey: queue.contextKey,
    filename: item.filename,
    downloadId: typeof item.downloadId === "number" ? item.downloadId : null,
    downloadedAt: Date.now(),
    status: item.status,
    error: item.error || null,
    fileExists: item.status === "complete" ? true : null
  };

  const idx = history.findIndex((h) => h.url === entry.url);
  if (idx !== -1) {
    history.splice(idx, 1);
  }
  history.unshift(entry);
  return history;
}

// สร้างตารางสถานะล่าสุดตาม URL เพื่อให้ Popup แสดงเครื่องหมายถูก/สถานะรายเอกสารได้ทันที
function buildUrlStatusMap(queues, history) {
  const statusMap = {};

  // เริ่มจากประวัติถาวรก่อน
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const h = history[i];
    if (h && h.url) {
      statusMap[h.url] = {
        status: h.status,
        downloadedAt: h.downloadedAt,
        filename: h.filename || "",
        error: h.error || null,
        fileExists: h.fileExists
      };
    }
  }

  // ทับด้วยสถานะสดจากคิวที่กำลังทำงานอยู่ (สำคัญที่สุด)
  Object.values(queues).forEach((q) => {
    if (!q || !Array.isArray(q.items)) {
      return;
    }
    q.items.forEach((item) => {
      if (q.status === "running" || !statusMap[item.url]) {
        statusMap[item.url] = {
          status: item.status,
          downloadedAt: item.downloadedAt || q.startedAt || Date.now(),
          filename: item.filename || "",
          error: item.error || null,
          fileExists: item.status === "complete" ? true : null
        };
      }
    });
  });

  return statusMap;
}

function summarizeQueue(queue) {
  if (!queue || !Array.isArray(queue.items) || queue.items.length === 0) {
    return {
      contextKey: queue ? queue.contextKey : "",
      siteName: queue ? queue.siteName : "",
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
    };
  }

  let pending = 0;
  let downloading = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let currentTitle = "";

  queue.items.forEach((item) => {
    if (item.status === "pending") pending += 1;
    else if (item.status === "downloading") {
      downloading += 1;
      currentTitle = item.title;
    } else if (item.status === "complete") completed += 1;
    else if (item.status === "failed") failed += 1;
    else if (item.status === "cancelled") cancelled += 1;
  });

  return {
    contextKey: queue.contextKey,
    siteName: queue.siteName || "",
    status: queue.status,
    total: queue.items.length,
    pending,
    downloading,
    completed,
    failed,
    cancelled,
    finishedCount: completed + failed + cancelled,
    currentTitle,
    failedItems: queue.items
      .filter((item) => item.status === "failed")
      .map((item) => ({
        id: item.id,
        title: item.title,
        url: item.url,
        error: item.error || "ดาวน์โหลดไม่สำเร็จ"
      }))
  };
}

function getOtherActiveQueues(queues, excludeContextKey) {
  return Object.values(queues)
    .filter((q) => q && q.status === "running" && q.contextKey !== excludeContextKey)
    .map((q) => summarizeQueue(q));
}

function broadcastUpdate(contextKey, queues, history) {
  try {
    const payload = {
      type: "QUEUE_UPDATED",
      contextKey,
      queueState: summarizeQueue(queues[contextKey] || createEmptyQueue(contextKey, "")),
      otherActiveQueues: getOtherActiveQueues(queues, contextKey),
      urlStatusMap: buildUrlStatusMap(queues, history)
    };
    const res = chrome.runtime.sendMessage(payload);
    if (res && typeof res.catch === "function") {
      res.catch(() => {});
    }
  } catch (_err) {
    // Popup ไม่ได้เปิดอยู่
  }
}

function isAllowedDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_err) {
    return false;
  }
}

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

function truncateByChars(str, maxLength) {
  const chars = Array.from(str);
  if (chars.length <= maxLength) {
    return str;
  }
  return chars.slice(0, maxLength).join("").trim();
}

function sanitizeBaseFilename(rawName) {
  let name = String(rawName || "").trim();
  name = name.replace(/\.pdf$/i, "");
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ");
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

function buildTargetFilename(raw) {
  const preferred = String(raw.suggestedFilename || "").trim();
  const sourceName = preferred || String(raw.title || "").trim() || getFilenameFromUrl(raw.url);
  const safeBase = sanitizeBaseFilename(sourceName);
  return `${DOWNLOAD_FOLDER}/${safeBase}.pdf`;
}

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
    SERVER_UNAUTHORIZED: "ต้องเข้าสู่ระบบหรือไม่มีสิทธิ์เข้าถึงไฟล์",
    SERVER_FORBIDDEN: "เว็บไซต์ปฏิเสธการเข้าถึงไฟล์",
    SERVER_UNREACHABLE: "ไม่พบไฟล์หรือ URL เสีย",
    SERVER_CERT_PROBLEM: "ใบรับรองความปลอดภัยมีปัญหา",
    FILE_FAILED: "ไม่สามารถบันทึกไฟล์ลงเครื่องได้",
    FILE_ACCESS_DENIED: "ไม่มีสิทธิ์เขียนไฟล์ในโฟลเดอร์ Downloads",
    FILE_NO_SPACE: "พื้นที่จัดเก็บไม่เพียงพอ",
    FILE_NAME_TOO_LONG: "ชื่อไฟล์ยาวเกินขีดจำกัดของระบบ",
    USER_CANCELED: "ยกเลิกการดาวน์โหลดแล้ว"
  };
  return map[code] || `ดาวน์โหลดไม่สำเร็จ (${code})`;
}

function clearPendingTimer() {
  if (nextTimerId !== null) {
    clearTimeout(nextTimerId);
    nextTimerId = null;
  }
}

function scheduleNext(delayMs = DOWNLOAD_DELAY_MS) {
  clearPendingTimer();
  nextTimerId = setTimeout(() => {
    nextTimerId = null;
    withLock(processNextAcrossQueues).catch(() => {});
  }, delayMs);
}

// ตรวจสอบและซิงก์รายการที่กำลังดาวน์โหลดอยู่จริงกับ Chrome Downloads API
async function syncActiveDownloadsLocked(queues, history) {
  let changed = false;

  for (const queue of Object.values(queues)) {
    if (!queue || queue.status !== "running") {
      continue;
    }

    const activeItem = queue.items.find(
      (item) => item.status === "downloading" && typeof item.downloadId === "number"
    );

    if (!activeItem) {
      continue;
    }

    let results = [];
    try {
      results = await chrome.downloads.search({ id: activeItem.downloadId });
    } catch (_err) {
      continue;
    }

    if (!results || results.length === 0) {
      activeItem.status = "failed";
      activeItem.error = "ไม่พบรายการดาวน์โหลดนี้ในประวัติของ Chrome";
      queue.currentItemId = null;
      upsertHistoryEntry(history, activeItem, queue);
      changed = true;
    } else {
      const dl = results[0];
      if (dl.state === "complete") {
        activeItem.status = "complete";
        activeItem.error = null;
        queue.currentItemId = null;
        upsertHistoryEntry(history, activeItem, queue);
        changed = true;
      } else if (dl.state === "interrupted") {
        activeItem.status = "failed";
        activeItem.error = getFriendlyDownloadError(dl.error);
        queue.currentItemId = null;
        upsertHistoryEntry(history, activeItem, queue);
        changed = true;
      }
    }
  }

  return changed;
}

// ดำเนินการดาวน์โหลดทีละ 1 ไฟล์จากคิวที่กำลังทำงานอยู่
async function processNextAcrossQueues() {
  const { queues, history } = await readAllData();
  const synced = await syncActiveDownloadsLocked(queues, history);
  if (synced) {
    await saveQueues(queues);
    await saveHistory(history);
  }

  // หากมีไฟล์ใดกำลังดาวน์โหลดอยู่ทั่วทั้งส่วนขยาย ให้รอให้เสร็จก่อน (ไม่ยิงคำขอซ้อนกัน)
  const hasAnyActive = Object.values(queues).some(
    (q) => q && q.status === "running" && q.items.some((i) => i.status === "downloading")
  );
  if (hasAnyActive) {
    return;
  }

  // หาคิวแรกที่กำลัง running และยังมีรายการ pending
  const runningQueues = Object.values(queues).filter((q) => q && q.status === "running");
  let targetQueue = null;
  let nextItem = null;

  for (const q of runningQueues) {
    const pendingItem = q.items.find((i) => i.status === "pending");
    if (pendingItem) {
      targetQueue = q;
      nextItem = pendingItem;
      break;
    }

    // คิวนี้ไม่มีรายการรอแล้ว -> ปิดเป็น completed
    q.status = "completed";
    q.finishedAt = Date.now();
    q.currentItemId = null;
    await saveQueues(queues);
    broadcastUpdate(q.contextKey, queues, history);
  }

  if (!targetQueue || !nextItem) {
    return;
  }

  if (!isAllowedDownloadUrl(nextItem.url)) {
    nextItem.status = "failed";
    nextItem.error = "รองรับเฉพาะลิงก์ HTTP และ HTTPS เท่านั้น";
    nextItem.downloadedAt = Date.now();
    upsertHistoryEntry(history, nextItem, targetQueue);
    await saveQueues(queues);
    await saveHistory(history);
    broadcastUpdate(targetQueue.contextKey, queues, history);
    scheduleNext(200);
    return;
  }

  nextItem.status = "downloading";
  nextItem.error = null;
  nextItem.downloadedAt = Date.now();
  targetQueue.currentItemId = nextItem.id;
  upsertHistoryEntry(history, nextItem, targetQueue);
  await saveQueues(queues);
  await saveHistory(history);
  broadcastUpdate(targetQueue.contextKey, queues, history);

  try {
    const downloadId = await chrome.downloads.download({
      url: nextItem.url,
      filename: nextItem.filename,
      conflictAction: "uniquify",
      saveAs: false
    });

    const latest = await readAllData();
    const q = latest.queues[targetQueue.contextKey];
    const item = q ? q.items.find((e) => e.id === nextItem.id) : null;
    if (!q || !item) {
      return;
    }

    item.downloadId = downloadId;
    if (q.status === "cancelled" || item.status === "cancelled") {
      try {
        await chrome.downloads.cancel(downloadId);
      } catch (_err) {
        // ข้ามหากไฟล์หยุดไปแล้ว
      }
      item.status = "cancelled";
      q.currentItemId = null;
      upsertHistoryEntry(latest.history, item, q);
      await saveQueues(latest.queues);
      await saveHistory(latest.history);
      broadcastUpdate(q.contextKey, latest.queues, latest.history);
      return;
    }

    upsertHistoryEntry(latest.history, item, q);
    await saveQueues(latest.queues);
    await saveHistory(latest.history);
    broadcastUpdate(q.contextKey, latest.queues, latest.history);
  } catch (err) {
    const latest = await readAllData();
    const q = latest.queues[targetQueue.contextKey];
    const item = q ? q.items.find((e) => e.id === nextItem.id) : null;
    if (q && item && item.status === "downloading") {
      item.status = "failed";
      item.error = getFriendlyDownloadError(err && err.message ? err.message : "");
      q.currentItemId = null;
      upsertHistoryEntry(latest.history, item, q);
      await saveQueues(latest.queues);
      await saveHistory(latest.history);
      broadcastUpdate(q.contextKey, latest.queues, latest.history);
    }
    scheduleNext(DOWNLOAD_DELAY_MS);
  }
}

// เริ่มคิวดาวน์โหลดใหม่เฉพาะบริบท (contextKey) ที่ระบุ
async function startDownloadForContext({ contextKey, siteName, sourceOrigin, items, allowRedownload }) {
  const ctxKey = contextKey || "default";
  const { queues, history } = await readAllData();

  if (queues[ctxKey] && queues[ctxKey].status === "running") {
    return {
      ok: false,
      error: "หน้านี้มีคิวดาวน์โหลดกำลังทำงานอยู่แล้ว",
      queueState: summarizeQueue(queues[ctxKey]),
      otherActiveQueues: getOtherActiveQueues(queues, ctxKey),
      urlStatusMap: buildUrlStatusMap(queues, history)
    };
  }

  // สร้างชุด URL ที่เคยดาวน์โหลดสำเร็จแล้ว เพื่อกันการโหลดซ้ำโดยไม่ตั้งใจ
  const completedUrls = new Set();
  if (!allowRedownload) {
    history.forEach((h) => {
      if (h && h.status === "complete" && h.url) {
        completedUrls.add(h.url);
      }
    });
  }

  const uniqueMap = new Map();
  let skippedCompletedCount = 0;

  (Array.isArray(items) ? items : []).forEach((raw) => {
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

    if (uniqueMap.has(normalizedHref)) {
      return;
    }

    if (!allowRedownload && completedUrls.has(normalizedHref)) {
      skippedCompletedCount += 1;
      return;
    }

    const title = String(raw.title || "").trim() || getFilenameFromUrl(normalizedHref);
    uniqueMap.set(normalizedHref, {
      id: normalizedHref,
      title,
      url: normalizedHref,
      sourceOrigin: sourceOrigin || getOriginSafe(normalizedHref),
      sourceSiteName: siteName || "",
      filename: buildTargetFilename({
        title,
        url: normalizedHref,
        suggestedFilename: raw.suggestedFilename
      }),
      status: "pending",
      downloadId: null,
      downloadedAt: null,
      error: null
    });
  });

  const queueItems = Array.from(uniqueMap.values());
  if (queueItems.length === 0) {
    return {
      ok: false,
      code: skippedCompletedCount > 0 ? "ALL_ALREADY_COMPLETED" : "NO_VALID_ITEMS",
      skippedCompletedCount,
      error:
        skippedCompletedCount > 0
          ? `เอกสารที่เลือกทั้ง ${skippedCompletedCount} รายการเคยดาวน์โหลดสำเร็จแล้ว`
          : "ไม่พบเอกสารที่มีลิงก์ HTTP/HTTPS ที่สามารถดาวน์โหลดได้",
      queueState: summarizeQueue(queues[ctxKey] || createEmptyQueue(ctxKey, siteName)),
      otherActiveQueues: getOtherActiveQueues(queues, ctxKey),
      urlStatusMap: buildUrlStatusMap(queues, history)
    };
  }

  const newQueue = {
    contextKey: ctxKey,
    siteName: siteName || "",
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    currentItemId: null,
    items: queueItems
  };

  queues[ctxKey] = newQueue;
  await saveQueues(queues);
  broadcastUpdate(ctxKey, queues, history);
  scheduleNext(0);

  return {
    ok: true,
    skippedCompletedCount,
    queueState: summarizeQueue(newQueue),
    otherActiveQueues: getOtherActiveQueues(queues, ctxKey),
    urlStatusMap: buildUrlStatusMap(queues, history)
  };
}

async function cancelQueueForContext(contextKey) {
  const { queues, history } = await readAllData();
  const queue = queues[contextKey];
  if (!queue) {
    return { ok: true, queueState: summarizeQueue(createEmptyQueue(contextKey, "")) };
  }

  const activeIds = [];
  queue.items.forEach((item) => {
    if (item.status === "pending") {
      item.status = "cancelled";
      item.error = null;
    } else if (item.status === "downloading") {
      if (typeof item.downloadId === "number") {
        activeIds.push(item.downloadId);
      }
      item.status = "cancelled";
      item.error = null;
      upsertHistoryEntry(history, item, queue);
    }
  });

  queue.status = "cancelled";
  queue.finishedAt = Date.now();
  queue.currentItemId = null;

  await saveQueues(queues);
  await saveHistory(history);

  for (const dlId of activeIds) {
    try {
      await chrome.downloads.cancel(dlId);
    } catch (_err) {
      // ข้ามหากไฟล์หยุดแล้ว
    }
  }

  broadcastUpdate(contextKey, queues, history);
  scheduleNext(100);

  return {
    ok: true,
    queueState: summarizeQueue(queue),
    otherActiveQueues: getOtherActiveQueues(queues, contextKey),
    urlStatusMap: buildUrlStatusMap(queues, history)
  };
}

async function retryFailedForContext(contextKey) {
  const { queues, history } = await readAllData();
  const queue = queues[contextKey];
  if (!queue) {
    return { ok: false, error: "ไม่พบคิวดาวน์โหลดของหน้านี้" };
  }

  let count = 0;
  queue.items.forEach((item) => {
    if (item.status === "failed") {
      item.status = "pending";
      item.downloadId = null;
      item.error = null;
      count += 1;
    }
  });

  if (count === 0) {
    return { ok: false, error: "ไม่มีไฟล์ที่ล้มเหลวสำหรับลองใหม่" };
  }

  queue.status = "running";
  queue.finishedAt = null;
  queue.currentItemId = null;

  await saveQueues(queues);
  broadcastUpdate(contextKey, queues, history);
  scheduleNext(0);

  return {
    ok: true,
    queueState: summarizeQueue(queue),
    otherActiveQueues: getOtherActiveQueues(queues, contextKey),
    urlStatusMap: buildUrlStatusMap(queues, history)
  };
}

async function clearSummaryForContext(contextKey) {
  const { queues, history } = await readAllData();
  const queue = queues[contextKey];
  if (queue && queue.status === "running") {
    return { ok: false, error: "ไม่สามารถปิดสรุปได้ขณะกำลังดาวน์โหลด" };
  }

  delete queues[contextKey];
  await saveQueues(queues);
  broadcastUpdate(contextKey, queues, history);

  return {
    ok: true,
    queueState: summarizeQueue(createEmptyQueue(contextKey, "")),
    otherActiveQueues: getOtherActiveQueues(queues, contextKey),
    urlStatusMap: buildUrlStatusMap(queues, history)
  };
}

// ตรวจสอบสถานะไฟล์จริงบนเครื่องสำหรับรายการประวัติ (ใช้ chrome.downloads.search)
async function getVerifiedHistory() {
  const { queues, history } = await readAllData();
  const checkLimit = Math.min(history.length, 60);
  let changed = false;

  for (let i = 0; i < checkLimit; i += 1) {
    const entry = history[i];
    if (entry.status !== "complete" || typeof entry.downloadId !== "number") {
      continue;
    }

    try {
      const results = await chrome.downloads.search({ id: entry.downloadId });
      const exists = Boolean(results && results.length > 0 && results[0].exists === true);
      if (entry.fileExists !== exists) {
        entry.fileExists = exists;
        changed = true;
      }
    } catch (_err) {
      if (entry.fileExists !== null) {
        entry.fileExists = null;
        changed = true;
      }
    }
  }

  if (changed) {
    await saveHistory(history);
  }

  const activeQueues = Object.values(queues)
    .filter((q) => q && q.status === "running")
    .map((q) => summarizeQueue(q));

  return {
    ok: true,
    history: history.slice(0, 120),
    activeQueues
  };
}

// ติดตามเหตุการณ์จริงจาก Chrome Downloads API
chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || !delta.state || typeof delta.id !== "number") {
    return;
  }

  const nextChromeState = delta.state.current;
  if (nextChromeState !== "complete" && nextChromeState !== "interrupted") {
    return;
  }

  withLock(async () => {
    const { queues, history } = await readAllData();
    let matchedQueue = null;
    let matchedItem = null;

    for (const q of Object.values(queues)) {
      const found = q.items.find((e) => e.downloadId === delta.id);
      if (found) {
        matchedQueue = q;
        matchedItem = found;
        break;
      }
    }

    if (!matchedQueue || !matchedItem || matchedItem.status === "cancelled") {
      return;
    }

    if (nextChromeState === "complete") {
      matchedItem.status = "complete";
      matchedItem.error = null;
    } else if (nextChromeState === "interrupted") {
      matchedItem.status = "failed";
      matchedItem.error = getFriendlyDownloadError(delta.error && delta.error.current);
    }

    if (matchedQueue.currentItemId === matchedItem.id) {
      matchedQueue.currentItemId = null;
    }

    upsertHistoryEntry(history, matchedItem, matchedQueue);
    await saveQueues(queues);
    await saveHistory(history);
    broadcastUpdate(matchedQueue.contextKey, queues, history);
    scheduleNext(DOWNLOAD_DELAY_MS);
  }).catch(() => {});
});

// รับคำสั่งจาก Popup UI
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  let promise = null;

  if (message.type === "GET_CONTEXT_STATE") {
    promise = withLock(async () => {
      const { queues, history } = await readAllData();
      const synced = await syncActiveDownloadsLocked(queues, history);
      if (synced) {
        await saveQueues(queues);
        await saveHistory(history);
      }

      // หากมีคิว running ค้างอยู่โดยไม่มีไฟล์ active ให้เดินคิวต่ออัตโนมัติ
      const hasAnyActive = Object.values(queues).some(
        (q) => q && q.status === "running" && q.items.some((i) => i.status === "downloading")
      );
      const hasAnyPending = Object.values(queues).some(
        (q) => q && q.status === "running" && q.items.some((i) => i.status === "pending")
      );
      if (!hasAnyActive && hasAnyPending) {
        scheduleNext(0);
      }

      const ctxKey = message.contextKey || "default";
      return {
        ok: true,
        queueState: summarizeQueue(queues[ctxKey] || createEmptyQueue(ctxKey, "")),
        otherActiveQueues: getOtherActiveQueues(queues, ctxKey),
        urlStatusMap: buildUrlStatusMap(queues, history)
      };
    });
  } else if (message.type === "START_DOWNLOAD") {
    promise = withLock(() => startDownloadForContext(message));
  } else if (message.type === "CANCEL_DOWNLOAD") {
    promise = withLock(() => cancelQueueForContext(message.contextKey));
  } else if (message.type === "RETRY_FAILED") {
    promise = withLock(() => retryFailedForContext(message.contextKey));
  } else if (message.type === "CLEAR_QUEUE_SUMMARY") {
    promise = withLock(() => clearSummaryForContext(message.contextKey));
  } else if (message.type === "GET_HISTORY") {
    promise = withLock(getVerifiedHistory);
  }

  if (!promise) {
    return false;
  }

  promise
    .then((res) => sendResponse(res))
    .catch(() => {
      sendResponse({ ok: false, error: "ไม่สามารถติดต่อระบบดาวน์โหลดเบื้องหลังได้" });
    });

  return true;
});

function reconcileOnWake() {
  withLock(async () => {
    const { queues, history } = await readAllData();
    const synced = await syncActiveDownloadsLocked(queues, history);
    if (synced) {
      await saveQueues(queues);
      await saveHistory(history);
    }
    const hasPending = Object.values(queues).some(
      (q) => q && q.status === "running" && q.items.some((i) => i.status === "pending")
    );
    if (hasPending) {
      scheduleNext(DOWNLOAD_DELAY_MS);
    }
  }).catch(() => {});
}

chrome.runtime.onStartup.addListener(reconcileOnWake);
chrome.runtime.onInstalled.addListener(reconcileOnWake);
