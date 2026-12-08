import { fetchCards, usedSet, markUsed, settings } from "./common.js";

// Co minutę: liczba nowych (niewykorzystanych) kart na ikonie.
chrome.alarms.create("poll", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(refreshBadge);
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
  try { await chrome.scripting.unregisterContentScripts({ ids: ["dp-suggest"] }); } catch {}
  if (!s.autoSuggest || !s.erpOrigins.length) return;
  const matches = s.erpOrigins.map((o) => o.replace(/\/$/, "") + "/*");
  const granted = await chrome.permissions.contains({ origins: matches });
  if (!granted) return;
  await chrome.scripting.registerContentScripts([{ id: "dp-suggest", matches, js: ["suggest.js"], runAt: "document_idle", allFrames: false }]);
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
    if (msg.type === "sync") { await syncContentScripts(); refreshBadge(); return { ok: true }; }
  })().then(reply, (e) => reply({ error: String(e.message || e) }));
  return true;
});
