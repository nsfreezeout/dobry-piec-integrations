import { FIELDS } from "./common.js";
const $ = (s) => document.querySelector(s);
$("#opt").onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
$("#slots").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = await chrome.runtime.sendMessage({ type: "slots", tabId: tab.id });
  if (r?.error) $("#slots").textContent = "Błąd: " + r.error; else window.close();
};

const res = await chrome.runtime.sendMessage({ type: "cards" });
if (res?.error) $("#msg").textContent = res.error;
else if (!res.cards.length) $("#msg").textContent = "Brak kart z ostatnich rozmów.";
else {
  $("#msg").remove();
  const used = new Set(res.used);
  res.cards.forEach((c, i) => {
    const el = document.createElement("div");
    el.className = "card" + (used.has(c.key) ? " used" : "") + (i === 0 ? " open" : "");
    const when = new Date(c.received).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" });
    el.innerHTML = `<div class="h"><b></b><small>${when}${used.has(c.key) ? " · użyta" : ""}</small></div><div class="f"></div>`;
    el.querySelector("b").textContent = c.fields?.klient || c.name || "—";
    const f = el.querySelector(".f");
    for (const [k, label] of FIELDS) {
      const v = c.fields?.[k] || "";
      const row = document.createElement("div"); row.className = "row";
      row.innerHTML = `<span>${label}</span><div></div>${v ? "<button>Kopiuj</button>" : ""}`;
      row.querySelector("div").textContent = v || "—";
      row.querySelector("button")?.addEventListener("click", async (e) => {
        await navigator.clipboard.writeText(v); e.target.textContent = "✓";
      });
      f.appendChild(row);
    }
    const btn = document.createElement("button"); btn.className = "fill"; btn.textContent = "Wypełnij kartę na tej stronie";
    btn.onclick = async () => {
      btn.disabled = true;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const r = await chrome.runtime.sendMessage({ type: "fill", card: c, tabId: tab.id });
      btn.textContent = r?.error ? `Błąd: ${r.error}` : `Wpisano: ${Object.values(r.result).filter((x) => x === "ok").length} pól — sprawdź i zapisz`;
    };
    f.appendChild(btn);
    el.querySelector(".h").onclick = () => el.classList.toggle("open");
    $("#list").appendChild(el);
  });
}
