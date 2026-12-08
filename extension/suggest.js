// Na stronie ERP/CRM: jeśli jest nowa karta z rozmowy i strona ma formularz — proponuje wypełnienie.
(async () => {
  if (window.__dpSuggest) return; window.__dpSuggest = true;
  const formLike = () => document.querySelectorAll("input:not([type=hidden]), textarea").length >= 3;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 10 && !formLike(); i++) await wait(1000);
  if (!formLike()) return;
  const res = await chrome.runtime.sendMessage({ type: "next-card" });
  if (!res?.card) return;
  const c = res.card, f = c.fields || {};
  const box = document.createElement("div");
  box.attachShadow({ mode: "open" }).innerHTML = `
  <style>
    .p{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:300px;background:#1b2a38;color:#fff;font:13px/1.4 system-ui,sans-serif;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.3);border-top:4px solid #17c964;padding:12px 14px}
    .t{font-weight:700;margin-bottom:4px}.s{color:#9fb0c0;font-size:12px;margin-bottom:10px}
    button{font:inherit;border:0;border-radius:6px;padding:6px 10px;cursor:pointer;margin-right:6px}
    .ok{background:#17c964;color:#fff;font-weight:700}.no{background:#2f4458;color:#fff}
    .r{font-size:12px;margin-top:8px;color:#cfe9dc}.x{position:absolute;right:8px;top:6px;background:none;color:#9fb0c0;padding:2px 6px}
  </style>
  <div class="p"><button class="x" title="Zamknij">×</button>
    <div class="t">📞 Nowa rozmowa: ${esc(f.klient || c.name || "—")}</div>
    <div class="s">${esc([f.telefon, f.adres].filter(Boolean).join(" · ") || "")}${res.others > 1 ? ` · kart w kolejce: ${res.others}` : ""}</div>
    <button class="ok">Wypełnij kartę</button><button class="no">Pomiń</button>
    <div class="r"></div></div>`;
  document.documentElement.appendChild(box);
  const $ = (s) => box.shadowRoot.querySelector(s);
  $(".x").onclick = () => box.remove();
  $(".no").onclick = async () => { await chrome.runtime.sendMessage({ type: "dismiss", key: c.key }); box.remove(); };
  $(".ok").onclick = async () => {
    $(".ok").disabled = true;
    const r = await chrome.runtime.sendMessage({ type: "fill", card: c });
    if (r?.error) { $(".r").textContent = r.error; return; }
    const names = { klient: "Klient", telefon: "Telefon", email: "E-mail", adres: "Adres", cena: "Cena", data_czas: "Data i czas", notatka: "Notatka" };
    const ok = Object.keys(r.result).filter((k) => r.result[k] === "ok").map((k) => names[k]);
    const miss = Object.keys(names).filter((k) => f[k] && r.result[k] !== "ok").map((k) => names[k]);
    $(".r").textContent = `Wpisano: ${ok.join(", ") || "nic"}.` + (miss.length ? ` Do ręcznego uzupełnienia (ikona wtyczki → Kopiuj): ${miss.join(", ")}.` : "") + " Sprawdź i zapisz kartę.";
    $(".ok").remove(); $(".no").textContent = "Zamknij"; $(".no").onclick = () => box.remove();
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]); }
})();
