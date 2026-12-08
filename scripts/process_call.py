"""Telegram audio → faster-whisper → Claude (karta klienta JSON) → czat ERP + magazyn kart (Worker).

Transkrypcja i wynik nie trafiają do logów ani do repozytorium.
Karta: wiadomości w czacie (każde pole osobno) i POST do Workera (/cards), skąd bierze ją wtyczka przeglądarki.
"""
import html
import io
import json
import os
import sys
import tempfile
import time
from pathlib import Path

import anthropic
import requests
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parent.parent
TG = f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}"
TG_FILE = f"https://api.telegram.org/file/bot{os.environ['TELEGRAM_BOT_TOKEN']}"
TG_MAX = 4000
# Podpowiedź dla Whispera: słownictwo branżowe i nazwy marek (rozmowy po polsku).
VOCAB = ("Rozmowa telefoniczna po polsku: Dobry Piec, kocioł gazowy, piec dwufunkcyjny, jednofunkcyjny, "
         "kondensacyjny, zasobnik c.w.u., system powietrzno-spalinowy, komin, filtr magnetyczny, wycena, "
         "zaliczka, montaż, serwis, przegląd, De Dietrich, Vaillant, Junkers, Bosch, Viessmann, Buderus, "
         "Immergas, Termet, Saunier Duval, ulica, numer domu, kod pocztowy, złotych brutto, netto, VAT.")

# Kolejność i etykiety pól karty (klucz JSON → etykieta w czacie i we wtyczce).
FIELDS = [
    ("klient", "Klient"),
    ("telefon", "Telefon"),
    ("email", "E-mail"),
    ("adres", "Adres"),
    ("cena", "Cena"),
    ("data_czas", "Data i czas"),
    ("notatka", "Notatka"),
]
SCHEMA = {
    "type": "object",
    "properties": {**{k: {"type": "string"} for k, _ in FIELDS},
                   "temat": {"type": "string", "enum": ["sprzedaż", "montaż", "serwis", "reklamacja", "inne"]},
                   "jezyk_notatki": {"type": "string"}},
    "required": [k for k, _ in FIELDS] + ["temat", "jezyk_notatki"],
    "additionalProperties": False,
}


def tg(method, **kw):
    r = requests.post(f"{TG}/{method}", timeout=60, **kw)
    r.raise_for_status()
    return r.json()["result"]


def send_text(chat_id, text, reply_to=None, parse_mode=None):
    for i in range(0, len(text), TG_MAX):
        data = {"chat_id": chat_id, "text": text[i : i + TG_MAX]}
        if parse_mode:
            data["parse_mode"] = parse_mode
        if reply_to and i == 0:
            data["reply_parameters"] = {"message_id": int(reply_to)}
        tg("sendMessage", json=data)


def send_doc(chat_id, name, content):
    tg("sendDocument", data={"chat_id": chat_id}, files={"document": (name, io.BytesIO(content.encode()))})


def download(file_id, dest):
    path = tg("getFile", json={"file_id": file_id})["file_path"]
    with requests.get(f"{TG_FILE}/{path}", stream=True, timeout=300) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)


def transcribe(audio_path):
    model = WhisperModel(os.environ.get("WHISPER_MODEL", "large-v3-turbo"), device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        audio_path,
        language=os.environ.get("WHISPER_LANGUAGE") or "pl",
        initial_prompt=os.environ.get("WHISPER_PROMPT") or VOCAB,
        beam_size=5,
        vad_filter=True,
    )
    lines = []
    for s in segments:
        m, sec = divmod(int(s.start), 60)
        lines.append(f"[{m:02d}:{sec:02d}] {s.text.strip()}")
    return "\n".join(lines), info.language, info.duration


def extract_card(transcript, lang, duration):
    system = (ROOT / "prompts" / "call_card.md").read_text(encoding="utf-8")
    system = system.replace("{CARD_LANGUAGE}", os.environ.get("CARD_LANGUAGE") or "polski")
    client = anthropic.Anthropic()
    resp = client.beta.messages.create(
        model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        max_tokens=8000,
        system=system,
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        messages=[{
            "role": "user",
            "content": f"Język nagrania: {lang}. Czas trwania: {int(duration // 60)} min.\n\n<transcript>\n{transcript}\n</transcript>",
        }],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("Model odmówił przetworzenia nagrania")
    text = "".join(b.text for b in resp.content if b.type == "text")
    return json.loads(text)


def send_card(chat_id, name, card):
    """Nagłówek + każde pole osobną wiadomością (wartość w <code> — tap kopiuje w Telegramie)."""
    send_text(chat_id, f"📞 <b>{html.escape(name)}</b> · {html.escape(card.get('temat', ''))}", parse_mode="HTML")
    for key, label in FIELDS:
        value = (card.get(key) or "").strip() or "—"
        send_text(chat_id, f"<b>{label}</b>\n<code>{html.escape(value)}</code>", parse_mode="HTML")


def push_card(card_id, name, card):
    """Zapis karty w Workerze (KV, TTL) — dla wtyczki przeglądarki. Brak konfiguracji = pomijamy."""
    url, secret = os.environ.get("CARDS_URL"), os.environ.get("CARDS_PUSH_SECRET")
    if not (url and secret):
        return False
    body = {"id": card_id, "name": name, "created": int(time.time()), "fields": {k: card.get(k, "") for k, _ in FIELDS},
            "temat": card.get("temat", ""), "labels": dict(FIELDS)}
    r = requests.post(url.rstrip("/") + "/cards", json=body, headers={"x-cards-secret": secret}, timeout=30)
    r.raise_for_status()
    return True


def main():
    src = os.environ["SOURCE_CHAT_ID"]
    allowed = {c.strip() for c in os.environ.get("ALLOWED_CHAT_IDS", "").split(",") if c.strip()}
    if allowed and src not in allowed:
        print("Czat źródłowy spoza listy dozwolonych", file=sys.stderr)
        return 1
    reply_to = os.environ.get("SOURCE_MESSAGE_ID") or None
    out = os.environ["OUTPUT_CHAT_ID"]
    name = Path(os.environ.get("FILE_NAME") or "call").stem
    card_id = f"{src}-{reply_to or int(time.time())}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            audio = os.path.join(tmp, "audio")
            download(os.environ["FILE_ID"], audio)
            transcript, lang, duration = transcribe(audio)
        if not transcript:
            send_text(src, "В записи не распознана речь.", reply_to)
            return 0
        card = extract_card(transcript, lang, duration)
        send_card(out, name, card)
        send_doc(out, f"{name}_transcript.txt", transcript)
        try:
            pushed = push_card(card_id, name, card)
        except requests.RequestException as e:
            pushed = False
            send_text(src, f"Карточка не сохранена для плагина: {type(e).__name__}", reply_to)
        send_text(src, "Готово: карточка в чате ERP" + (" и в плагине." if pushed else "."), reply_to)
    except Exception as e:  # noqa: BLE001 — сообщить пользователю и завершить с ошибкой
        msg = str(e)
        if "file is too big" in msg:
            msg = "файл больше 20 МБ (лимит Telegram Bot API). Сожмите в mp3 или разделите."
        send_text(src, f"Ошибка обработки: {type(e).__name__}: {msg[:300]}", reply_to)
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
