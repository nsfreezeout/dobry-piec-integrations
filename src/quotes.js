// Dobry Piec Wyceny — MCP connector for the voice Claude assistant (claude.ai app),
// same pattern as BI Reader: Streamable HTTP, JSON responses, no dependencies.
// URL: https://<worker>/mcp/<MCP_SECRET>   (check: .../mcp/<MCP_SECRET>/check)
//
// Quotes live in KV (binding CARDS, prefix "quote:"), never in the repository.
// Rendering and e-mail run in GitHub Actions (workflow quote.yml), which reads the quote
// from GET /quotes/<nr> with the x-cards-secret header.

const VERSION = "1.0.0";
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const TZ = "Europe/Warsaw";
const FIRST_NR = 397; // lowest number the assistant has ever been able to use
const MANUAL_MAX = 454; // numbers up to this one are taken by quotes made by hand
const VAT_RATES = [8, 23]; // percent; the first one is the default
const MARGIN_DIV = 0.7;

// Netto prices. The owner's rule (08.12.2026):
// brutto = (montaż + sprzedawca + materiały + kocioł (cena Onninen) + komin + dodatki) / 0.7, VAT 8% lub 23%.
const DEFAULT_PRICES = {
  montaz: {
    otwarta: 1000,
    zamknieta: 1200,
    zamknieta_podl_kom_podl_zas: 1400,
    zamknieta_mont_kom_podl_zas: 1800,
    zamknieta_podl_kom_mont_zas: 1600,
    zamknieta_mont_kom_mont_zas: 2000,
  },
  sprzedawca: 1200,
  materialy: 2000,
  kotly: {
    "Junkers Cerapur GC2200W 20/25C": 3537.84,
  },
  kominy: {
    "Ø80/125 przez dach C33x, 7–9 m": 3864,
  },
  zrodla: {
    "Junkers Cerapur GC2200W 20/25C": "Onninen DBX561, 08.12.2026",
    "Ø80/125 przez dach C33x, 7–9 m": "cennik katalogowy Bosch 2026 (bez rabatu) — potwierdzić w Onninen",
  },
};

const INSTRUCTIONS = `Wyceny Dobry Piec (montaż i wymiana kotłów gazowych). Rozmawiaj po rosyjsku, wyceny są po polsku.
Kolejność: 1) oblicz (cennik + formuła właściciela), 2) utworz_wycene — PDF trafia do czatu Telegram „Wyceny”, 3) wyslij_wycene — dopiero po wyraźnym „да/tak”.
Przed wyslij_wycene ZAWSZE przeczytaj na głos numer wyceny, kwotę brutto i adres e-mail litera po literze i czekaj na „да”. Bez tego nie wysyłaj.
Klientowi pokazujemy tylko jedną cenę (brutto, VAT 8% domyślnie, 23% na życzenie właściciela) — rozbicie kosztów jest tylko dla właściciela.
Pakiety nazywają się „Dobry <Marka>” (np. Dobry Junkers). Jeśli ceny kotła lub komina nie ma w cenniku, zapytaj o cenę netto Onninen. Zmiana cennika (zmien_cene) — tylko po „да”.
Dane klienta (e-mail, telefon) możesz wziąć z ERP (konektor DY_ERP), jeśli jest dostępny; inaczej zapytaj.`;

const S = (description, extra = {}) => ({ type: "string", description, ...extra });
const N = (description) => ({ type: "number", description });

