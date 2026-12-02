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
- [ ] CRM: wybór systemu i API
- [ ] ERP: API / webhooki
- [ ] Pierwsze scenariusze
- [ ] Zakupy u dostawców, asystent rozmów — zob. ROADMAP.md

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
