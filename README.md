# dobry-piec-integrations

Integracje Dobry Piec / DY Energy: ERP ↔ CRM ↔ GitHub ↔ Telegram.

## Schemat

```
ERP (webhook/API) ─┐
CRM (webhook/API) ─┼─► Cloudflare Worker ─► Telegram Bot ─► czaty/grupy
GitHub (webhook)  ─┘          ▲
                              └── komendy z Telegrama (/zamowienie, /zadanie, ...)
```

## Status
- [x] Repozytorium, szkielet Workera, webhook Telegrama
- [x] Scenariusz 1: nagranie (PL) → transkrypcja → karta klienta w czacie + wtyczka przeglądarki (kod, nieprzetestowany na żywo)
- [ ] Deploy Workera (token Cloudflare bez dostępu do konta)
- [ ] CRM / ERP: API, zadania automatycznie
- [ ] Zakupy u dostawców, asystent rozmów — zob. ROADMAP.md

## Scenariusz 1: rozmowa → komentarz operatora → karta w ERP
```
nagranie z CRM ─► bot Telegram ─► Worker ─► GitHub Actions
   faster-whisper (pl, large-v3-turbo) ─► Claude: karta JSON (prompts/call_card.md)
      ├─► czat OUTPUT_CHAT_ID: nagłówek + 7 wiadomości (Klient, Telefon, E-mail, Adres, Cena, Data i czas, Notatka) + transkrypcja .txt
      └─► Worker POST /cards (KV, TTL 14 dni) ─► wtyczka w przeglądarce ─► „Wypełnij kartę” w ERP/CRM
```
1. Wyślij plik audio botowi (≤ 20 MB — limit Telegram Bot API).
2. Po 5–15 min: karta w czacie (wartości w `code` — dotknięcie kopiuje) i w wtyczce (liczba nowych kart na ikonie).
3. Otwórz kartę klienta w ERP/CRM → okienko „Nowa rozmowa… Wypełnij kartę” (lub ikona wtyczki → karta → „Wypełnij”).
   Wtyczka rozpoznaje pola po etykietach/nazwach (PL/EN/RU), nie nadpisuje wypełnionych pól (żółta ramka), Notatkę dopisuje.
   Zapis karty w ERP — zawsze ręcznie, po sprawdzeniu.

Prompt: `prompts/call_card.md` (język Notatki: zmienna `CARD_LANGUAGE`, domyślnie `polski`).

### GitHub (Settings → Secrets and variables → Actions)
Secrets: `TELEGRAM_BOT_TOKEN`, `OUTPUT_CHAT_ID`, `ALLOWED_CHAT_IDS`, `CARDS_PUSH_SECRET` oraz
`CLAUDE_CODE_OAUTH_TOKEN` (subskrypcja Claude: `claude setup-token`) **lub** `ANTHROPIC_API_KEY` (płatne API). Gdy jest token subskrypcji — używany jest on.
Variables: `CARDS_URL` (adres Workera); opcjonalnie `WHISPER_MODEL` (domyślnie `large-v3-turbo`), `WHISPER_LANGUAGE` (domyślnie `pl`), `CARD_LANGUAGE`, `CLAUDE_MODEL` (domyślnie `sonnet`).

### Worker
Secrets (`npx wrangler secret put …`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ALLOWED_CHAT_IDS`,
`GITHUB_DISPATCH_TOKEN` (fine-grained PAT tylko do tego repo, Contents: read and write),
`CARDS_PUSH_SECRET` (ten sam co w GitHub), `CARDS_READ_KEY` (klucz dla wtyczki).
KV: `npx wrangler kv namespace create CARDS` → id do `wrangler.toml`. Opcjonalnie var `CARDS_TTL_DAYS` (14).

### Wtyczka (Chrome / Edge)
`chrome://extensions` → Tryb dewelopera → „Załaduj rozpakowane” → folder `extension/`.
Ustawienia wtyczki: adres Workera, `CARDS_READ_KEY`, adresy ERP/CRM (dla automatycznej podpowiedzi);
gdy pole nie jest rozpoznane — selektor CSS w „Selektory pól”.

#### 📍 Wolne terminy blisko klienta (od 1.1.0)
Na stronie kalendarza ERP (widok tygodnia) przycisk „📍 Wolne terminy” (albo ikona wtyczki → „Wolne terminy”).
Wpisz rejon / miejscowość / kod pocztowy klienta → do 7 propozycji: dzień, godzina, technik, odległość do sąsiedniej wizyty.
- Czyta wizyty widoczne na stronie: godziny, DP, kod pocztowy z adresu, technik (ostatnia linia karty; „не назначен” pomijane).
- Okno: wizyta 2 h, dzień 8:00–18:00, pn–sob, 10 dni do przodu (Ustawienia → „Wolne terminy”); dojazd ~35 km/h, odległość ×1,3, godziny co 30 min.
- Ranking: najmniejsza odległość do wizyty tuż przed/po oknie, potem bliskość całego dnia technika, potem data.
- Geokodowanie: OpenStreetMap Nominatim, wysyłany tylko kod pocztowy / miejscowość / rejon (bez ulic i nazwisk), wyniki w pamięci wtyczki.
- Gdy coś się nie rozpoznaje — „diagnostyka” w panelu kopiuje opis struktury strony (bez danych klientów).

## Sekrety
Tylko przez `wrangler secret put` / `.dev.vars` (w `.gitignore`):
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ALLOWED_CHAT_IDS`.

## Start
```
npm i
npx wrangler dev
npx wrangler deploy
curl "https://api.telegram.org/bot$TOKEN/setWebhook?url=<worker>/telegram&secret_token=$SECRET"
```

## Wysyłka wyceny (e-mail + Telegram)

Workflow `send-quote`: PDF z `quotes/` idzie do klienta e-mailem (SMTP skrzynki sales@) z kopią BCC do tej skrzynki, a kopia PDF trafia do czatu Telegram „Wyceny” (`QUOTES_CHAT_ID`, zapasowo `OUTPUT_CHAT_ID`) z informacją o wyniku. Po wysyłce PDF jest usuwany z repozytorium.

Sekrety GitHub: `SMTP_HOST`, `SMTP_PORT` (465 lub 587), `SMTP_USER`, `SMTP_PASSWORD` (+ istniejące `TELEGRAM_BOT_TOKEN`, `OUTPUT_CHAT_ID`).

Uruchomienie: `repository_dispatch` typu `send_quote` z `client_payload` `{file, to, nr, subject?, body?}`; puste `to` = tylko Telegram.

## Konektor głosowy „Dobry Piec Wyceny” (MCP)

Ten sam wzorzec co BI Reader: głosowy Claude (aplikacja claude.ai) ↔ własny konektor MCP na tym workerze.
Adres: `https://dobry-piec-integrations.ns-freezeout.workers.dev/mcp/<MCP_SECRET>` (sprawdzenie: `…/<MCP_SECRET>/check`).
Narzędzia: `cennik`, `oblicz`, `utworz_wycene`, `popraw_wycene`, `wyslij_wycene` (tylko po „да”), `wyceny`, `pokaz_wycene`, `zmien_cene`.
Wyceny i cennik są w KV (`quote:<nr>`, `quote_seq`, `prices`), nie w repozytorium. PDF i e-mail robi workflow `quote` (`scripts/quote_job.py` + `scripts/make_quote.py`), PDF trafia do czatu „Wyceny” (`QUOTES_CHAT_ID`).
Podłączenie: claude.ai → Settings → Connectors → Add custom connector → nazwa „Dobry Piec Wyceny”, URL jak wyżej, bez OAuth.