const TOOLS = [
  { name: "cennik", description: "Aktualny cennik netto: montaż wg typu komory, sprzedawca, materiały, kotły (cena Onninen), kominy.",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "oblicz", description: "Policz cenę wg formuły: (montaż + sprzedawca + materiały + kocioł + komin + dodatki) / 0.7 = brutto; vat 8 (domyślnie) lub 23. Zwraca rozbicie (tylko dla właściciela) i brutto.",
    inputSchema: { type: "object", required: ["montaz"], properties: {
      montaz: S("Typ montażu: otwarta | zamknieta | zamknieta_podl_kom_podl_zas | zamknieta_mont_kom_podl_zas | zamknieta_podl_kom_mont_zas | zamknieta_mont_kom_mont_zas"),
      kociol: S("Nazwa kotła z cennika (albo podaj kociol_cena)"),
      kociol_cena: N("Cena netto kotła, jeśli nie ma w cenniku"),
      komin: S("Nazwa komina z cennika (pomiń, jeśli komin zostaje)"),
      komin_cena: N("Cena netto komina, jeśli nie ma w cenniku"),
      dodatki: N("Inne koszty netto (opcjonalnie)"),
      bez_sprzedawcy: { type: "boolean", description: "true — bez 1200 dla sprzedawcy" },
      vat: N("Stawka VAT: 8 (domyślnie) lub 23") } },
    annotations: { readOnlyHint: true } },
  { name: "utworz_wycene", description: "Utwórz wycenę (kolejny numer albo podany nr), wygeneruj PDF i wyślij go do czatu Telegram „Wyceny” do sprawdzenia. Klient NIC nie dostaje. Wszystkie teksty po polsku.",
    inputSchema: { type: "object", required: ["miejscowosc", "pakiet", "tytul", "opis", "brutto", "zakres"], properties: {
      miejscowosc: S("Miejscowość, np. Milanówek"),
      ulica: S("Ulica i numer, np. ul. Kościuszki 5 (opcjonalnie)"),
      obiekt: S("np. mieszkanie w bloku, 1 piętro / dom jednorodzinny"),
      obecny_kociol: S("Obecny kocioł, np. Junkers ZWE 24-2"),
      pakiet: S("Nazwa pakietu: Dobry <Marka>, np. Dobry Junkers"),
      tytul: S("Tytuł pozycji ze słowem „Sprzedaż”, np. Sprzedaż i wymiana kotła na kondensacyjny (max ~45 znaków)"),
      opis: S("Linia pod tytułem, zaczyna się od nazwy pakietu, np. Pakiet Dobry Junkers: Cerapur GC2200W 20/25C + nowy system spalinowy Ø80/125"),
      brutto: N("Cena brutto z obliczenia lub podana przez właściciela"),
      vat: N("Stawka VAT: 8 (domyślnie) lub 23"),
      nr: S("Własny numer wyceny (opcjonalnie), wyższy niż 454 i niezajęty"),
      marka_gwarancji: S("Marka do gwarancji urządzeń, np. Junkers Bosch"),
      zakres: { type: "array", description: "Zakres prac: do 7 pozycji [tytuł, krótki opis]. Pierwsza pozycja zawsze „Sprzedaż i dostawa kotła <model>” (klient ma wiedzieć, że kocioł sprzedajemy my). Bez filtra magnetycznego i bez osobnej pozycji demontażu/utylizacji, chyba że właściciel prosi.",
        items: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 }, maxItems: 7 },
      serwis24: { type: "boolean", description: "true — klient bierze dodatkowo płatny pakiet Serwis 24H (cena już w brutto)" },
      uwaga: S("Wyróżniona uwaga w sekcji Warunki, np. Zgodnie z prośbą klienta wycena uległa zmianie w pozycjach i w cenie."),
      dane_tech_tytul: S("Nagłówek strony 2 z danymi technicznymi, np. Saunier Duval IsoTwin Condens T26-CS/1"),
      dane_tech: { type: "array", description: "Dane techniczne urządzenia (strona 2 PDF): do 24 wierszy [parametr, wartość]",
        items: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 }, maxItems: 24 },
      email: S("E-mail klienta (opcjonalnie, do późniejszej wysyłki)"),
      erp: S("Numer zamówienia w ERP, np. DP-0424 (opcjonalnie)"),
      kalkulacja: S("Rozbicie z narzędzia oblicz (wewnętrzne, nie trafia do PDF)") } },
    annotations: { destructiveHint: false } },
  { name: "popraw_wycene", description: "Popraw istniejącą wycenę (te same pola co utworz_wycene, tylko zmieniane) i wyślij nowy PDF do czatu „Wyceny”.",
    inputSchema: { type: "object", required: ["nr", "zmiany"], properties: {
      nr: S("Numer wyceny"), zmiany: { type: "object", description: "Pola do zmiany, np. {\"brutto\": 15900}" } } },
    annotations: { destructiveHint: false } },
  { name: "wyslij_wycene", description: "WYSYŁKA DO KLIENTA: e-mail z PDF z sales@dobry-piec.pl + kopia do czatu „Wyceny”. Wywołuj TYLKO po przeczytaniu na głos numeru, kwoty i e-maila litera po literze i wyraźnym „да/tak” właściciela.",
    inputSchema: { type: "object", required: ["nr", "email", "potwierdzone"], properties: {
      nr: S("Numer wyceny"), email: S("E-mail klienta"),
      potwierdzone: { type: "boolean", description: "true tylko po wyraźnym „да/tak” właściciela w tej rozmowie" } } },
    annotations: { destructiveHint: true, openWorldHint: true } },
  { name: "wyceny", description: "Ostatnie wyceny: numer, data, miejscowość, brutto, status (szkic / wysłana).",
    inputSchema: { type: "object", properties: { n: N("Ile (1–30), domyślnie 10") } }, annotations: { readOnlyHint: true } },
  { name: "pokaz_wycene", description: "Pełne dane jednej wyceny (w tym kalkulacja wewnętrzna).",
    inputSchema: { type: "object", required: ["nr"], properties: { nr: S("Numer wyceny") } }, annotations: { readOnlyHint: true } },
  { name: "zmien_cene", description: "Zmień cenę netto w cenniku (np. nowa cena Onninen). Tylko po „да” właściciela.",
    inputSchema: { type: "object", required: ["grupa", "nazwa", "cena"], properties: {
      grupa: S("kotly | kominy | montaz | sprzedawca | materialy"),
      nazwa: S("Nazwa pozycji (dla sprzedawca/materialy dowolna)"),
      cena: N("Nowa cena netto"), zrodlo: S("Skąd cena, np. Onninen 08.12.2026") } },
    annotations: { destructiveHint: false } },
];

