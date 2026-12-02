// Router: /telegram — bot; /erp, /crm, /github — webhooki źródeł.
// Audio wysłane do bota → repository_dispatch "transcribe" → GitHub Actions.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const { pathname } = url;

    // Jednorazowa rejestracja webhooka: GET /setup?s=<TELEGRAM_WEBHOOK_SECRET>
    if (pathname === "/setup" && req.method === "GET") {
      if (!env.TELEGRAM_WEBHOOK_SECRET || url.searchParams.get("s") !== env.TELEGRAM_WEBHOOK_SECRET)
        return new Response("forbidden", { status: 403 });
      const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: `${url.origin}/telegram`,
          secret_token: env.TELEGRAM_WEBHOOK_SECRET,
          allowed_updates: ["message"],
        }),
      });
      return new Response(await r.text(), { headers: { "content-type": "application/json" } });
    }
    if (req.method !== "POST") return new Response("ok");

    if (pathname === "/telegram") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET)
        return new Response("forbidden", { status: 403 });
      const msg = (await req.json()).message;
      if (!msg) return new Response("ok");
      const chatId = String(msg.chat.id);
      // /id działa w każdym czacie — pokazuje tylko numer czatu (do konfiguracji).
      if (msg.text?.trim().startsWith("/id")) {
        await send(env, chatId, `chat_id: ${chatId}`);
        return new Response("ok");
      }
      if (!allowed(env).includes(chatId)) return new Response("ok");

      const file = audioOf(msg);
      if (file) {
        const ok = await dispatch(env, {
          file_id: file.file_id,
          file_name: file.file_name || "call",
          file_size: file.file_size || 0,
          chat_id: chatId,
          message_id: msg.message_id,
        });
        await send(env, chatId, ok ? "Принял запись, обрабатываю (5–15 мин)." : "Ошибка запуска обработки. Проверьте GITHUB_DISPATCH_TOKEN.", msg.message_id);
        return new Response("ok");
      }
      if (msg.text) await send(env, chatId, await handleCommand(msg.text.trim()));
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

function audioOf(msg) {
  if (msg.audio) return msg.audio;
  if (msg.voice) return { ...msg.voice, file_name: "voice.ogg" };
  const d = msg.document;
  if (d && (d.mime_type?.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|oga|opus|amr|aac|flac|wma)$/i.test(d.file_name || ""))) return d;
  return null;
}

async function dispatch(env, payload) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "dp-integrations-bot",
    },
    body: JSON.stringify({ event_type: "transcribe", client_payload: payload }),
  });
  return r.status === 204;
}

async function handleCommand(text) {
  const [cmd] = text.split(/\s+/);
  switch (cmd) {
    case "/start":
    case "/help":
      return "Пришлите аудиофайл разговора (до 20 МБ) — итог придёт в чат для ERP.";
    default:
      return "Неизвестная команда. /help";
  }
}

const allowed = (env) => (env.ALLOWED_CHAT_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);

async function send(env, chatId, text, replyTo) {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, ...(replyTo ? { reply_parameters: { message_id: replyTo } } : {}) }),
  });
}
