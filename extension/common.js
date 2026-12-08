// Wspólne: pola karty, słowa kluczowe do rozpoznawania pól formularza, ustawienia.
export const FIELDS = [
  ["klient", "Klient"], ["telefon", "Telefon"], ["email", "E-mail"], ["adres", "Adres"],
  ["cena", "Cena"], ["data_czas", "Data i czas"], ["notatka", "Notatka"],
];
export const DEFAULTS = { workerUrl: "", readKey: "", erpOrigins: [], selectors: {}, autoSuggest: true, maxAgeHours: 48 };
export async function settings() {
  return { ...DEFAULTS, ...(await chrome.storage.sync.get(Object.keys(DEFAULTS))) };
}
export async function fetchCards() {
  const s = await settings();
  if (!s.workerUrl || !s.readKey) throw new Error("Uzupełnij adres Workera i klucz w ustawieniach.");
  const r = await fetch(s.workerUrl.replace(/\/$/, "") + "/cards?limit=20", { headers: { authorization: `Bearer ${s.readKey}` } });
  if (!r.ok) throw new Error(`Worker: HTTP ${r.status}`);
  const maxAge = s.maxAgeHours * 3600 * 1000;
  return (await r.json()).cards.filter((c) => Date.now() - (c.received || 0) < maxAge);
}
export async function usedSet() {
  return new Set((await chrome.storage.local.get("used")).used || []);
}
export async function markUsed(key) {
  const used = [...(await usedSet()), key].slice(-200);
  await chrome.storage.local.set({ used });
}
