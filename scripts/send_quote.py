"""Send a quote PDF to the client by e-mail (SMTP) and post a copy to the Telegram work chat.

Env: QUOTE_FILE, QUOTE_TO (may be empty = Telegram only), QUOTE_NR, QUOTE_SUBJECT, QUOTE_BODY,
SMTP_HOST, SMTP_PORT (465 SSL / 587 STARTTLS), SMTP_USER, SMTP_PASSWORD, SMTP_FROM_NAME,
TELEGRAM_BOT_TOKEN, OUTPUT_CHAT_ID.
"""
import os, smtplib, ssl, sys
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
import requests

env = os.environ.get
path = env("QUOTE_FILE", "")
to = env("QUOTE_TO", "").strip()
nr = env("QUOTE_NR", "").strip()
name = os.path.basename(path)

DEFAULT_BODY = """Dzień dobry,

w załączeniu przesyłamy wycenę nr {nr}. Wszystkie szczegóły – zakres prac, cena i warunki – znajdą Państwo w pliku PDF.

Jak przebiega realizacja:
1. Akceptacja – wystarczy zeskanować kod QR „Krok 1” w wycenie (otworzy się gotowy SMS) albo odpowiedzieć na tę wiadomość.
2. Umowa i zaliczka 30% – kod QR „Krok 2” wypełni przelew automatycznie.
3. Termin montażu – ustalamy dzień, który Państwu odpowiada.
4. Montaż i uruchomienie – demontaż starego kotła, montaż, regulacja i instruktaż.
5. Odbiór – po odbiorze prac płatność pozostałych 70%.

W razie pytań jesteśmy do dyspozycji: tel. +48 886 316 022.

Pozdrawiamy,
Zespół Dobry Piec
dobry-piec.pl
"""

def send_mail():
    msg = EmailMessage()
    user = env("SMTP_USER")
    msg["From"] = formataddr((env("SMTP_FROM_NAME") or "Dobry Piec", user))
    msg["To"] = to
    msg["Bcc"] = user  # copy stays in the sales mailbox
    msg["Subject"] = env("QUOTE_SUBJECT") or f"Wycena nr {nr} – Dobry Piec"
    msg["Message-ID"] = make_msgid(domain=user.split("@")[-1])
    msg.set_content((env("QUOTE_BODY") or DEFAULT_BODY).replace("{nr}", nr))
    with open(path, "rb") as f:
        msg.add_attachment(f.read(), maintype="application", subtype="pdf", filename=name)
    host, port = env("SMTP_HOST"), int(env("SMTP_PORT") or 465)
    ctx = ssl.create_default_context()
    if port == 465:
        s = smtplib.SMTP_SSL(host, port, context=ctx, timeout=30)
    else:
        s = smtplib.SMTP(host, port, timeout=30); s.starttls(context=ctx)
    with s:
        s.login(user, env("SMTP_PASSWORD"))
        s.send_message(msg)

def telegram(caption):
    tok, chat = env("TELEGRAM_BOT_TOKEN"), env("OUTPUT_CHAT_ID")
    with open(path, "rb") as f:
        r = requests.post(f"https://api.telegram.org/bot{tok}/sendDocument",
                          data={"chat_id": chat, "caption": caption},
                          files={"document": (name, f, "application/pdf")}, timeout=60)
    if not r.ok:
        print("telegram:", r.status_code, r.text[:300], file=sys.stderr)
    return r.ok

if not os.path.isfile(path):
    sys.exit(f"no file: {path}")
err = None
if to:
    try:
        send_mail()
    except Exception as e:  # report to chat, then fail the job
        err = f"{type(e).__name__}: {e}"
if not to:
    cap = f"📄 Wycena {nr} – tylko do czatu (bez e-maila)"
elif err:
    cap = f"❌ Wycena {nr} NIE wysłana do {to}\n{err[:500]}"
else:
    cap = f"✅ Wycena {nr} wysłana do {to}"
tg_ok = telegram(cap)
print("done:", "error" if err else "ok")
sys.exit(1 if err or not tg_ok else 0)
