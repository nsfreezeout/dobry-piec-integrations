import { settings } from "./common.js";
const $ = (id) => document.getElementById(id);
const s = await settings();
$("workerUrl").value = s.workerUrl; $("readKey").value = s.readKey;
$("erpOrigins").value = s.erpOrigins.join("\n"); $("autoSuggest").checked = s.autoSuggest;
$("maxAgeHours").value = s.maxAgeHours;
const sl = { dayStart: "08:00", dayEnd: "18:00", slotMinutes: 120, workDays: [1, 2, 3, 4, 5, 6], horizonDays: 10, ...(await chrome.storage.sync.get(["dayStart", "dayEnd", "slotMinutes", "workDays", "horizonDays"])) };
$("dayStart").value = sl.dayStart; $("dayEnd").value = sl.dayEnd; $("slotMinutes").value = sl.slotMinutes;
$("workDays").value = sl.workDays.join(","); $("horizonDays").value = sl.horizonDays;
$("selectors").value = Object.keys(s.selectors).length ? JSON.stringify(s.selectors, null, 2) : "";

$("save").onclick = async () => {
  try {
    const origins = $("erpOrigins").value.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => new URL(x).origin);
    const selectors = $("selectors").value.trim() ? JSON.parse($("selectors").value) : {};
    // Uprawnienie do stron ERP — wymagane do automatycznej podpowiedzi (prośba w oknie Chrome).
    if (origins.length) {
      const ok = await chrome.permissions.request({ origins: origins.map((o) => o + "/*") });
      if (!ok) throw new Error("Brak zgody na dostęp do stron ERP — podpowiedź działa tylko z ikony wtyczki.");
    }
    await chrome.storage.sync.set({
      workerUrl: $("workerUrl").value.trim(), readKey: $("readKey").value.trim(), erpOrigins: origins,
      autoSuggest: $("autoSuggest").checked, maxAgeHours: Number($("maxAgeHours").value) || 48, selectors,
      dayStart: $("dayStart").value.trim() || "08:00", dayEnd: $("dayEnd").value.trim() || "18:00",
      slotMinutes: Number($("slotMinutes").value) || 120, horizonDays: Number($("horizonDays").value) || 10,
      workDays: $("workDays").value.split(",").map((x) => parseInt(x, 10)).filter((x) => x >= 0 && x <= 6),
    });
    await chrome.runtime.sendMessage({ type: "sync" });
    $("st").textContent = "Zapisano ✓";
  } catch (e) { $("st").textContent = e.message; }
};
