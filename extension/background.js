// Keeps the current job and injects the scripts into its Costco tab after every page load:
// signing in navigates away and back, which removes anything injected earlier.
// The job lives in storage because Chrome stops an idle service worker at any time.
const ORDERS_URL =
  "https://www.costco.com/myaccount/#/app/4900eb1f-0c10-4bd9-99c3-c59e6c1ecebf/ordersandpurchases";

const getJob = async () => (await chrome.storage.session.get("job")).job;
const setJob = (job) => chrome.storage.session.set({ job });

async function start({ startDate, endDate }) {
  const tab = await chrome.tabs.create({ url: "about:blank" });
  await setJob({ tabId: tab.id, startDate, endDate, startedAt: Date.now(), reopened: false, runs: 0 });
  await chrome.tabs.update(tab.id, { url: ORDERS_URL });
}

async function inject(tabId) {
  const target = { tabId };
  // Kasada patches the page's own XMLHttpRequest, so requests must be sent from the page's world
  await chrome.scripting.executeScript({ target, world: "MAIN", files: ["page-xhr.js"] });
  await chrome.scripting.executeScript({ target, files: ["lib.js", "costco.js"] });
}

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  // tab.url is only visible for hosts in host_permissions, so the sign-in site is skipped
  if (change.status !== "complete" || !tab.url?.startsWith("https://www.costco.com/")) return;
  const job = await getJob();
  if (job?.tabId !== tabId) return;
  try {
    await inject(tabId);
  } catch (err) {
    // The tab was closed or navigated again; the next load injects anew
    console.warn("DigitalCheckAI: injection failed:", err);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if ((await getJob())?.tabId === tabId) await chrome.storage.session.remove("job");
});

async function handle(message, sender) {
  // The popup has the extension's own origin; content scripts have the page's
  if (sender.origin === location.origin) return message.type === "start" ? start(message) : undefined;

  const job = await getJob();
  if (job?.tabId !== sender.tab.id) return null;
  if (message.type === "job") return job;
  if (message.type === "finish") return chrome.storage.session.remove("job");
  if (message.type === "run") return setJob({ ...job, runs: job.runs + 1 });
  if (message.type === "reopen") {
    await setJob({ ...job, reopened: true });
    return chrome.tabs.update(job.tabId, { url: ORDERS_URL }).then(() => undefined);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(
    (result) => sendResponse({ result }),
    (err) => sendResponse({ error: String(err?.message || err) }),
  );
  return true;
});