// ---------- HTTP ----------

export async function mcp(req, env, parts) {
  if (!env.MCP_SECRET || !same(decodeURIComponent(parts[1] || ""), env.MCP_SECRET)) return text("Not found", 404);
  if (parts[2] === "check" && req.method === "GET") {
    const nr = await env.CARDS.get("quote_seq");
    return text(`OK: Dobry Piec Wyceny ${VERSION}. Ostatni numer: ${Math.max(Number(nr) || 0, MANUAL_MAX)}. KV: ${env.CARDS ? "ok" : "brak"}.`);
  }
  if (parts.length !== 2) return text("Not found", 404);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST", ...cors() } });
  let body;
  try { body = await req.json(); } catch { return json(rpcError(null, -32700, "Parse error"), 400); }
  const batch = Array.isArray(body);
  const out = [];
  for (const msg of batch ? body : [body]) {
    const r = await handle(msg, env);
    if (r) out.push(r);
  }
  if (!out.length) return new Response(null, { status: 202, headers: cors() });
  return json(batch ? out : out[0]);
}

// GET /quotes/<nr> and POST /quotes/<nr>/sent — for the GitHub Action (x-cards-secret).
export async function quotesApi(req, env, parts) {
  if (!env.CARDS_PUSH_SECRET || !same(req.headers.get("x-cards-secret") || "", env.CARDS_PUSH_SECRET))
    return json({ error: "forbidden" }, 403);
  const nr = parts[1];
  const q = await env.CARDS.get(`quote:${nr}`, "json");
  if (!q) return json({ error: "not found" }, 404);
  if (req.method === "GET" && parts.length === 2) return json(q);
  if (req.method === "POST" && parts[2] === "sent") {
    const r = await req.json().catch(() => ({}));
    q.status = r.ok ? "wysłana" : "błąd wysyłki";
    q.sent_at = new Date().toISOString();
    if (r.error) q.send_error = String(r.error).slice(0, 300);
    await env.CARDS.put(`quote:${nr}`, JSON.stringify(q));
    return json({ ok: true });
  }
  return json({ error: "bad request" }, 400);
}

