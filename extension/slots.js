// Kalendarz ERP: „Wolne terminy blisko klienta”.
// Czyta widoczne wizyty (godziny, DP, kod pocztowy, technik), lokalizuje rejon klienta
// i proponuje wolne okna u techników, którzy danego dnia są najbliżej.
// Do geokodowania wysyłamy tylko kod pocztowy / miejscowość / rejon (bez ulicy i nazwiska).
(() => {
  if (window.__dpSlots) return;
  window.__dpSlots = true;

  const TIME_RE = /(\d{1,2})[:.](\d{2})\s*[–—-]\s*(\d{1,2})[:.](\d{2})/;
  const DP_RE = /DP-\d{3,5}(?!\d)/; // bez \b: textContent skleja sąsiednie elementy
  const PC_RE = /\b(\d{2}-\d{3})\b\s*,?\s*([^,\n]*)/;
  const UNASSIGNED = /не\s*назнач|nie\s*przypis|brak\s*tech|unassigned/i;
  const MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
  const MONTHS_RU = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  const WD = ["nd", "pn", "wt", "śr", "czw", "pt", "sob"];
  const HOST_ID = "dp-slots-host";

  // ---------- odczyt kalendarza ----------
  function readCards() {
    const all = [...document.querySelectorAll("body *")].filter((el) => {
      if (el.closest("#" + HOST_ID)) return false;
      const t = el.textContent;
      return t && t.length < 500 && DP_RE.test(t) && TIME_RE.test(t);
    });
    const set = new Set(all);
    const leaves = all.filter((el) => !all.some((o) => o !== el && el.contains(o) && set.has(o)));
    const cards = [];
    const seen = new Set();
    for (const el of leaves) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const lines = el.innerText.split("\n").map((s) => s.trim()).filter(Boolean);
      const text = lines.join("\n");
      const tm = text.match(TIME_RE), dp = text.match(DP_RE)[0];
      if (seen.has(dp)) continue;
      seen.add(dp);
      const start = +tm[1] * 60 + +tm[2], end = +tm[3] * 60 + +tm[4];
      const pc = text.match(PC_RE);
      let tech = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        if (UNASSIGNED.test(l)) { tech = null; break; }
        if (/\d/.test(l) || l.includes(",") || l.length > 40) continue;
        if (/^(serwis|сервис|montaż|монтаж|spotkanie|встреча|pomiar|замер)\b/i.test(l)) continue;
        tech = l.replace(/[✓✔]/g, "").trim() || null;
        break;
      }
      const city = pc ? pc[2].replace(/[…]+$/, "").trim().split(/\s+/).slice(0, 2).join(" ") : "";
      cards.push({
        el, dp, start, end, tech,
        postcode: pc ? pc[1] : "",
        city,
        place: pc ? `${pc[1]}${city ? " " + city : ""}` : "",
        x: r.left + r.width / 2, top: r.top,
      });
    }
    return cards;
  }

  // Data kolumny: najpierw atrybut data-date (np. FullCalendar), potem nagłówki dni nad siatką.
  function assignDays(cards) {
    const today = startOfDay(new Date());
    const headers = [];
    const minTop = Math.min(...cards.map((c) => c.top));
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("#" + HOST_ID) || el.children.length > 3) continue;
      const t = (el.innerText || "").trim();
      if (!t || t.length > 40) continue;
      const d = parseDate(t, today);
      if (!d) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || r.top > minTop + 5) continue;
      headers.push({ d, x: r.left + r.width / 2, w: r.width, text: t });
    }
    // Nagłówki zagnieżdżone dają duplikaty — zostaw najwęższy dla danej daty i miejsca.
    const uniq = [];
    for (const h of headers.sort((a, b) => a.w - b.w)) {
      if (!uniq.some((u) => +u.d === +h.d && Math.abs(u.x - h.x) < 30)) uniq.push(h);
    }
    for (const c of cards) {
      const dd = c.el.closest("[data-date]")?.getAttribute("data-date");
      if (dd && /^\d{4}-\d{2}-\d{2}/.test(dd)) { c.day = startOfDay(new Date(dd.slice(0, 10) + "T00:00")); continue; }
      let best = null;
      for (const h of uniq) if (!best || Math.abs(h.x - c.x) < Math.abs(best.x - c.x)) best = h;
      c.day = best ? best.d : null;
    }
    const days = new Map();
    for (const el of document.querySelectorAll("[data-date]")) {
      const dd = el.getAttribute("data-date");
      if (/^\d{4}-\d{2}-\d{2}$/.test(dd)) { const d = startOfDay(new Date(dd + "T00:00")); days.set(+d, d); }
    }
    for (const h of uniq) days.set(+h.d, h.d);
    for (const c of cards) if (c.day) days.set(+c.day, c.day);
    return { days: [...days.values()].sort((a, b) => a - b), headers: uniq };
  }

  function parseDate(t, today) {
    let m = t.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = t.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
      return nearestYear(+m[1], +m[2] - 1, m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : null, today);
    }
    m = t.toLowerCase().match(/\b(\d{1,2})\s+([a-ząćęłńóśźżа-я]{3})/);
    if (m) {
      let mi = MONTHS.indexOf(m[2]);
      if (mi < 0) mi = MONTHS_RU.indexOf(m[2]);
      if (mi < 0) mi = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[2]);
      if (mi >= 0) return nearestYear(+m[1], mi, null, today);
    }
    // „śr 10”, „пн 7”, „Wed 10” — sam numer dnia: najbliższa taka data.
    m = t.toLowerCase().match(/^(pn|pon|wt|śr|sr|czw|pt|pią|sob|nd|niedz|пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)[a-ząćęłńóśźż.,]*\s+(\d{1,2})$/);
    if (m) {
      let best = null;
      for (let off = -1; off <= 1; off++) {
        const d = new Date(today.getFullYear(), today.getMonth() + off, +m[2]);
        if (d.getDate() !== +m[2]) continue;
        if (!best || Math.abs(d - today) < Math.abs(best - today)) best = d;
      }
      return best;
    }
    return null;
  }
  function nearestYear(day, month, year, today) {
    if (year) return new Date(year, month, day);
    const c = [-1, 0, 1].map((o) => new Date(today.getFullYear() + o, month, day));
    return c.sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
  }
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

  // ---------- odległości i sloty ----------
  function km(a, b) {
    if (!a || !b) return null;
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h)) * 1.3; // ×1,3 — przybliżenie drogi po ulicach
  }
  const travelMin = (k) => (k == null ? 30 : Math.max(15, (k / 35) * 60)); // ~35 km/h w aglomeracji
  const up30 = (m) => Math.ceil(m / 30) * 30;
  const down30 = (m) => Math.floor(m / 30) * 30;
  const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  const dayLabel = (d) => `${WD[d.getDay()]} ${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;

  function findSlots(cards, days, client, cfg) {
    const now = new Date();
    const today = startOfDay(now);
    const nowMin = now.getHours() * 60 + now.getMinutes() + 60; // nie wcześniej niż za godzinę
    const lastDay = new Date(today); lastDay.setDate(lastDay.getDate() + cfg.horizonDays);
    const techs = [...new Set(cards.map((c) => c.tech).filter(Boolean))];
    const res = [], freeDays = [];
    for (const day of days) {
      if (day < today || day > lastDay || !cfg.workDays.includes(day.getDay())) continue;
      const minStart = +day === +today ? nowMin : 0;
      for (const tech of techs) {
        const v = cards.filter((c) => c.tech === tech && c.day && +c.day === +day).sort((a, b) => a.start - b.start);
        if (!v.length) { freeDays.push({ day, tech }); continue; }
        // luki między wizytami (z granicami dnia pracy)
        const bounds = [{ end: cfg.dayStart, card: null }, ...v.map((c) => ({ start: c.start, end: c.end, card: c })), { start: cfg.dayEnd, card: null }];
        let cursor = bounds[0];
        for (let i = 1; i < bounds.length; i++) {
          const nxt = bounds[i];
          const prev = cursor;
          if (nxt.start != null && prev.end != null && nxt.start > prev.end) {
            const prevKm = prev.card ? km(prev.card.geo, client) : null;
            const nextKm = nxt.card ? km(client, nxt.card.geo) : null;
            const gapStart = prev.card ? up30(prev.end + travelMin(prevKm)) : cfg.dayStart;
            const gapEnd = nxt.card ? down30(nxt.start - travelMin(nextKm)) : cfg.dayEnd;
            const cands = new Set([gapStart, gapEnd - cfg.slotMin, Math.max(gapStart, up30(minStart))]);
            for (const s of cands) {
              const e = s + cfg.slotMin;
              if (s < gapStart || e > gapEnd || s < cfg.dayStart || e > cfg.dayEnd || s < minStart) continue;
              // najbliższy sąsiad w czasie, od którego/do którego technik jedzie
              const near = [];
              if (prev.card && s === gapStart) near.push({ card: prev.card, k: prevKm, rel: "po" });
              if (nxt.card && e === gapEnd) near.push({ card: nxt.card, k: nextKm, rel: "przed" });
              if (!near.length) {
                if (prev.card) near.push({ card: prev.card, k: prevKm, rel: "po" });
                if (nxt.card) near.push({ card: nxt.card, k: nextKm, rel: "przed" });
              }
              const known = near.filter((n) => n.k != null);
              const score = known.length ? Math.min(...known.map((n) => n.k)) : 999;
              const best = known.sort((a, b) => a.k - b.k)[0] || near[0];
              res.push({ day, tech, s, e, score, near: best, dayKm: Math.min(...v.map((c) => km(c.geo, client) ?? 999)) });
            }
          }
          if (nxt.end != null && (cursor.end == null || nxt.end > cursor.end)) cursor = nxt;
        }
      }
    }
    // ranking: odległość do sąsiedniej wizyty, potem bliskość całego dnia, potem data
    res.sort((a, b) => a.score - b.score || a.dayKm - b.dayKm || a.day - b.day || a.s - b.s);
    // jedna propozycja na technika i dzień; pozostałe godziny jako alternatywy
    const out = [], byKey = new Map();
    for (const r of res) {
      const k = `${+r.day}|${r.tech}`;
      const g = byKey.get(k);
      if (!g) { r.alt = []; byKey.set(k, r); out.push(r); }
      else if (r.s !== g.s && !g.alt.includes(r.s)) g.alt.push(r.s);
    }
    return { slots: out, freeDays };
  }

  // ---------- UI ----------
  let host, root;
  function ensureUi() {
    if (host) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
<style>
  .btn{position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#1b2a38;color:#fff;border:0;border-bottom:3px solid #17c964;border-radius:20px;padding:8px 14px;font:600 13px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}
  .p{position:fixed;right:16px;bottom:60px;z-index:2147483647;width:380px;max-height:70vh;display:none;flex-direction:column;background:#fff;color:#1f2933;font:13px/1.4 system-ui,sans-serif;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.3);overflow:hidden}
  .p.open{display:flex}
  .hd{background:#1b2a38;color:#fff;padding:10px 12px;border-bottom:3px solid #17c964;display:flex;justify-content:space-between}
  .hd b{font-size:14px}.hd button{background:none;border:0;color:#9fb0c0;cursor:pointer;font-size:16px}
  form{display:flex;gap:6px;padding:10px 12px;border-bottom:1px solid #eef1f4}
  input{flex:1;padding:7px 9px;border:1px solid #cfd6dd;border-radius:6px;font:inherit}
  form button{background:#17c964;color:#fff;border:0;border-radius:6px;padding:7px 12px;font-weight:700;cursor:pointer}
  .body{overflow:auto;padding:6px 12px 10px}
  .s{padding:8px 0;border-bottom:1px dashed #e3e7eb;cursor:pointer}
  .s:hover{background:#f6fbf8}
  .s .t{font-weight:700}.s .t i{font-style:normal;color:#17a95a;margin-left:6px}
  .s .d{color:#6b7480;font-size:12px}
  .muted{color:#6b7480;font-size:12px;padding:6px 0}
  .ft{display:flex;justify-content:space-between;padding:6px 12px;border-top:1px solid #eef1f4;color:#9aa3ad;font-size:11px}
  .ft a{color:#6b7480;cursor:pointer}
</style>
<button class="btn">📍 Wolne terminy</button>
<div class="p">
  <div class="hd"><b>📍 Wolne terminy blisko klienta</b><button class="x" title="Zamknij">×</button></div>
  <form><input placeholder="Rejon / miejscowość / kod, np. Ursynów, Piaseczno, 05-500" autocomplete="off"><button>Szukaj</button></form>
  <div class="body"><div class="muted">Wpisz rejon klienta. Pod uwagę biorę wizyty widoczne w kalendarzu.</div></div>
  <div class="ft"><span class="info"></span><a class="diag">diagnostyka</a></div>
</div>`;
    document.documentElement.appendChild(host);
    const $ = (s) => root.querySelector(s);
    $(".btn").onclick = () => { $(".p").classList.toggle("open"); $("input").focus(); };
    $(".x").onclick = () => $(".p").classList.remove("open");
    $("form").onsubmit = (e) => { e.preventDefault(); search($("input").value.trim()); };
    $(".diag").onclick = diagnostics;
  }

  async function settings() {
    const d = { dayStart: "08:00", dayEnd: "18:00", slotMinutes: 120, workDays: [1, 2, 3, 4, 5, 6], horizonDays: 10 };
    const s = { ...d, ...(await chrome.storage.sync.get(Object.keys(d))) };
    const toMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
    return { dayStart: toMin(s.dayStart), dayEnd: toMin(s.dayEnd), slotMin: +s.slotMinutes || 120, workDays: s.workDays, horizonDays: +s.horizonDays || 10 };
  }

  const geoKey = (c) => (c.postcode ? "pc:" + c.postcode : c.city ? "city:" + c.city.toLowerCase() : null);

  async function geocodeCards(cards) {
    const req = [];
    const keys = new Set();
    for (const c of cards) {
      const k = geoKey(c);
      if (k && !keys.has(k)) { keys.add(k); req.push({ key: k, postcode: c.postcode, city: c.city }); }
    }
    const r = await chrome.runtime.sendMessage({ type: "geocode", items: req });
    if (r?.error) throw new Error(r.error);
    for (const c of cards) c.geo = r.result[geoKey(c)] || null;
  }

  async function search(q) {
    const body = root.querySelector(".body");
    const info = root.querySelector(".info");
    if (!q) return;
    body.innerHTML = `<div class="muted">Szukam…</div>`;
    try {
      const cfg = await settings();
      const cards = readCards();
      if (!cards.length) { body.innerHTML = `<div class="muted">Nie widzę wizyt na tej stronie. Otwórz kalendarz (widok tygodnia).</div>`; return; }
      const { days } = assignDays(cards);
      const withDay = cards.filter((c) => c.day);
      const pending = new Set(cards.map(geoKey).filter(Boolean)).size;
      body.innerHTML = `<div class="muted">Lokalizuję ${pending} adresów (pierwszy raz może potrwać ~1 s/adres, potem z pamięci)…</div>`;
      const pcm = q.match(/^\d{2}-\d{3}$/);
      const [_, cr] = await Promise.all([
        geocodeCards(cards),
        chrome.runtime.sendMessage({ type: "geocode", items: [{ key: (pcm ? "pc:" : "q:") + q.toLowerCase(), postcode: pcm ? q : "", query: pcm ? "" : q }] }),
      ]);
      const client = Object.values(cr?.result || {})[0];
      if (!client) { body.innerHTML = `<div class="muted">Nie znalazłem „${esc(q)}”. Spróbuj: miejscowość, dzielnica albo kod pocztowy.</div>`; return; }
      const { slots, freeDays } = findSlots(withDay, days, client, cfg);
      const noGeo = cards.filter((c) => !c.geo).length;
      info.textContent = `wizyt: ${cards.length}, dni: ${days.length}${noGeo ? `, bez lokalizacji: ${noGeo}` : ""}`;
      const top = slots.slice(0, 7);
      let html = `<div class="muted">Klient: ${esc(client.label || q)}</div>`;
      if (!top.length) html += `<div class="muted">Brak wolnych okien ${cfg.slotMin / 60} h w widocznych dniach. Przewiń kalendarz na kolejny tydzień i szukaj ponownie.</div>`;
      for (const s of top) {
        const n = s.near;
        const dist = n && n.k != null ? (n.k < 1.5 ? "obok (<2 km)" : `~${Math.round(n.k)} km`) : "odległość nieznana";
        const rel = n ? `${n.rel === "po" ? "po wizycie" : "przed wizytą"} ${n.card.dp} (${hm(n.card.start)}–${hm(n.card.end)}${n.card.place ? ", " + esc(n.card.place) : ""})` : "";
        html += `<div class="s" data-dp="${n ? n.card.dp : ""}"><div class="t">${dayLabel(s.day)} · ${hm(s.s)}–${hm(s.e)} · ${esc(s.tech)}<i>${dist}</i></div><div class="d">${rel}${s.alt.length ? `<br>inne godziny: ${s.alt.sort((a, b) => a - b).map(hm).join(", ")}` : ""}</div></div>`;
      }
      const fd = freeDays.filter((f) => f.day >= startOfDay(new Date())).slice(0, 5);
      if (fd.length) html += `<div class="muted" style="margin-top:6px">Cały dzień wolny: ${fd.map((f) => `${dayLabel(f.day)} — ${esc(f.tech)}`).join("; ")}</div>`;
      const lastShown = days[days.length - 1];
      if (lastShown) html += `<div class="muted">Kalendarz pokazuje dni do ${dayLabel(lastShown)}. Dalsze dni — przewiń tydzień i szukaj ponownie.</div>`;
      body.innerHTML = html;
      body.querySelectorAll(".s").forEach((el) => {
        el.onclick = () => {
          const c = cards.find((x) => x.dp === el.dataset.dp);
          if (!c) return;
          c.el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
          const o = c.el.style.outline;
          c.el.style.outline = "3px solid #17c964";
          setTimeout(() => (c.el.style.outline = o), 2500);
        };
      });
    } catch (e) {
      body.innerHTML = `<div class="muted">Błąd: ${esc(e.message || e)}</div>`;
    }
  }

  // Diagnostyka bez danych klientów: tylko struktura strony (do dopasowania wtyczki).
  async function diagnostics() {
    const cards = readCards();
    const { days, headers } = cards.length ? assignDays(cards) : { days: [], headers: [] };
    const d = {
      url: location.origin + location.pathname,
      cards: cards.length,
      withDay: cards.filter((c) => c.day).length,
      withPostcode: cards.filter((c) => c.postcode).length,
      techs: new Set(cards.map((c) => c.tech).filter(Boolean)).size,
      unassigned: cards.filter((c) => !c.tech).length,
      days: days.map(dayLabel),
      headerSamples: headers.slice(0, 7).map((h) => h.text.replace(/\s+/g, " ")),
      dataDate: document.querySelectorAll("[data-date]").length,
      cardTag: cards[0] ? `${cards[0].el.tagName.toLowerCase()}.${[...cards[0].el.classList].slice(0, 4).join(".")}` : null,
      apiPaths: [...new Set(performance.getEntriesByType("resource").filter((r) => ["fetch", "xmlhttprequest"].includes(r.initiatorType)).map((r) => new URL(r.name).pathname))].slice(0, 15),
    };
    const txt = JSON.stringify(d, null, 1);
    try { await navigator.clipboard.writeText(txt); } catch {}
    root.querySelector(".body").innerHTML = `<div class="muted">Skopiowano do schowka (bez danych klientów) — wklej w czat:</div><pre style="white-space:pre-wrap;font-size:11px">${esc(txt)}</pre>`;
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]); }

  // Przycisk pojawia się, gdy na stronie są wizyty (SPA — sprawdzamy co kilka sekund).
  let warmed = false;
  function check() {
    const t = document.body?.textContent || "";
    if ((t.match(/DP-\d{3,5}(?!\d)/g) || []).length >= 2 && TIME_RE.test(t)) {
      ensureUi();
      if (!warmed) {
        warmed = true;
        const cards = readCards();
        if (cards.length) geocodeCards(cards).catch(() => {}); // rozgrzewka pamięci adresów
      }
    }
  }
  window.__dpSlotsOpen = () => {
    ensureUi();
    root.querySelector(".p").classList.add("open");
    root.querySelector("input").focus();
  };
  check();
  setInterval(() => { if (!host) check(); }, 4000);
})();
