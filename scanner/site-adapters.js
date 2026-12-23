// ระบบ Site Adapter สำหรับรองรับการเพิ่มกฎการสแกนเฉพาะเว็บไซต์ในอนาคต
// หมายเหตุ: ไม่มีการสร้าง URL เอกสารจากการคาดเดา และไม่มีข้อมูลตัวอย่างปะปนในผลการสแกนจริง
(function (global) {
  function isHostOrSubdomain(hostname, domain) {
    const host = (hostname || "").toLowerCase();
    const target = domain.toLowerCase();
    return host === target || host.endsWith("." + target);
  }

  const adapters = [
    {
      id: "ratchakitcha",
      name: "ราชกิจจานุเบกษา",
      matches(urlObj) {
        return isHostOrSubdomain(urlObj.hostname, "ratchakitcha.soc.go.th");
      },
      // แสดงคำแนะนำเฉพาะกรณีไม่พบลิงก์ PDF จากโครงสร้างหน้าเว็บปัจจุบัน
      emptyHint:
        "หากไม่พบเอกสารในหน้านี้ เว็บไซต์ราชกิจจานุเบกษาอาจโหลดรายการเอกสารด้วย JavaScript/API หรือต้องเข้าไปยังหน้ารายละเอียดเอกสารก่อนสแกน"
    },
    {
      id: "admincourt",
      name: "ศาลปกครอง",
      matches(urlObj) {
        return isHostOrSubdomain(urlObj.hostname, "admincourt.go.th");
      },
      scan(context) {
        if (
          global.__LAW_DOWNLOADER_ADMINCOURT__ &&
          typeof global.__LAW_DOWNLOADER_ADMINCOURT__.scan === "function"
        ) {
          return global.__LAW_DOWNLOADER_ADMINCOURT__.scan(context);
        }
        return context.scanDomForPdfs();
      },
      emptyHint:
        "หากไม่พบเอกสารในหน้านี้ เว็บไซต์ศาลปกครองอาจสร้างลิงก์ไฟล์ PDF ด้วย JavaScript/API แบบไดนามิก ซึ่งยังไม่รองรับการดักจับ API ในขั้นตอนนี้"
    },
    {
      id: "supremecourt",
      name: "ศาลฎีกา",
      matches(urlObj) {
        return isHostOrSubdomain(urlObj.hostname, "deka.supremecourt.or.th");
      },
      // ข้อจำกัดที่ทราบอยู่แล้วของเว็บไซต์ศาลฎีกา
      limitationNote:
        "หมายเหตุ: เว็บไซต์ศาลฎีกามักแสดงคำพิพากษาเป็นข้อความและมีปุ่มพิมพ์ ระบบแปลงข้อความเป็น PDF ยังไม่รองรับในขั้นตอนที่ 2",
      emptyHint:
        "ไม่พบลิงก์ไฟล์ PDF โดยตรง เนื่องจากคำพิพากษาศาลฎีกามักแสดงเป็นข้อความหน้าเว็บ (ยังไม่รองรับการแปลงข้อความเป็น PDF)"
    }
  ];

  // ค้นหา Adapter ที่ตรงกับเว็บไซต์ปัจจุบัน หากไม่ตรงจะคืนค่า Adapter ทั่วไป
  function findAdapter(urlObj) {
    const matched = adapters.find((adapter) => {
      try {
        return adapter.matches(urlObj);
      } catch (_err) {
        return false;
      }
    });

    if (matched) {
      return matched;
    }

    return {
      id: "default",
      name: "ตัวสแกนทั่วไป",
      matches() {
        return true;
      },
      emptyHint:
        "ไม่พบลิงก์ไฟล์ PDF ในโครงสร้างหน้าเว็บปัจจุบัน (บางเว็บไซต์อาจโหลดลิงก์ด้วย JavaScript หรือ API)"
    };
  }

  global.__LAW_DOWNLOADER_ADAPTERS__ = {
    list: adapters,
    findAdapter
  };
})(globalThis);