const cors = () => ({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version" });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors() } });
const text = (t, status = 200) => new Response(t, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function handle(msg, env) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string")
    return msg && msg.id !== undefined ? rpcError(msg.id, -32600, "Invalid request") : null;
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return null;
  try {
    switch (method) {
      case "initialize":
        return { jsonrpc: "2.0", id, result: {
          protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "dobry-piec-wyceny", title: "Dobry Piec Wyceny", version: VERSION },
          instructions: INSTRUCTIONS } };
      case "ping": return { jsonrpc: "2.0", id, result: {} };
      case "tools/list": return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const t = await callTool(params.name, params.arguments || {}, env);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: t }] } };
      }
      default: return rpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    if (method === "tools/call")
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Błąd: ${e.message}` }], isError: true } };
    return rpcError(id, -32603, e.message);
  }
}

async function callTool(name, a, env) {
  switch (name) {
    case "cennik": return cennik(env);
    case "oblicz": return (await oblicz(env, a)).text;
    case "utworz_wycene": return utworz(env, a);
    case "popraw_wycene": return popraw(env, a);
    case "wyslij_wycene": return wyslij(env, a);
    case "wyceny": return lista(env, a.n);
    case "pokaz_wycene": return pokaz(env, a.nr);
    case "zmien_cene": return zmienCene(env, a);
    default: throw new Error(`nie ma narzędzia: ${name}`);
  }
}

// ---------- logic ----------

const zl = (v) => Number(v).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " zł";
const r2 = (v) => Math.round(v * 100) / 100;

async function prices(env) {
  const p = await env.CARDS.get("prices", "json");
  return p || structuredClone(DEFAULT_PRICES);
}

async function cennik(env) {
  const p = await prices(env);
  const lines = ["Montaż netto:"];
  for (const [k, v] of Object.entries(p.montaz)) lines.push(`  ${k}: ${zl(v)}`);
  lines.push(`Sprzedawca: ${zl(p.sprzedawca)}`, `Materiały: ${zl(p.materialy)}`, "Kotły netto:");
  for (const [k, v] of Object.entries(p.kotly)) lines.push(`  ${k}: ${zl(v)}${p.zrodla?.[k] ? ` (${p.zrodla[k]})` : ""}`);
  lines.push("Kominy netto:");
  for (const [k, v] of Object.entries(p.kominy)) lines.push(`  ${k}: ${zl(v)}${p.zrodla?.[k] ? ` (${p.zrodla[k]})` : ""}`);
  lines.push(`Formuła: suma / ${MARGIN_DIV}, VAT ${VAT_RATES.join(" lub ")}%.`);
  return lines.join("\n");
}

function pick(map, name, label) {
  if (!name) return null;
  if (name in map) return [name, map[name]];
  const n = name.toLowerCase();
  const hit = Object.keys(map).find((k) => k.toLowerCase().includes(n) || n.includes(k.toLowerCase()));
  if (!hit) throw new Error(`${label} „${name}” nie ma w cenniku — podaj cenę netto (Onninen) albo dodaj ją przez zmien_cene`);
  return [hit, map[hit]];
}

async function oblicz(env, a) {
  const p = await prices(env);
  if (!(a.montaz in p.montaz)) throw new Error(`nieznany typ montażu: ${a.montaz}. Dostępne: ${Object.keys(p.montaz).join(", ")}`);
  const rows = [[`Montaż (${a.montaz})`, p.montaz[a.montaz]]];
  if (!a.bez_sprzedawcy) rows.push(["Sprzedawca", p.sprzedawca]);
  rows.push(["Materiały", p.materialy]);
  if (a.kociol_cena != null) rows.push([`Kocioł${a.kociol ? ` ${a.kociol}` : ""}`, Number(a.kociol_cena)]);
  else if (a.kociol) { const [k, v] = pick(p.kotly, a.kociol, "Kocioł"); rows.push([`Kocioł ${k}`, v]); }
  if (a.komin_cena != null) rows.push([`Komin${a.komin ? ` ${a.komin}` : ""}`, Number(a.komin_cena)]);
  else if (a.komin) { const [k, v] = pick(p.kominy, a.komin, "Komin"); rows.push([`Komin ${k}`, v]); }
  if (a.dodatki) rows.push(["Dodatki", Number(a.dodatki)]);
  const sum = r2(rows.reduce((s, [, v]) => s + v, 0));
  const brutto = r2(sum / MARGIN_DIV);
  const vat = checkVat(a.vat);
  const netto = r2(brutto / (1 + vat / 100));
  const t = rows.map(([k, v]) => `${k}: ${zl(v)}`).join("\n") +
    `\nSuma kosztów netto: ${zl(sum)}\nCENA BRUTTO: ${zl(brutto)} (netto ${zl(netto)} + VAT ${vat}% ${zl(r2(brutto - netto))})` +
    `\nZaliczka 30%: ${zl(r2(brutto * 0.3))}`;
  return { brutto, text: t };
}

function today() {
  const o = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${o.day}.${o.month}.${o.year}`;
}

