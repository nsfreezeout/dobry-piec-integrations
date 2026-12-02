"""Telegram audio → faster-whisper → Claude (prompt z prompts/) → czat ERP.

Transkrypcja i wynik nie trafiają do logów ani do repozytorium.
"""
import io
import os
import sys
import tempfile
from pathlib import Path

import anthropic
import requests
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parent.parent
TG = f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}"
TG_FILE = f"https://api.telegram.org/file/bot{os.environ['TELEGRAM_BOT_TOKEN']}"
TG_MAX = 4000


def tg(method, **kw):
    r = requests.post(f"{TG}/{method}", timeout=60, **kw)
    r.raise_for_status()
    return r.json()["result"]


def send_text(chat_id, text, reply_to=None):
    for i in range(0, len(text), TG_MAX):
        data = {"chat_id": chat_id, "text": text[i : i + TG_MAX]}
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
    model = WhisperModel(os.environ.get("WHISPER_MODEL", "medium"), device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        audio_path,
        language=os.environ.get("WHISPER_LANGUAGE") or None,
        vad_filter=True,
    )
    lines = []
    for s in segments:
        m, sec = divmod(int(s.start), 60)
        lines.append(f"[{m:02d}:{sec:02d}] {s.text.strip()}")
    return "\n".join(lines), info.language, info.duration


def summarize(transcript, lang, duration):
    system = (ROOT / "prompts" / "call_summary.md").read_text(encoding="utf-8")
    client = anthropic.Anthropic()
    resp = client.beta.messages.create(
        model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        max_tokens=16000,
        system=system,
        output_config={"effort": "medium"},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        messages=[{
            "role": "user",
            "content": f"Язык записи: {lang}. Длительность: {int(duration // 60)} мин.\n\n<transcript>\n{transcript}\n</transcript>",
        }],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("Модель отказалась обрабатывать запись")
    return "".join(b.text for b in resp.content if b.type == "text").strip()


def main():
    src = os.environ["SOURCE_CHAT_ID"]
    allowed = {c.strip() for c in os.environ.get("ALLOWED_CHAT_IDS", "").split(",") if c.strip()}
    if allowed and src not in allowed:
        print("Чат-источник не в списке разрешённых", file=sys.stderr)
        return 1
    reply_to = os.environ.get("SOURCE_MESSAGE_ID") or None
    out = os.environ["OUTPUT_CHAT_ID"]
    name = Path(os.environ.get("FILE_NAME") or "call").stem
    try:
        with tempfile.TemporaryDirectory() as tmp:
            audio = os.path.join(tmp, "audio")
            download(os.environ["FILE_ID"], audio)
            transcript, lang, duration = transcribe(audio)
        if not transcript:
            send_text(src, "В записи не распознана речь.", reply_to)
            return 0
        summary = summarize(transcript, lang, duration)
        send_text(out, f"📞 {name}\n\n{summary}")
        send_doc(out, f"{name}_transcript.txt", transcript)
        send_text(src, "Готово: итог отправлен в чат ERP.", reply_to)
    except Exception as e:  # noqa: BLE001 — сообщить пользователю и завершить с ошибкой
        msg = str(e)
        if "file is too big" in msg:
            msg = "файл больше 20 МБ (лимит Telegram Bot API). Сожмите в mp3 или разделите."
        send_text(src, f"Ошибка обработки: {type(e).__name__}: {msg[:300]}", reply_to)
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
