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
- [x] Scenariusz 1: nagranie → transkrypcja → podsumowanie (kod, nieprzetestowany)
- [ ] Zadanie w ERP automatycznie — wymaga API ERP
- [ ] Zakupy u dostawców, asystent rozmów — zob. ROADMAP.md

## Scenariusz 1: nagranie rozmowy → podsumowanie dla ERP
1. Pobierz nagranie z CRM, wyślij plik audio botowi (≤ 20 MB — limit Telegram Bot API).
2. Worker → `repository_dispatch: transcribe` → `.github/workflows/transcribe.yml`.
3. `scripts/process_call.py`: pobranie pliku → faster-whisper (CPU) → Claude z promptem `prompts/call_summary.md`.
4. Podsumowanie + transkrypcja (.txt) → czat `OUTPUT_CHAT_ID`; potwierdzenie → czat źródłowy.

Prompt edytuje się w `prompts/call_summary.md` (bez zmian kodu).

### Sekrety GitHub (Settings → Secrets and variables → Actions)
Secrets: `TELEGRAM_BOT_TOKEN`, `ANTHROPIC_API_KEY`, `OUTPUT_CHAT_ID`, `ALLOWED_CHAT_IDS`.
Variables (opcjonalnie): `WHISPER_MODEL` (domyślnie `medium`), `WHISPER_LANGUAGE` (puste = auto, np. `pl`), `CLAUDE_MODEL`.

### Sekrety Workera
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ALLOWED_CHAT_IDS`, `GITHUB_DISPATCH_TOKEN`
(fine-grained PAT tylko do tego repo, uprawnienie Contents: read and write).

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
