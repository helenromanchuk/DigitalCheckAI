const startInput = document.getElementById("start");
const endInput = document.getElementById("end");
const errorText = document.getElementById("error");

const today = new Date();
endInput.value = DCAI.localIsoDate(today);
startInput.value = DCAI.localIsoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 90));

document.getElementById("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (startInput.value > endInput.value) {
    errorText.textContent = "Начальная дата позже конечной.";
    return;
  }
  try {
    await chrome.runtime.sendMessage({ type: "start", startDate: startInput.value, endDate: endInput.value });
    window.close();
  } catch (err) {
    errorText.textContent = `Не удалось начать: ${err.message}`;
  }
});
