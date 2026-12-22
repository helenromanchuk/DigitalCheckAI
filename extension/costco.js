// Content script (isolated world): waits for the sign-in, downloads receipts and saves them to a file.
(async () => {
  if (globalThis.__dcaiRunning) return;
  globalThis.__dcaiRunning = true;

  const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
  // Time for the page's Kasada script to start before the first request
  const PAGE_SETTLE_MS = 5000;
  const REQUEST_PAUSE_MS = 300;
  const RETRY_DELAYS_MS = [3000, 10000];
  const MAX_FAILURES_IN_A_ROW = 3;
  const MAX_RUNS = 3;
  const ONLINE_PAGE_SIZE = 10;
  const ONLINE_WAREHOUSE = "847";

  // Same queries as in app/scraper/costco_client.py
  const RECEIPTS_LIST = `
query receiptsWithCounts($startDate: String!, $endDate: String!, $documentType: String!, $documentSubType: String!) {
  receiptsWithCounts(startDate: $startDate, endDate: $endDate, documentType: $documentType, documentSubType: $documentSubType) {
    inWarehouse
    gasStation
    carWash
    receipts {
      warehouseName
      receiptType
      documentType
      transactionDateTime
      transactionBarcode
      transactionType
      total
      totalItemCount
    }
  }
}
`;

  const RECEIPT_DETAIL = `
query receiptsWithCounts($barcode: String!, $documentType: String!) {
  receiptsWithCounts(barcode: $barcode, documentType: $documentType) {
    receipts {
      warehouseName
      receiptType
      documentType
      transactionDateTime
      transactionDate
      companyNumber
      warehouseNumber
      operatorNumber
      warehouseShortName
      registerNumber
      transactionNumber
      transactionType
      transactionBarcode
      total
      warehouseAddress1
      warehouseAddress2
      warehouseCity
      warehouseState
      warehouseCountry
      warehousePostalCode
      totalItemCount
      subTotal
      taxes
      invoiceNumber
      sequenceNumber
      itemArray {
        itemNumber
        itemDescription01
        frenchItemDescription1
        itemDescription02
        frenchItemDescription2
        itemIdentifier
        itemDepartmentNumber
        unit
        amount
        taxFlag
        merchantID
        entryMethod
        transDepartmentNumber
        fuelUnitQuantity
        fuelGradeCode
        itemUnitPriceAmount
        fuelUomCode
        fuelUomDescription
        fuelUomDescriptionFr
        fuelGradeDescription
        fuelGradeDescriptionFr
      }
      tenderArray {
        tenderTypeCode
        tenderDescription
        amountTender
      }
    }
  }
}
`;

  const ONLINE_LIST = `
query getOnlineOrders($startDate: String!, $endDate: String!, $pageNumber: Int, $pageSize: Int, $warehouseNumber: String!) {
  getOnlineOrders(startDate: $startDate, endDate: $endDate, pageNumber: $pageNumber, pageSize: $pageSize, warehouseNumber: $warehouseNumber) {
    pageNumber
    pageSize
    totalNumberOfRecords
    bcOrders {
      orderHeaderId
      orderPlacedDate: orderedDate
      orderNumber: sourceOrderNumber
      orderTotal
      status
    }
  }
}
`;

  const ONLINE_DETAIL = `
query getOrderDetails($orderNumbers: [String]) {
  getOrderDetails(orderNumbers: $orderNumbers) {
    warehouseNumber
    orderNumber: sourceOrderNumber
    orderPlacedDate: orderedDate
    status
    merchandiseTotal
    shippingAndHandling
    orderTax: uSTaxTotal1
    discountAmount
    orderTotal
    orderShipTos {
      orderLineItems {
        itemNumber
        itemDescription: sourceItemDescription
        unitPrice
        quantity: orderedTotalQuantity
        merchandiseTotal: merchandiseTotalAmount
        lineItemId
        isFeeItem
      }
    }
  }
}
`;

  // An error after which further requests make no sense
  class StopError extends Error {}

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const send = async (type) => {
    const response = await chrome.runtime.sendMessage({ type });
    if (response?.error) throw new Error(response.error);
    return response?.result;
  };
  const tokenTtl = () => DCAI.tokenTtl(localStorage.getItem("idToken"));

  let cancelled = false;

  function createPanel() {
    const host = document.createElement("div");
    host.id = "dcai-panel";
    host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647";
    const root = host.attachShadow({ mode: "open" });
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText =
      "width:300px;padding:16px;border-radius:10px;background:#0f172a;color:#fff;" +
      "font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)";
    const title = document.createElement("strong");
    title.textContent = "DigitalCheckAI";
    const text = document.createElement("div");
    text.style.cssText = "margin:8px 0 12px;white-space:pre-line";
    const button = document.createElement("button");
    button.style.cssText =
      "padding:7px 12px;border:0;border-radius:6px;background:#fff;color:#0f172a;font:inherit;cursor:pointer";
    box.append(title, text, button);
    root.append(box);
    document.body.append(host);
    return {
      show(message) {
        text.textContent = message;
      },
      button(label, onClick) {
        button.textContent = label;
        button.onclick = onClick;
      },
      close: () => host.remove(),
    };
  }

  let requestId = 0;
  function pageRequest(query, variables) {
    return new Promise((resolve) => {
      const id = `${Date.now()}-${++requestId}`;
      const onMessage = (event) => {
        if (event.source !== window || event.data?.type !== "dcai-response" || event.data.id !== id) return;
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      };
      window.addEventListener("message", onMessage);
      window.postMessage({ type: "dcai-request", id, query, variables }, window.location.origin);
    });
  }

  async function graphql(query, variables) {
    for (let attempt = 0; ; attempt++) {
      if (cancelled) throw new StopError("Остановлено.");
      const ttl = tokenTtl();
      if (ttl === null || ttl <= 0) throw new StopError("Сессия Costco истекла. Войдите снова и повторите скачивание.");

      const { status, text } = await pageRequest(query, variables);
      if (status === 200) {
        let payload;
        try {
          payload = JSON.parse(text);
        } catch {
          throw new Error("Costco вернул не JSON");
        }
        if (payload.errors?.length) throw new Error(payload.errors.map((e) => e.message).join("; "));
        await sleep(REQUEST_PAUSE_MS);
        return payload.data || {};
      }
      if (attempt >= RETRY_DELAYS_MS.length) {
        const blocked = [403, 404, 429].includes(status) ? ", вероятно, запрос отклонила защита сайта" : "";
        throw new Error(status ? `Costco вернул HTTP ${status}${blocked}` : `Нет ответа от Costco (${text})`);
      }
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  async function listReceipts(job) {
    const byBarcode = new Map();
    for (const [from, to] of DCAI.splitDateChunks(job.startDate, job.endDate)) {
      const data = await graphql(RECEIPTS_LIST, {
        startDate: DCAI.receiptsDate(from),
        endDate: DCAI.receiptsDate(to),
        documentType: "all",
        documentSubType: "all",
      });
      for (const receipt of data.receiptsWithCounts?.receipts || []) {
        if (receipt.transactionBarcode) byBarcode.set(receipt.transactionBarcode, receipt);
      }
    }
    return [...byBarcode.values()];
  }

  async function listOnlineOrders(job) {
    const numbers = new Set();
    for (const [from, to] of DCAI.splitDateChunks(job.startDate, job.endDate)) {
      for (let pageNumber = 1; ; pageNumber++) {
        const data = await graphql(ONLINE_LIST, {
          startDate: DCAI.onlineDate(from),
          endDate: DCAI.onlineDate(to),
          pageNumber,
          pageSize: ONLINE_PAGE_SIZE,
          warehouseNumber: ONLINE_WAREHOUSE,
        });
        const groups = [].concat(data.getOnlineOrders || []);
        const batch = groups.flatMap((group) => group.bcOrders || []);
        for (const order of batch) if (order.orderNumber) numbers.add(String(order.orderNumber));
        const total = Math.max(0, ...groups.map((group) => group.totalNumberOfRecords || 0));
        if (!batch.length || pageNumber * ONLINE_PAGE_SIZE >= total) break;
      }
    }
    return [...numbers];
  }

  // Fills `result` as it goes, so whatever was downloaded before a stop can still be saved
  async function download(job, result, panel) {
    let failuresInARow = 0;
    async function details(entries, label, fetchOne, target, idOf) {
      for (const [index, entry] of entries.entries()) {
        panel.show(`${label} ${index + 1} из ${entries.length}\nНе закрывайте эту вкладку.`);
        try {
          const full = await fetchOne(entry);
          if (!full) throw new Error("Пустой ответ");
          target.push(full);
          failuresInARow = 0;
        } catch (err) {
          if (err instanceof StopError) throw err;
          // Left out of the file on purpose: importing a receipt without items would erase the stored ones
          result.failed.push({ id: idOf(entry), error: err.message });
          if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) throw new StopError(`Слишком много ошибок подряд. ${err.message}`);
        }
      }
    }

    panel.show("Получаем список чеков…");
    await details(
      await listReceipts(job),
      "Чек",
      async (receipt) => {
        const data = await graphql(RECEIPT_DETAIL, {
          barcode: receipt.transactionBarcode,
          documentType: DCAI.detailDocumentType(receipt),
        });
        return data.receiptsWithCounts?.receipts?.[0];
      },
      result.receipts,
      (receipt) => receipt.transactionBarcode,
    );

    panel.show("Получаем список онлайн-заказов…");
    await details(
      await listOnlineOrders(job),
      "Онлайн-заказ",
      async (number) => [].concat((await graphql(ONLINE_DETAIL, { orderNumbers: [number] })).getOrderDetails || [])[0],
      result.bcOrders,
      (number) => number,
    );
  }

  function saveFile(result, job) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `costco-${job.startDate}_${job.endDate}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  const job = await send("job");
  if (!job) return;
  const panel = createPanel();
  panel.button("Остановить", () => {
    cancelled = true;
    panel.show("Останавливаем…");
  });

  const result = { source: "costco", complete: false, error: null, failed: [], receipts: [], bcOrders: [] };
  try {
    while (!(tokenTtl() > 60)) {
      if (cancelled) throw new StopError("Остановлено.");
      if (Date.now() - job.startedAt > LOGIN_TIMEOUT_MS) throw new StopError("Не дождались входа в аккаунт Costco.");
      panel.show("Войдите в аккаунт Costco. Скачивание начнётся само.");
      await sleep(1500);
    }
    // After the sign-in the site may land on another page; Kasada is only certain to run on the orders page
    if (!location.href.toLowerCase().includes("ordersandpurchases") && !job.reopened) {
      panel.show("Открываем страницу заказов…");
      await send("reopen");
      return;
    }
    if (job.runs >= MAX_RUNS) throw new StopError("Страница Costco несколько раз перезагрузилась, скачивание прервано.");
    await send("run");
    panel.show("Готовимся к скачиванию…");
    await sleep(PAGE_SETTLE_MS);
    await download(job, result, panel);
    result.complete = result.failed.length === 0;
  } catch (err) {
    result.error = err.message;
  }

  await send("finish");
  const saved = result.receipts.length + result.bcOrders.length;
  const lines = [result.error ? `Не завершено: ${result.error}` : "Готово."];
  lines.push(`Чеков: ${result.receipts.length}, онлайн-заказов: ${result.bcOrders.length}, с ошибкой: ${result.failed.length}.`);
  if (saved) {
    lines.push("Файл сохранён в загрузках.");
    saveFile(result, job);
  }
  panel.show(lines.join("\n"));
  panel.button("Закрыть", panel.close);
})();
