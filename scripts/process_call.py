"""Telegram audio → faster-whisper → Claude (subskrypcja przez Claude Code lub API; karta klienta JSON) → czat ERP + magazyn kart (Worker).

Transkrypcja i wynik nie trafiają do logów ani do repozytorium.
Karta: wiadomości w czacie (każde pole osobno) i POST do Workera (/cards), skąd bierze ją wtyczka przeglądarki.
"""
import html
import io
import json
import re
import os
import subprocess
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


def tg(method, attempts=5, **kw):
    # Telegram sometimes drops the connection (reset by peer): retry with backoff, never lose a finished card.
    for n in range(attempts):
        for f in (kw.get("files") or {}).values():
            if isinstance(f, tuple) and hasattr(f[1], "seek"):
                f[1].seek(0)
        try:
            r = requests.post(f"{TG}/{method}", timeout=60, **kw)
            if r.status_code == 429 or r.status_code >= 500:
                wait = int(r.json().get("parameters", {}).get("retry_after", 0)) if r.status_code == 429 else 0
                raise requests.ConnectionError(f"telegram {r.status_code}", response=r) if not wait else _Retry(wait)
            r.raise_for_status()
            return r.json()["result"]
        except (requests.ConnectionError, requests.Timeout, _Retry) as e:
            if n == attempts - 1:
                raise
            time.sleep(getattr(e, "wait", 0) or 2 ** n * 3)


class _Retry(Exception):
    def __init__(self, wait):
        super().__init__(f"retry after {wait}s")
        self.wait = wait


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


def download_url(url, dest):
    # Link z ERP (S3 podpisany): tylko https i host *.amazonaws.com; link nie trafia do logów.
    from urllib.parse import urlparse
    u = urlparse(url)
    if u.scheme != "https" or not (u.hostname or "").lower().endswith(".amazonaws.com"):
        raise ValueError("niedozwolony adres nagrania")
    with requests.get(url, stream=True, timeout=300) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)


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


def card_system_prompt():
    system = (ROOT / "prompts" / "call_card.md").read_text(encoding="utf-8")
    return system.replace("{CARD_LANGUAGE}", os.environ.get("CARD_LANGUAGE") or "polski")


def card_user_message(transcript, lang, duration):
    return f"Język nagrania: {lang}. Czas trwania: {int(duration // 60)} min.\n\n<transcript>\n{transcript}\n</transcript>"


def extract_card(transcript, lang, duration):
    # Subskrypcja Claude (Claude Code CLI) — gdy jest CLAUDE_CODE_OAUTH_TOKEN; inaczej Claude API (klucz, płatne).
    if os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"):
        card = extract_card_cli(transcript, lang, duration)
    else:
        card = extract_card_api(transcript, lang, duration)
    return clean_card(card)


UNSURE = re.compile(r"\s*[\(\[]\s*\?+\s*[\)\]]|\s*\?{2,}")


def clean_card(card):
    """Pola trafiają prosto do CRM/ERP: bez znaczników niepewności „(?)” (zostają tylko w notatce)."""
    for k, v in list(card.items()):
        if k != "notatka" and isinstance(v, str):
            card[k] = UNSURE.sub("", v).strip()
    return card


def extract_card_cli(transcript, lang, duration):
    """Claude Code w trybie -p: bez narzędzi i MCP (transkrypcja to niezaufany tekst), wynik wg JSON Schema."""
    cmd = [
        "claude", "-p",
        "--model", os.environ.get("CLAUDE_MODEL") or "sonnet",
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "",
        "--no-session-persistence",
        "--system-prompt", card_system_prompt(),
        "--json-schema", json.dumps(SCHEMA),
        "--output-format", "json",
    ]
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    # Token skopiowany z terminala bywa łamany na kilka linii — usuń wszystkie białe znaki.
    env["CLAUDE_CODE_OAUTH_TOKEN"] = "".join(env["CLAUDE_CODE_OAUTH_TOKEN"].split())
    r = subprocess.run(cmd, input=card_user_message(transcript, lang, duration), capture_output=True,
                       text=True, timeout=600, env=env)
    try:
        out = json.loads(r.stdout)
    except json.JSONDecodeError:
        raise RuntimeError(f"Claude Code: {(r.stderr or r.stdout).strip()[:300]}") from None
    if out.get("is_error") or not out.get("structured_output"):
        raise RuntimeError(f"Claude Code: {str(out.get('result') or out.get('subtype'))[:300]}")
    return out["structured_output"]


def extract_card_api(transcript, lang, duration):
    client = anthropic.Anthropic()
    resp = client.beta.messages.create(
        model=os.environ.get("CLAUDE_MODEL") or "claude-sonnet-5-5",
        max_tokens=8000,
        system=card_system_prompt(),
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        messages=[{"role": "user", "content": card_user_message(transcript, lang, duration)}],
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
            if os.environ.get("AUDIO_URL"):
                download_url(os.environ["AUDIO_URL"], audio)
            else:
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
