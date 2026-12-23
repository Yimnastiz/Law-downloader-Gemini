// สคริปต์สแกนหาลิงก์ไฟล์ PDF ภายในหน้าเว็บไซต์ปัจจุบัน
// ทำงานภายใต้สิทธิ์ชั่วคราว (activeTab + scripting) เมื่อผู้ใช้กดปุ่มสแกนเท่านั้น
(() => {
  const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

  function cleanText(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  // ดึงชื่อไฟล์จาก URL เพื่อใช้เป็นชื่อเอกสารสำรอง
  function getFilenameFromUrl(urlObj) {
    try {
      const segments = urlObj.pathname.split("/").filter(Boolean);
      const lastSegment = segments[segments.length - 1] || "";
      return decodeURIComponent(lastSegment) || urlObj.hostname || "เอกสาร PDF";
    } catch (_err) {
      return urlObj.pathname || "เอกสาร PDF";
    }
  }

  // แปลง URL แบบ Relative ให้เป็น URL แบบเต็ม และตรวจสอบว่าเป็นโปรโตคอลที่รองรับหรือไม่
  function resolveValidUrl(rawUrl) {
    if (!rawUrl) {
      return null;
    }

    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return null;
    }

    try {
      const resolved = new URL(trimmed, document.baseURI);
      if (!ALLOWED_PROTOCOLS.has(resolved.protocol)) {
        return null;
      }
      return resolved;
    } catch (_err) {
      return null;
    }
  }

  // สร้างคีย์สำหรับกันลิงก์ซ้ำ (ตัด #page=... ออกเพื่อให้ไฟล์เดียวกันนับครั้งเดียว)
  function getDedupeKey(urlObj) {
    const normalized = new URL(urlObj.href);
    normalized.hash = "";
    return normalized.href;
  }

  // ตรวจสอบว่า URL หรือชนิดของ element เป็นไฟล์ PDF หรือไม่
  function isPdfCandidate(urlObj, typeAttr) {
    const lowerPath = urlObj.pathname.toLowerCase();
    const lowerType = (typeAttr || "").toLowerCase().trim();

    if (lowerPath.endsWith(".pdf")) {
      return true;
    }

    if (lowerType === "application/pdf") {
      return true;
    }

    return false;
  }

  // เลือกชื่อเอกสารที่ดีที่สุดจาก element
  function extractTitle(element, urlObj) {
    const text = cleanText(element.textContent);
    if (text) {
      return text;
    }

    const titleAttr = cleanText(element.getAttribute("title"));
    if (titleAttr) {
      return titleAttr;
    }

    const ariaLabel = cleanText(element.getAttribute("aria-label"));
    if (ariaLabel) {
      return ariaLabel;
    }

    const downloadAttr = cleanText(element.getAttribute("download"));
    if (downloadAttr) {
      return downloadAttr;
    }

    return getFilenameFromUrl(urlObj);
  }

  // จัดโครงสร้างข้อมูลเอกสารให้รองรับการเพิ่มข้อมูลเฉพาะเว็บไซต์ในอนาคต
  // (ไม่กำหนดหมวดหมู่หรือวันที่ขึ้นมาเอง หากยังไม่ได้ดึงจากเว็บไซต์จริง)
  function createDocumentRecord({ title, url, source, siteId }) {
    return {
      id: url,
      title,
      url,
      fileType: "PDF",
      source,
      siteId: siteId || "default",
      category: null,
      subCategory: null,
      publishedDate: null,
      issue: null,
      metadata: {}
    };
  }

  // สแกนพื้นฐานจากโครงสร้าง DOM ของหน้าเว็บไซต์ปัจจุบัน
  function scanDomForPdfs(siteId) {
    const foundMap = new Map();

    function addCandidate(rawUrl, element, source, typeAttr) {
      const urlObj = resolveValidUrl(rawUrl);
      if (!urlObj) {
        return;
      }

      if (!isPdfCandidate(urlObj, typeAttr)) {
        return;
      }

      const key = getDedupeKey(urlObj);
      if (foundMap.has(key)) {
        return;
      }

      foundMap.set(
        key,
        createDocumentRecord({
          title: extractTitle(element, urlObj),
          url: key,
          source,
          siteId
        })
      );
    }

    // 1. ค้นหาจากแท็ก <a> ทั้งหมดที่มี href
    const links = document.querySelectorAll("a[href]");
    links.forEach((anchor) => {
      addCandidate(
        anchor.getAttribute("href"),
        anchor,
        "link",
        anchor.getAttribute("type")
      );
    });

    // 2. ค้นหาจากแท็กฝังเอกสาร PDF เช่น <embed>, <object>, <iframe>
    const embeds = document.querySelectorAll("embed[src]");
    embeds.forEach((embed) => {
      addCandidate(
        embed.getAttribute("src"),
        embed,
        "embed",
        embed.getAttribute("type")
      );
    });

    const objects = document.querySelectorAll("object[data]");
    objects.forEach((obj) => {
      addCandidate(
        obj.getAttribute("data"),
        obj,
        "embed",
        obj.getAttribute("type")
      );
    });

    const iframes = document.querySelectorAll("iframe[src]");
    iframes.forEach((frame) => {
      addCandidate(frame.getAttribute("src"), frame, "embed", "");
    });

    return Array.from(foundMap.values());
  }

  const pageUrlObj = new URL(window.location.href);
  const adapterRegistry = globalThis.__LAW_DOWNLOADER_ADAPTERS__;
  const adapter = adapterRegistry
    ? adapterRegistry.findAdapter(pageUrlObj)
    : {
        id: "default",
        name: "ตัวสแกนทั่วไป",
        emptyHint: "ไม่พบลิงก์ไฟล์ PDF ในโครงสร้างหน้าเว็บปัจจุบัน"
      };

  const context = {
    document,
    url: pageUrlObj,
    scanDomForPdfs: () => scanDomForPdfs(adapter.id),
    createDocumentRecord
  };

  // ถ้า Site Adapter ในอนาคตกำหนดฟังก์ชัน scan() ของตัวเองไว้ ให้เรียกใช้งานได้ทันที
  const documents =
    typeof adapter.scan === "function"
      ? adapter.scan(context)
      : scanDomForPdfs(adapter.id);

  const contextUtils = globalThis.__LAW_DOWNLOADER_CONTEXT__;
  const contextKey = contextUtils
    ? contextUtils.buildContextKey(pageUrlObj.href)
    : pageUrlObj.href;
  const resultFingerprint = contextUtils
    ? contextUtils.buildResultFingerprint(documents)
    : String(documents.length);

  return {
    ok: true,
    contextKey,
    resultFingerprint,
    scannedAt: Date.now(),
    siteName: cleanText(document.title) || pageUrlObj.hostname || "หน้าเว็บปัจจุบัน",
    pageUrl: pageUrlObj.href,
    adapterId: adapter.id,
    adapterName: adapter.name,
    limitationNote: adapter.limitationNote || "",
    emptyHint: adapter.emptyHint || "",
    documents
  };
})();
