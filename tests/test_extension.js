const assert = require("node:assert/strict");
const { test } = require("node:test");

const DCAI = require("../extension/lib.js");

const jwt = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;

test("dates use the formats Costco expects", () => {
  assert.equal(DCAI.receiptsDate("2026-03-05"), "3/05/2026");
  assert.equal(DCAI.onlineDate("2026-03-05"), "2026-3-05");
});

test("chunks cover the period without gaps or overlaps", () => {
  assert.deepEqual(DCAI.splitDateChunks("2026-01-01", "2026-01-01"), [["2026-01-01", "2026-01-01"]]);
  const chunks = DCAI.splitDateChunks("2024-01-01", "2026-12-22");
  assert.equal(chunks[0][0], "2024-01-01");
  assert.equal(chunks.at(-1)[1], "2026-12-22");
  for (let i = 1; i < chunks.length; i++) {
    assert.equal(Date.parse(chunks[i][0]) - Date.parse(chunks[i - 1][1]), 864e5);
  }
});

test("gas receipts use the fuel document type", () => {
  assert.equal(DCAI.detailDocumentType({ receiptType: "Gas Station" }), "fuel");
  assert.equal(DCAI.detailDocumentType({ documentType: "FuelReceipts" }), "fuel");
  assert.equal(DCAI.detailDocumentType({ receiptType: "In-Warehouse" }), "warehouse");
});

test("token lifetime is read from the JWT and unreadable tokens give null", () => {
  assert.equal(DCAI.tokenTtl(jwt({ exp: 1100 }), 1000 * 1000), 100);
  assert.equal(DCAI.tokenTtl(jwt({}), 0), null);
  assert.equal(DCAI.tokenTtl(null), null);
  assert.equal(DCAI.tokenTtl("garbage"), null);
});
