import { fetchCards, usedSet, markUsed, settings } from "./common.js";

// Co minutę: liczba nowych (niewykorzystanych) kart na ikonie.
chrome.alarms.create("poll", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(() => { refreshBadge(); checkNotes(); });
chrome.runtime.onStartup.addListener(() => { refreshBadge(); syncContentScripts(); });
chrome.runtime.onInstalled.addListener(() => { refreshBadge(); syncContentScripts(); });
chrome.storage.onChanged.addListener((ch) => { if (ch.erpOrigins || ch.autoSuggest) syncContentScripts(); });

async function refreshBadge() {
  try {
    const [cards, used] = await Promise.all([fetchCards(), usedSet()]);
    const n = cards.filter((c) => !used.has(c.key)).length;
    chrome.action.setBadgeBackgroundColor({ color: "#17c964" });
    chrome.action.setBadgeText({ text: n ? String(n) : "" });
  } catch { chrome.action.setBadgeText({ text: "" }); }
}

// Podpowiedź na stronach ERP/CRM wskazanych w ustawieniach.
async function syncContentScripts() {
  const s = await settings();
  for (const id of ["dp-suggest", "dp-slots", "dp-callbtn"]) { try { await chrome.scripting.unregisterContentScripts({ ids: [id] }); } catch {} }
  if (!s.erpOrigins.length) return;
  const matches = s.erpOrigins.map((o) => o.replace(/\/$/, "") + "/*");
  const granted = await chrome.permissions.contains({ origins: matches });
  if (!granted) return;
  const scripts = [
    { id: "dp-slots", matches, js: ["slots.js"], runAt: "document_idle", allFrames: false },
    { id: "dp-callbtn", matches, js: ["callbtn.js"], runAt: "document_idle", allFrames: false },
  ];
  if (s.autoSuggest) scripts.push({ id: "dp-suggest", matches, js: ["suggest.js"], runAt: "document_idle", allFrames: false });
  await chrome.scripting.registerContentScripts(scripts);
}

export async function fillTab(tabId, card) {
  const s = await settings();
  await chrome.scripting.executeScript({ target: { tabId }, files: ["fill.js"] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId }, func: (c, sel) => dpFill(c, sel, "fill"), args: [card, s.selectors],
  });
  await markUsed(card.key);
  refreshBadge();
  return result;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === "next-card") {
      const [cards, used] = await Promise.all([fetchCards(), usedSet()]);
      return { card: cards.find((c) => !used.has(c.key)) || null, others: cards.filter((c) => !used.has(c.key)).length };
    }
    if (msg.type === "cards") return { cards: await fetchCards(), used: [...(await usedSet())] };
    if (msg.type === "fill") return { result: await fillTab(msg.tabId ?? sender.tab.id, msg.card) };
    if (msg.type === "dismiss") { await markUsed(msg.key); refreshBadge(); return { ok: true }; }
    if (msg.type === "geocode") return { result: await geocode(msg.items || []) };
    if (msg.type === "slots") {
      await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ["slots.js"] });
      await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, func: () => window.__dpSlotsOpen?.() });
      return { ok: true };
    }
    if (msg.type === "transcribe-url") {
      const st = await settings();
      if (!st.workerUrl || !st.readKey) throw new Error("uzupełnij Worker i klucz w ustawieniach");
      const r = await fetch(st.workerUrl.replace(/\/$/, "") + "/transcribe-url", {
        method: "POST",
        headers: { authorization: `Bearer ${st.readKey}`, "content-type": "application/json" },
        body: JSON.stringify({ url: msg.url, name: msg.name }),
      });
      if (!r.ok) throw new Error(`Worker: HTTP ${r.status}`);
      return { ok: true };
    }
    if (msg.type === "sync") { await syncContentScripts(); refreshBadge(); return { ok: true }; }
  })().then(reply, (e) => reply({ error: String(e.message || e) }));
  return true;
});

// Geokodowanie (OpenStreetMap Nominatim): tylko kod pocztowy / miejscowość / rejon, bez ulic i nazwisk.
// Wyniki trzymamy w pamięci wtyczki; zapytania max 1/s (zasady Nominatim).
let lastCall = 0;
let queue = Promise.resolve();
async function nominatim(params) {
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const u = new URL("https://nominatim.openstreetmap.org/search");
  for (const [k, v] of Object.entries({ format: "jsonv2", limit: "1", countrycodes: "pl", "accept-language": "pl", ...params })) u.searchParams.set(k, v);
  const r = await fetch(u);
  if (!r.ok) throw new Error(`Nominatim HTTP ${r.status}`);
  const j = await r.json();
  return j[0] ? { lat: +j[0].lat, lon: +j[0].lon, label: j[0].display_name.split(",").slice(0, 3).join(",") } : null;
}
async function geocodeOne(it) {
  // viewbox: preferuj Mazowsze, ale nie ograniczaj
  const bias = { viewbox: "19.9,52.7,22.2,51.6", bounded: "0" };
  if (it.postcode) {
    const r = await nominatim({ postalcode: it.postcode });
    if (r) return r;
  }
  const q = it.query || it.city;
  if (q) return nominatim({ q, ...bias });
  return null;
}
function geocode(items) {
  const job = queue.then(async () => {
    const cache = (await chrome.storage.local.get("geo")).geo || {};
    const out = {};
    let dirty = false;
    for (const it of items) {
      if (!it.key) continue;
      if (it.key in cache) { out[it.key] = cache[it.key]; continue; }
      try { cache[it.key] = await geocodeOne(it); dirty = true; } catch { cache[it.key] = undefined; }
      out[it.key] = cache[it.key] || null;
    }
    if (dirty) await chrome.storage.local.set({ geo: Object.fromEntries(Object.entries(cache).filter(([, v]) => v !== undefined)) });
    return out;
  });
  queue = job.catch(() => {});
  return job;
}

// Notatki z Telegrama („/n tekst”) → powiadomienie w przeglądarce. Pierwsze uruchomienie tylko zapamiętuje istniejące.
async function checkNotes() {
  try {
    const s = await settings();
    if (!s.workerUrl || !s.readKey) return;
    const r = await fetch(s.workerUrl.replace(/\/$/, "") + "/notes", { headers: { authorization: `Bearer ${s.readKey}` } });
    if (!r.ok) return;
    const { notes } = await r.json();
    const st = await chrome.storage.local.get(["notesSeen", "notesInit"]);
    const seen = new Set(st.notesSeen || []);
    if (st.notesInit) {
      for (const n of notes.filter((x) => !seen.has(x.key)).reverse())
        chrome.notifications.create("note:" + n.key, { type: "basic", iconUrl: "icon.png", title: "Dobry Piec – заметка", message: n.text, requireInteraction: true, priority: 2 });
    }
    await chrome.storage.local.set({ notesInit: true, notesSeen: notes.map((x) => x.key).slice(0, 100) });
  } catch {}
}
chrome.runtime.onStartup.addListener(checkNotes);
chrome.runtime.onInstalled.addListener(checkNotes);
