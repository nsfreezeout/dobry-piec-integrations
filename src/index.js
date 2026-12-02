// Router: /telegram — komendy bota; /erp, /crm, /github — webhooki źródeł.
export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method !== "POST") return new Response("ok");

    if (pathname === "/telegram") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET)
        return new Response("forbidden", { status: 403 });
      const upd = await req.json();
      const msg = upd.message;
      if (!msg?.text) return new Response("ok");
      const chatId = String(msg.chat.id);
      if (!allowed(env).includes(chatId)) return new Response("ok");
      await send(env, chatId, await handleCommand(msg.text.trim()));
      return new Response("ok");
    }

    if (["/erp", "/crm", "/github"].includes(pathname)) {
      // TODO: weryfikacja podpisu źródła; mapowanie zdarzeń po wyborze ERP/CRM.
      const body = await req.text();
      for (const id of allowed(env)) await send(env, id, `${pathname.slice(1).toUpperCase()}: ${body.slice(0, 500)}`);
      return new Response("ok");
    }
    return new Response("not found", { status: 404 });
  },
};

async function handleCommand(text) {
  const [cmd] = text.split(/\s+/);
  switch (cmd) {
    case "/start":
    case "/help":
      return "Komendy: /help. Kolejne (zamówienia, zadania, CRM) — po podłączeniu API.";
    default:
      return "Nieznana komenda. /help";
  }
}

const allowed = (env) => (env.ALLOWED_CHAT_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);

async function send(env, chatId, text) {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}
