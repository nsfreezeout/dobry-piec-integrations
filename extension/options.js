import { settings } from "./common.js";
const $ = (id) => document.getElementById(id);
const s = await settings();
$("workerUrl").value = s.workerUrl; $("readKey").value = s.readKey;
$("erpOrigins").value = s.erpOrigins.join("\n"); $("autoSuggest").checked = s.autoSuggest;
$("maxAgeHours").value = s.maxAgeHours;
$("selectors").value = Object.keys(s.selectors).length ? JSON.stringify(s.selectors, null, 2) : "";

$("save").onclick = async () => {
  try {
    const origins = $("erpOrigins").value.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => new URL(x).origin);
    const selectors = $("selectors").value.trim() ? JSON.parse($("selectors").value) : {};
    // Uprawnienie do stron ERP — wymagane do automatycznej podpowiedzi (prośba w oknie Chrome).
    if (origins.length && $("autoSuggest").checked) {
      const ok = await chrome.permissions.request({ origins: origins.map((o) => o + "/*") });
      if (!ok) throw new Error("Brak zgody na dostęp do stron ERP — podpowiedź działa tylko z ikony wtyczki.");
    }
    await chrome.storage.sync.set({
      workerUrl: $("workerUrl").value.trim(), readKey: $("readKey").value.trim(), erpOrigins: origins,
      autoSuggest: $("autoSuggest").checked, maxAgeHours: Number($("maxAgeHours").value) || 48, selectors,
    });
    await chrome.runtime.sendMessage({ type: "sync" });
    $("st").textContent = "Zapisano ✓";
  } catch (e) { $("st").textContent = e.message; }
};