function checkVat(v) {
  if (v === undefined || v === null || v === "") return VAT_RATES[0];
  const n = Number(v);
  if (!VAT_RATES.includes(n)) throw new Error(`VAT: dozwolone ${VAT_RATES.join(" lub ")}`);
  return n;
}

function validate(q) {
  q.vat = checkVat(q.vat);
  for (const f of ["miejscowosc", "pakiet", "tytul", "opis"]) if (!q[f] || !String(q[f]).trim()) throw new Error(`brak pola ${f}`);
  if (!(Number(q.brutto) > 0)) throw new Error("brutto musi być > 0");
  if (!Array.isArray(q.zakres) || !q.zakres.length) throw new Error("zakres: podaj 1–7 pozycji [tytuł, opis]");
  q.zakres = q.zakres.slice(0, 7).map((x) => [String(x[0] || ""), String(x[1] || "")]);
  if (q.dane_tech !== undefined) {
    if (!Array.isArray(q.dane_tech)) throw new Error("dane_tech: podaj tablicę [parametr, wartość]");
    q.dane_tech = q.dane_tech.slice(0, 24).map((x) => [String(x[0] || ""), String(x[1] || "")]).filter((x) => x[0] && x[1]);
    if (!q.dane_tech.length) delete q.dane_tech;
  }
  if (!/^Dobry\s/.test(q.pakiet)) q.pakiet = `Dobry ${q.pakiet}`;
  if (q.email) q.email = checkEmail(q.email);
}

function checkEmail(e) {
  const s = String(e).trim().toLowerCase();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(s)) throw new Error(`niepoprawny e-mail: ${e}`);
  return s;
}

async function nextNr(env) {
  const cur = Math.max(Number(await env.CARDS.get("quote_seq")) || 0, MANUAL_MAX);
  const nr = cur + 1;
  await env.CARDS.put("quote_seq", String(nr));
  return String(nr);
}

async function takeNr(env, wanted) {
  const s = String(wanted).trim();
  if (!/^\d{1,6}$/.test(s) || Number(s) <= MANUAL_MAX) throw new Error(`nr: podaj liczbę większą niż ${MANUAL_MAX}`);
  const nr = String(Number(s));
  if (await env.CARDS.get(`quote:${nr}`)) throw new Error(`wycena ${nr} już istnieje`);
  const cur = Number(await env.CARDS.get("quote_seq")) || 0;
  await env.CARDS.put("quote_seq", String(Math.max(cur, Number(nr))));
  return nr;
}

async function dispatch(env, nr, mode) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`, accept: "application/vnd.github+json",
      "user-agent": "dobry-piec-wyceny", "content-type": "application/json" },
    body: JSON.stringify({ event_type: "quote", client_payload: { nr, mode } }),
  });
  if (!r.ok) throw new Error(`GitHub dispatch ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const FIELDS = ["miejscowosc", "ulica", "obiekt", "obecny_kociol", "pakiet", "tytul", "opis", "brutto",
  "marka_gwarancji", "zakres", "email", "erp", "kalkulacja", "vat", "serwis24", "dane_tech", "dane_tech_tytul", "uwaga"];

