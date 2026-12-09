// Wstrzykiwane do strony ERP. Samowystarczalne (bez importów): rozpoznaje pola formularza i wpisuje wartości.
// Wywołanie: dpFill(card, selectors, mode) — mode "preview" tylko zaznacza, "fill" wpisuje.
function dpFill(card, selectors, mode) {
  const KW = {
    email: ["e-mail", "email", "mail", "почта"],
    telefon: ["telefon", "phone", "tel", "komórk", "komork", "mobile", "gsm", "телефон"],
    klient: ["klient", "client", "customer", "kontrahent", "imię", "imie", "nazwisko", "name", "fio", "клиент", "имя", "фио", "контакт"],
    adres: ["adres", "address", "ulica", "street", "lokalizac", "адрес"],
    cena: ["cena", "price", "kwota", "amount", "wartość", "wartosc", "budżet", "budzet", "budget", "бюджет", "цена", "сумма", "стоимость"],
    data_czas: ["data", "date", "termin", "godzin", "time", "wizyt", "дата", "время", "срок"],
    notatka: ["notatk", "uwagi", "komentarz", "opis", "note", "comment", "description", "примеч", "коммент", "заметк"],
  };
  const TYPE_HINT = { email: "email", tel: "telefon", date: "data_czas", "datetime-local": "data_czas", time: "data_czas" };
  const ORDER = ["email", "telefon", "data_czas", "cena", "adres", "notatka", "klient"];

  const visible = (el) => el.offsetParent !== null && !el.disabled && !el.readOnly;
  const els = [...document.querySelectorAll("input, textarea, [contenteditable='true']")].filter((el) => {
    if (!visible(el)) return false;
    const t = (el.type || "").toLowerCase();
    return !["hidden", "checkbox", "radio", "submit", "button", "file", "password", "search", "image", "reset", "color", "range"].includes(t);
  });
  const labelOf = (el) => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("data-field"), el.title];
    if (el.id) document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`).forEach((l) => parts.push(l.textContent));
    const wrap = el.closest("label"); if (wrap) parts.push(wrap.textContent);
    const lb = el.getAttribute("aria-labelledby");
    if (lb) lb.split(/\s+/).forEach((id) => parts.push(document.getElementById(id)?.textContent));
    // Tekst etykiety obok pola (typowe układy: div > label + input).
    let p = el.parentElement;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      const txt = [...p.childNodes].filter((n) => n !== el && !n.contains?.(el)).map((n) => n.textContent || "").join(" ").trim();
      if (txt && txt.length < 60) { parts.push(txt); break; }
    }
    return parts.filter(Boolean).join(" ").toLowerCase();
  };
  const hit = (text, kw) => kw.some((k) => k.length <= 4 ? new RegExp(`(^|[^a-ząćęłńóśźż])${k}([^a-ząćęłńóśźż]|$)`).test(text) : text.includes(k));

  // Przypisanie pól: najpierw selektory z ustawień, potem typ inputa, potem słowa kluczowe.
  const taken = new Set(); const map = {};
  for (const [key, sel] of Object.entries(selectors || {})) {
    const el = sel && document.querySelector(sel);
    if (el) { map[key] = el; taken.add(el); }
  }
  for (const el of els) {
    const k = TYPE_HINT[(el.type || "").toLowerCase()];
    if (k && !map[k] && !taken.has(el)) { map[k] = el; taken.add(el); }
  }
  const labels = new Map(els.map((el) => [el, labelOf(el)]));
  for (const key of ORDER) {
    if (map[key]) continue;
    const el = els.find((e) => !taken.has(e) && hit(labels.get(e), KW[key]) && !(key === "notatka" && e.tagName === "INPUT" && els.some((x) => x.tagName === "TEXTAREA" && !taken.has(x) && hit(labels.get(x), KW[key]))));
    if (el) { map[key] = el; taken.add(el); }
  }
  // Notatka bez etykiety: jedyne wolne pole textarea.
  if (!map.notatka) { const ta = els.filter((e) => e.tagName === "TEXTAREA" && !taken.has(e)); if (ta.length === 1) map.notatka = ta[0]; }

  const convert = (el, key, v) => {
    if (key !== "data_czas") return v;
    const m = v.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\D+(\d{1,2}):(\d{2}))?/);
    const t = (el.type || "").toLowerCase();
    if (!m) return t === "date" || t === "datetime-local" || t === "time" ? null : v;
    const [, d, mo, y, h, mi] = m; const pad = (x) => String(x).padStart(2, "0");
    if (t === "date") return `${y}-${pad(mo)}-${pad(d)}`;
    if (t === "datetime-local") return `${y}-${pad(mo)}-${pad(d)}T${pad(h || 9)}:${mi || "00"}`;
    if (t === "time") return h ? `${pad(h)}:${mi}` : null;
    return v;
  };
  const setVal = (el, v) => {
    if (el.isContentEditable) { el.textContent = v; el.dispatchEvent(new InputEvent("input", { bubbles: true })); return; }
    // Setter z prototypu — działa także z React/Vue.
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  };

  const result = {};
  for (const [key, el] of Object.entries(map)) {
    let raw = (card.fields?.[key] || "").trim();
    // Bez znaczników niepewności „(?)” w polach CRM/ERP (starsze karty je miały).
    if (key !== "notatka") raw = raw.replace(/\s*[([]\s*\?+\s*[)\]]|\s*\?{2,}/g, "").trim();
    if (!raw) { result[key] = "empty"; continue; }
    const v = convert(el, key, raw);
    if (v == null) { result[key] = "format"; continue; }
    el.style.outline = mode === "fill" ? "2px solid #17c964" : "2px dashed #17c964";
    if (mode === "fill") {
      const cur = el.isContentEditable ? el.textContent : el.value;
      // Notatka: dopisz pod istniejącą treścią; inne pola: nie nadpisuj niepustych.
      // Notatka już wpisana (ponowne kliknięcie / druga podpowiedź) — nie dubluj.
      if (key === "notatka" && cur?.includes(v)) { result[key] = "ok"; continue; }
      if (key === "notatka" && cur?.trim()) setVal(el, cur.trim() + "\n\n" + v);
      else if (cur?.trim() && cur.trim() !== v) { result[key] = "kept"; el.style.outline = "2px solid #e8a800"; continue; }
      else setVal(el, v);
    }
    result[key] = "ok";
  }
  return result;
}
