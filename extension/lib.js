// Pure helpers shared by the popup, the content script and the Node tests.
(() => {
  const DAY_MS = 864e5;
  const pad = (n) => String(n).padStart(2, "0");
  const parts = (iso) => iso.split("-").map(Number);

  const DCAI = {
    localIsoDate: (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,

    // Date formats the site itself sends: M/DD/YYYY for receipts, YYYY-M-DD for online orders
    receiptsDate(iso) {
      const [y, m, d] = parts(iso);
      return `${m}/${pad(d)}/${y}`;
    },
    onlineDate(iso) {
      const [y, m, d] = parts(iso);
      return `${y}-${m}-${pad(d)}`;
    },

    // Splits a period into inclusive chunks; computed in UTC so daylight saving can't shift a day
    splitDateChunks(startIso, endIso, maxDays = 180) {
      const end = Date.parse(endIso);
      const chunks = [];
      for (let cur = Date.parse(startIso); cur <= end;) {
        const next = Math.min(cur + maxDays * DAY_MS, end);
        chunks.push([new Date(cur).toISOString().slice(0, 10), new Date(next).toISOString().slice(0, 10)]);
        cur = next + DAY_MS;
      }
      return chunks;
    },

    detailDocumentType: (receipt) =>
      /fuel/i.test(receipt.documentType || "") || /gas/i.test(receipt.receiptType || "") ? "fuel" : "warehouse",

    // Seconds until the JWT expires; null if there is no token or it can't be read
    tokenTtl(token, nowMs = Date.now()) {
      try {
        const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        return Number.isFinite(payload.exp) ? Math.floor(payload.exp - nowMs / 1000) : null;
      } catch {
        return null;
      }
    },
  };

  globalThis.DCAI = DCAI;
  if (typeof module !== "undefined") module.exports = DCAI;
})();
