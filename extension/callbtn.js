// ERP: przycisk „Расшифровать” obok „Прослушать”. Klik uruchamia odtwarzanie przez samą stronę (jej sesja),
// odczytuje adres nagrania z elementu <audio>, zatrzymuje dźwięk i wysyła link do Workera (transkrypcja → karta).
// Tokenów ERP nie dotykamy — korzystamy wyłącznie z tego, co strona i tak ładuje po „Прослушать”.
(() => {
  if (window.__dpCallBtn) return;
  window.__dpCallBtn = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function nameOf(play) {
    const msg = play.closest(".dp-thread__msg") || play.parentElement;
    const when = (msg.querySelector(".dp-thread__when")?.textContent || "").replace(/[^\d]+/g, "-").replace(/^-|-$/g, "");
    const phone = ((msg.querySelector(".dp-thread__text")?.textContent || "").match(/\d[\d ]{7,}\d/) || [""])[0].replace(/\s/g, "");
    return `erp_${when}_${phone}`.replace(/_$/, "");
  }

  async function run(play, btn) {
    const orig = btn.textContent;
    const say = (t) => (btn.textContent = t);
    btn.disabled = true; say("Ищу запись…");
    try {
      const before = new Set([...document.querySelectorAll("audio")].map((a) => a.currentSrc || a.src));
      play.click();
      let src = "";
      for (let i = 0; i < 40 && !src; i++) {
        await sleep(250);
        for (const a of document.querySelectorAll("audio")) {
          const s = a.currentSrc || a.src;
          if (s && /^https:/.test(s) && (!before.has(s) || i > 8)) { src = s; break; }
        }
      }
      document.querySelectorAll("audio").forEach((a) => { try { a.pause(); } catch {} });
      if (!src) throw new Error("нет адреса записи");
      say("Отправляю…");
      const res = await chrome.runtime.sendMessage({ type: "transcribe-url", url: src, name: nameOf(play) });
      if (!res || res.error) throw new Error(res?.error || "нет ответа");
      say("Принято ✓ (5–15 мин)");
    } catch (e) {
      say("Ошибка: " + String(e.message || e).slice(0, 40));
      setTimeout(() => { say(orig); btn.disabled = false; }, 4000);
    }
  }

  function scan() {
    for (const play of document.querySelectorAll(".dp-call-record__play")) {
      if (play.dataset.dpTr) continue;
      play.dataset.dpTr = "1";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = play.className.replace("dp-call-record__play", "dp-call-record__transcribe");
      btn.style.marginLeft = "8px";
      btn.textContent = "Расшифровать";
      btn.addEventListener("click", (e) => { e.stopPropagation(); run(play, btn); });
      play.insertAdjacentElement("afterend", btn);
    }
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