async function utworz(env, a) {
  const q = {};
  for (const f of FIELDS) if (a[f] !== undefined && a[f] !== "") q[f] = a[f];
  q.brutto = r2(Number(q.brutto));
  validate(q);
  q.nr = a.nr ? await takeNr(env, a.nr) : await nextNr(env);
  q.data = today();
  q.status = "szkic";
  q.created_at = new Date().toISOString();
  await env.CARDS.put(`quote:${q.nr}`, JSON.stringify(q));
  await dispatch(env, q.nr, "build");
  return `Wycena ${q.nr} utworzona: ${q.miejscowosc}, ${q.pakiet}, ${zl(q.brutto)} brutto. PDF będzie w czacie Telegram „Wyceny” za ok. 1 minutę. Do klienta nic nie wysłano.`;
}

async function load(env, nr) {
  const q = await env.CARDS.get(`quote:${String(nr).trim()}`, "json");
  if (!q) throw new Error(`nie ma wyceny ${nr}`);
  return q;
}

async function popraw(env, a) {
  const q = await load(env, a.nr);
  const z = a.zmiany || {};
  for (const f of FIELDS) if (z[f] !== undefined) q[f] = z[f];
  if (z.brutto !== undefined) q.brutto = r2(Number(z.brutto));
  validate(q);
  q.status = "szkic";
  q.updated_at = new Date().toISOString();
  await env.CARDS.put(`quote:${q.nr}`, JSON.stringify(q));
  await dispatch(env, q.nr, "build");
  return `Wycena ${q.nr} poprawiona (${Object.keys(z).join(", ")}). Nowy PDF w czacie „Wyceny” za ok. 1 minutę.`;
}

async function wyslij(env, a) {
  if (a.potwierdzone !== true) throw new Error("brak potwierdzenia: przeczytaj właścicielowi numer, kwotę i e-mail i poczekaj na „да”");
  const q = await load(env, a.nr);
  q.email = checkEmail(a.email);
  q.status = "wysyłanie";
  await env.CARDS.put(`quote:${q.nr}`, JSON.stringify(q));
  await dispatch(env, q.nr, "send");
  return `Wysyłam wycenę ${q.nr} (${zl(q.brutto)}) na ${q.email}. Potwierdzenie ✅ / ❌ pojawi się w czacie „Wyceny” za ok. 1 minutę.`;
}

async function lista(env, n) {
  const k = Math.min(30, Math.max(1, parseInt(n, 10) || 10));
  const { keys } = await env.CARDS.list({ prefix: "quote:" });
  const nrs = keys.map((x) => x.name.slice(6)).filter((x) => Number(x) >= FIRST_NR)
    .sort((a, b) => b - a).slice(0, k);
  if (!nrs.length) return `Brak wycen utworzonych przez asystenta (ostatnia ręczna: ${MANUAL_MAX}).`;
  const qs = (await Promise.all(nrs.map((x) => env.CARDS.get(`quote:${x}`, "json")))).filter(Boolean);
  return qs.map((q) => `${q.nr} · ${q.data} · ${q.miejscowosc}${q.ulica ? `, ${q.ulica}` : ""} · ${zl(q.brutto)} · ${q.status}${q.email ? ` · ${q.email}` : ""}${q.erp ? ` · ${q.erp}` : ""}`).join("\n");
}

async function pokaz(env, nr) {
  const q = await load(env, nr);
  return JSON.stringify(q, null, 2);
}

async function zmienCene(env, a) {
  const p = await prices(env);
  const cena = r2(Number(a.cena));
  if (!(cena >= 0)) throw new Error("cena musi być liczbą");
  const g = a.grupa;
  let old;
  if (g === "sprzedawca" || g === "materialy") { old = p[g]; p[g] = cena; }
  else if (["kotly", "kominy", "montaz"].includes(g)) {
    if (g === "montaz" && !(a.nazwa in p.montaz)) throw new Error(`nieznany typ montażu: ${a.nazwa}`);
    old = p[g][a.nazwa]; p[g][a.nazwa] = cena;
    if (a.zrodlo) (p.zrodla ||= {})[a.nazwa] = a.zrodlo;
  } else throw new Error("grupa: kotly | kominy | montaz | sprzedawca | materialy");
  await env.CARDS.put("prices", JSON.stringify(p));
  return `Cennik: ${g}${a.nazwa && !["sprzedawca", "materialy"].includes(g) ? ` / ${a.nazwa}` : ""}: ${old == null ? "nowa pozycja" : zl(old)} → ${zl(cena)}.`;
}
