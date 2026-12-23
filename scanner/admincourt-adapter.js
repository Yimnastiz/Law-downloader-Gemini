// ตัวจัดการดึงข้อมูลเฉพาะเว็บไซต์ศาลปกครอง (Admin Court Adapter)
// หมายเหตุสำคัญ: ไม่ใช้ CSS Selector ที่คาดเดาขึ้นมาเอง
// และไม่เดาหมายเลขคดีจาก URL — จะจับคู่ข้อมูลเฉพาะจากข้อความหัวข้อคดีจริงที่ครอบลิงก์นั้นอยู่เท่านั้น
(function (global) {
  const BLACK_CASE_REGEX = /คดีหมายเลขดำ(?:ที่)?\s*([ก-ฮa-zA-Z.]*\s*\d+\s*\/\s*\d{4})/g;
  const RED_CASE_REGEX = /คดีหมายเลขแดง(?:ที่)?\s*([ก-ฮa-zA-Z.]*\s*\d+\s*\/\s*\d{4})/g;
  const COURT_REGEX = /(ศาลปกครอง(?:สูงสุด|กลาง|ชั้นต้น|[ก-ฮ]+(?:\s*[ก-ฮ]+)?))/;
  const CASE_TYPE_REGEX = /(งานคดี[ก-ฮa-zA-Z\s]{1,35})/;
  const SUBJECT_REGEX = /(?:ชื่อเรื่อง|เรื่อง)\s*[:：]?\s*([^\n]{3,140})/;
  const FILE_SIZE_REGEX = /(\d+(?:\.\d+)?\s*(?:KB|MB|GB))/i;

  function cleanText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function cleanMultilineText(text) {
    return String(text || "")
      .replace(/\r/g, "")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  function collectUniqueMatches(text, regex) {
    const found = new Set();
    const re = new RegExp(regex.source, regex.flags);
    let match = re.exec(text);
    while (match) {
      const value = cleanText(match[1]);
      if (value) {
        found.add(value);
      }
      match = re.exec(text);
    }
    return Array.from(found);
  }

  // จัดรูปแบบหมายเลขคดีให้ใช้เป็นส่วนหนึ่งของชื่อไฟล์ได้อย่างปลอดภัยบน Windows (เช่น ฟ. 140/2569 -> ฟ.140-2569)
  function formatCaseNoForFilename(caseNo) {
    return cleanText(caseNo)
      .replace(/\s+/g, "")
      .replace(/[\/\\]/g, "-");
  }

  // แยกประเภทเอกสารจากข้อความของลิงก์จริง
  function extractDocType(linkText) {
    const text = cleanText(linkText)
      .replace(/\(?\d+(?:\.\d+)?\s*(?:KB|MB|GB)\)?/gi, "")
      .replace(/^เอกสาร\s*/i, "")
      .trim();
    return text || "เอกสาร";
  }

  // ค้นหากล่องครอบ (ancestor) ที่เล็กที่สุดซึ่งมีข้อมูลหมายเลขคดีของลิงก์นั้นจริง
  // หากกล่องใดมีหมายเลขคดีมากกว่า 1 คดีปะปนกัน จะหยุดทันทีเพื่อไม่ให้จับคู่ข้ามคดี
  function findEnclosingCaseContainer(anchorEl) {
    let current = anchorEl.parentElement;
    let steps = 0;

    while (current && current !== document.body && steps < 10) {
      const rawText = cleanMultilineText(current.innerText || current.textContent || "");
      if (rawText.length > 0 && rawText.length < 2500) {
        const blackMatches = collectUniqueMatches(rawText, BLACK_CASE_REGEX);
        const redMatches = collectUniqueMatches(rawText, RED_CASE_REGEX);

        // หากพบหลายคดีรวมอยู่ในกล่องเดียวกัน แสดงว่าขึ้นสูงเกินไปแล้ว ให้หยุด
        if (blackMatches.length > 1 || redMatches.length > 1) {
          return null;
        }

        if (blackMatches.length === 1 || redMatches.length === 1) {
          return {
            text: rawText,
            blackCaseNo: blackMatches[0] || null,
            redCaseNo: redMatches[0] || null
          };
        }
      }

      current = current.parentElement;
      steps += 1;
    }

    return null;
  }

  function extractCaseMetadata(anchorEl, rawLinkText) {
    const fileSizeMatch =
      cleanText(rawLinkText).match(FILE_SIZE_REGEX) ||
      cleanText(anchorEl.parentElement ? anchorEl.parentElement.textContent : "").match(
        FILE_SIZE_REGEX
      );
    const fileSize = fileSizeMatch ? cleanText(fileSizeMatch[1]).toUpperCase() : null;
    const docType = extractDocType(rawLinkText);

    const container = findEnclosingCaseContainer(anchorEl);
    if (!container) {
      return {
        court: null,
        caseType: null,
        blackCaseNo: null,
        redCaseNo: null,
        caseSubject: null,
        docType,
        fileSize,
        groupKey: null,
        suggestedFilename: null
      };
    }

    const courtMatch = container.text.match(COURT_REGEX);
    const caseTypeMatch = container.text.match(CASE_TYPE_REGEX);
    const subjectMatch = container.text.match(SUBJECT_REGEX);

    const court = courtMatch ? cleanText(courtMatch[1]) : null;
    const caseType = caseTypeMatch ? cleanText(caseTypeMatch[1]) : null;
    const caseSubject = subjectMatch ? cleanText(subjectMatch[1]) : null;
    const blackCaseNo = container.blackCaseNo;
    const redCaseNo = container.redCaseNo;

    // ใช้หมายเลขคดีแดงเป็นชื่อหลักก่อน หากไม่มีจึงใช้หมายเลขคดีดำ
    const primaryCaseNo = redCaseNo || blackCaseNo;
    const groupKey = primaryCaseNo ? `admincourt:${formatCaseNoForFilename(primaryCaseNo)}` : null;

    let suggestedFilename = null;
    if (primaryCaseNo) {
      const safeDocType = docType.replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim() || "เอกสาร";
      suggestedFilename = `${safeDocType}_${formatCaseNoForFilename(primaryCaseNo)}.pdf`;
    }

    return {
      court,
      caseType,
      blackCaseNo,
      redCaseNo,
      caseSubject,
      docType,
      fileSize,
      groupKey,
      suggestedFilename
    };
  }

  function scanAdminCourt(context) {
    const baseDocs = context.scanDomForPdfs();
    const anchorByNormalizedUrl = new Map();

    // จับคู่กลับไปยังแท็ก <a> จริงเพื่ออ่านกล่องหัวข้อคดีที่ครอบอยู่
    const anchors = context.document.querySelectorAll("a[href]");
    anchors.forEach((anchor) => {
      const rawHref = anchor.getAttribute("href");
      if (!rawHref) {
        return;
      }
      try {
        const resolved = new URL(rawHref.trim(), context.document.baseURI);
        resolved.hash = "";
        if (!anchorByNormalizedUrl.has(resolved.href)) {
          anchorByNormalizedUrl.set(resolved.href, anchor);
        }
      } catch (_err) {
        // ข้ามลิงก์ที่ไม่ถูกต้อง
      }
    });

    return baseDocs.map((doc) => {
      const anchorEl = anchorByNormalizedUrl.get(doc.url);
      if (!anchorEl) {
        return doc;
      }

      const meta = extractCaseMetadata(anchorEl, doc.title);
      const primaryCaseNo = meta.redCaseNo || meta.blackCaseNo;

      // หากดึงหมายเลขคดีได้จริง ให้ปรับชื่อเอกสารให้อ่านแยกคดีได้ชัดเจน
      const displayTitle = primaryCaseNo
        ? `${meta.docType} · ${meta.redCaseNo ? `คดีแดง ${meta.redCaseNo}` : `คดีดำ ${meta.blackCaseNo}`}`
        : doc.title;

      return {
        ...doc,
        title: displayTitle,
        court: meta.court,
        caseType: meta.caseType,
        blackCaseNo: meta.blackCaseNo,
        redCaseNo: meta.redCaseNo,
        caseSubject: meta.caseSubject,
        docType: meta.docType,
        fileSize: meta.fileSize,
        groupKey: meta.groupKey,
        suggestedFilename: meta.suggestedFilename,
        metadata: {
          ...(doc.metadata || {}),
          court: meta.court,
          caseType: meta.caseType,
          blackCaseNo: meta.blackCaseNo,
          redCaseNo: meta.redCaseNo,
          caseSubject: meta.caseSubject,
          docType: meta.docType,
          fileSize: meta.fileSize
        }
      };
    });
  }

  global.__LAW_DOWNLOADER_ADMINCOURT__ = {
    scan: scanAdminCourt
  };
})(globalThis);
