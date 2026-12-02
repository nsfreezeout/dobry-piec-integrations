# Roadmap — jedna baza

Cel: jedno miejsce (baza + Telegram + panel web) dla ERP, CRM, zakupów i rozmów.

## Moduły
| # | Moduł | Źródło danych | Interfejs | Zależy od |
|---|---|---|---|---|
| 1 | Rdzeń: baza + Worker | Cloudflare D1/KV | API | — |
| 2 | ERP ↔ CRM | API/webhooki ERP i CRM | Telegram | wybór CRM, API ERP |
| 3 | GitHub | webhooki | Telegram | — |
| 4 | Zakupy w sklepach dostawców | API B2B dostawców; parsowanie e-maili z potwierdzeniami zamówień; feedy cen | panel + Telegram | lista sklepów |
| 5 | Asystent rozmów na żywo | strumień audio z telefonii → STT (PL, streaming) → LLM → podpowiedzi | panel web (popup) | operator telefonii |

## Moduł 4 — zakupy
- Kolejność źródeł: oficjalne API/B2B → e-maile z zamówień/faktur → eksport CSV. Scraping tylko gdy regulamin sklepu pozwala.
- Dane: produkt, cena, dostępność, historia zamówień, faktury → powiązanie z zleceniem w ERP.
- Hasła do sklepów — tylko w sekretach, nigdy w repo.

## Moduł 5 — asystent rozmów
- Przepływ: telefonia (media stream) → STT streaming → kontekst (klient z CRM, zlecenia z ERP) → LLM → podpowiedź < 2 s.
- Podpowiedzi: w panelu web (Telegram za wolny i za głośny na rozmowę).
- Po rozmowie: streszczenie, zadania, notatka w CRM.
- Prawo (PL/RODO): rozmówca musi być poinformowany o nagrywaniu/analizie; podstawa prawna i retencja nagrań — do ustalenia przed startem.

## Kolejność
1 → 2 → 3 → 4 → 5 (5 najdroższy i wymaga telefonii z dostępem do strumienia audio).
