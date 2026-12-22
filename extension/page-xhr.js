// Runs in the page's own world. Its only job is to send GraphQL through the page's XMLHttpRequest,
// where Kasada adds its headers. Everything else is in costco.js, which the page can't access.
(() => {
  if (window.__dcaiXhr) return;
  window.__dcaiXhr = true;

  const URL_GQL = "https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql";
  const DEFAULT_CLIENT_ID = "4900eb1f-0c10-4bd9-99c3-c59e6c1ecebf";
  const TIMEOUT_MS = 60000;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.type !== "dcai-request") return;
    const { id, query, variables } = event.data;
    const reply = (status, text) =>
      window.postMessage({ type: "dcai-response", id, status, text }, window.location.origin);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", URL_GQL);
    xhr.timeout = TIMEOUT_MS;
    const headers = {
      "Content-Type": "application/json-patch+json",
      "costco.service": "restOrders",
      "costco.env": "ecom",
      "costco-x-authorization": `Bearer ${localStorage.getItem("idToken")}`,
      "costco-x-wcs-clientId": localStorage.getItem("clientID") || DEFAULT_CLIENT_ID,
      "client-identifier": "481b1aec-aa3b-454b-b81b-48187e28f205",
    };
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.onload = () => reply(xhr.status, xhr.responseText);
    xhr.onerror = () => reply(0, "network error");
    xhr.ontimeout = () => reply(0, "timeout");
    xhr.send(JSON.stringify({ query, variables }));
  });
})();
