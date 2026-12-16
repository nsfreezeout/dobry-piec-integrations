// Router: /telegram — bot; /cards — karty rozmów dla wtyczki; /erp, /crm, /github — webhooki źródeł;
// /mcp/<MCP_SECRET> — konektor „Dobry Piec Wyceny” dla głosowego Claude; /quotes/<nr> — dane wyceny dla GitHub Actions.
import { mcp, quotesApi } from "./quotes.js";

// Audio wysłane do bota → repository_dispatch "transcribe" → GitHub Actions → POST /cards.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (pathname === "/cards" || pathname.startsWith("/cards/")) return cards(req, env, pathname);
    if (pathname === "/transcribe-url") return transcribeUrl(req, env);
    if (pathname === "/notes") return notes(req, env);
    const parts = pathname.split("/").filter(Boolean);
    if (parts[0] === "mcp") return mcp(req, env, parts);
    if (parts[0] === "quotes" && parts[1]) return quotesApi(req, env, parts);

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
      const nm = msg.text && /^\/(n|note|з|заметка)(@\w+)?(\s+|$)/i.exec(msg.text.trim());
      if (nm) {
        const text = msg.text.trim().slice(nm[0].length).trim();
        if (!text) await send(env, chatId, "Напиши заметку после команды: /n текст");
        else if (!env.CARDS) await send(env, chatId, "KV CARDS не подключён.");
        else {
          const now = Date.now();
          await env.CARDS.put(`note:${String(9e12 - now).padStart(13, "0")}:${msg.message_id}`, JSON.stringify({ text: text.slice(0, 500), received: now }), { expirationTtl: 86400 * 7 });
          await send(env, chatId, "📝 Заметка принята, появится уведомлением в браузере.", msg.message_id);
        }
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

// ---- Karty rozmów (KV "CARDS", TTL) ----
// POST /cards  (x-cards-secret: CARDS_PUSH_SECRET) — zapis z GitHub Actions.
// GET  /cards  (Authorization: Bearer CARDS_READ_KEY) — ostatnie karty dla wtyczki.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...CORS } });

async function cards(req, env, pathname) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (!env.CARDS) return json({ error: "KV CARDS not bound" }, 500);

  if (req.method === "POST" && pathname === "/cards") {
    if (!env.CARDS_PUSH_SECRET || !same(req.headers.get("x-cards-secret"), env.CARDS_PUSH_SECRET))
      return json({ error: "forbidden" }, 403);
    const card = await req.json();
    if (!card || typeof card.fields !== "object") return json({ error: "bad card" }, 400);
    const now = Date.now();
    // Odwrócony znacznik czasu → list() zwraca najnowsze najpierw.
    const key = `card:${String(9e12 - now).padStart(13, "0")}:${String(card.id || now).replace(/[^\w-]/g, "")}`;
    const ttl = 86400 * Number(env.CARDS_TTL_DAYS || 14);
    await env.CARDS.put(key, JSON.stringify({ ...card, key, received: now }), { expirationTtl: ttl });
    return json({ ok: true, key });
  }

  if (req.method === "GET") {
    const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!env.CARDS_READ_KEY || !same(auth, env.CARDS_READ_KEY)) return json({ error: "forbidden" }, 403);
    const limit = Math.min(Number(new URL(req.url).searchParams.get("limit") || 20), 50);
    const { keys } = await env.CARDS.list({ prefix: "card:", limit });
    const items = (await Promise.all(keys.map((k) => env.CARDS.get(k.name, "json")))).filter(Boolean);
    return json({ cards: items });
  }
  return json({ error: "method not allowed" }, 405);
}

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---- Nagranie z ERP (przycisk „Расшифровать” we wtyczce) ----
// POST /transcribe-url  (Authorization: Bearer CARDS_READ_KEY)  {url, name}
// url: podpisany link S3 (https, *.amazonaws.com) — tylko taki host; reszta jak przy audio z Telegrama.
async function transcribeUrl(req, env) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.CARDS_READ_KEY || !same(auth, env.CARDS_READ_KEY)) return json({ error: "forbidden" }, 403);
  let body;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  let u;
  try { u = new URL(String(body.url || "")); } catch { return json({ error: "bad url" }, 400); }
  if (u.protocol !== "https:" || !/\.amazonaws\.com$/i.test(u.hostname)) return json({ error: "host not allowed" }, 400);
  const chat = allowed(env)[0];
  if (!chat) return json({ error: "no chat configured" }, 500);
  const name = String(body.name || "call").replace(/[^\w.\- ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, "_").slice(0, 80);
  const ok = await dispatch(env, { audio_url: u.toString(), file_name: name, chat_id: chat });
  if (ok) await send(env, chat, `Принял запись из ERP (${name}), обрабатываю (5–15 мин).`);
  return json({ ok }, ok ? 200 : 502);
}

// ---- Notatki → powiadomienia w przeglądarce ----
// Bot: „/n tekst” → KV note:*; GET /notes (Authorization: Bearer CARDS_READ_KEY) — wtyczka pokazuje powiadomienia.
async function notes(req, env) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!env.CARDS) return json({ error: "KV CARDS not bound" }, 500);
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.CARDS_READ_KEY || !same(auth, env.CARDS_READ_KEY)) return json({ error: "forbidden" }, 403);
  const { keys } = await env.CARDS.list({ prefix: "note:", limit: 30 });
  const items = (await Promise.all(keys.map(async (k) => { const v = await env.CARDS.get(k.name, "json"); return v && { ...v, key: k.name }; }))).filter(Boolean);
  return json({ notes: items });
}
