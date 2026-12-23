// ฟังก์ชันกลางสำหรับสร้างตัวระบุบริบทหน้าเว็บ (Page Context Key)
// และลายนิ้วมือผลการสแกน (Result Fingerprint) เพื่อไม่ให้ข้อมูลต่างหน้าปะปนกัน
(function (global) {
  // สร้าง contextKey จาก origin + pathname + query parameters ที่เรียงลำดับแล้ว
  // ไม่ใช้เฉพาะ domain และไม่ใช้ tabId เพื่อให้รองรับหลายแท็บและการปิดเปิด Chrome ใหม่
  function buildContextKey(rawUrl) {
    if (!rawUrl) {
      return "";
    }

    try {
      const parsed = new URL(rawUrl);
      parsed.hash = "";

      // เรียงลำดับ query params เพื่อให้ URL เดียวกันที่พารามิเตอร์สลับที่กันยังเป็นบริบทเดียวกัน
      const sortedEntries = Array.from(parsed.searchParams.entries()).sort((a, b) => {
        if (a[0] !== b[0]) {
          return a[0].localeCompare(b[0]);
        }
        return a[1].localeCompare(b[1]);
      });

      const normalizedSearch = new URLSearchParams(sortedEntries).toString();
      const pathname = parsed.pathname || "/";
      return normalizedSearch
        ? `${parsed.origin}${pathname}?${normalizedSearch}`
        : `${parsed.origin}${pathname}`;
    } catch (_err) {
      return String(rawUrl).trim();
    }
  }

  // สร้างลายนิ้วมือแบบสั้นจากรายการ URL เพื่อตรวจว่าผลสแกนบน URL เดิมเปลี่ยนแปลงหรือไม่
  function buildResultFingerprint(documents) {
    if (!Array.isArray(documents) || documents.length === 0) {
      return "0:empty";
    }

    const sortedUrls = documents
      .map((doc) => (doc && doc.url ? String(doc.url) : ""))
      .filter(Boolean)
      .sort();

    const joined = sortedUrls.join("\n");
    // FNV-1a 32-bit hash (เบา เร็ว ไม่ต้องพึ่งไลบรารีภายนอก)
    let hash = 2166116261;
    for (let i = 0; i < joined.length; i += 1) {
      hash ^= joined.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    return `${sortedUrls.length}:${(hash >>> 0).toString(16)}`;
  }

  global.__LAW_DOWNLOADER_CONTEXT__ = {
    buildContextKey,
    buildResultFingerprint
  };
})(globalThis);
