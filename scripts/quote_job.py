"""GitHub Action job for quotes made by the voice assistant (worker /mcp).

mode=build: render PDF -> Telegram „Wyceny” chat (draft, client gets nothing).
mode=send:  render PDF -> e-mail to client from sales@ (BCC sales@) -> Telegram ✅/❌ -> report to worker.
The repository is public: never print client data (e-mail, address) to the log.
Env: QUOTE_NR, QUOTE_MODE, CARDS_URL, CARDS_PUSH_SECRET, SMTP_*, TELEGRAM_BOT_TOKEN, OUTPUT_CHAT_ID.
"""
import os, smtplib, ssl, subprocess, sys, tempfile, unicodedata, re, json
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
import requests

env = os.environ.get
nr, mode = env("QUOTE_NR", "").strip(), env("QUOTE_MODE", "build")
if not re.fullmatch(r"\d{1,6}", nr) or mode not in ("build", "send"):
    sys.exit("bad nr/mode")
base = env("CARDS_URL", "").rstrip("/")
H = {"x-cards-secret": env("CARDS_PUSH_SECRET", "")}

r = requests.get(f"{base}/quotes/{nr}", headers=H, timeout=30)
r.raise_for_status()
q = r.json()

def ascii_name(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")

place = "_".join(filter(None, [ascii_name(q.get("ulica", "").replace("ul.", "")), ascii_name(q["miejscowosc"])]))
fname = f"Dobry Piec_Wycena_{nr}_{place}.pdf"
tmp = tempfile.mkdtemp()
qpath, pdf = os.path.join(tmp, "q.json"), os.path.join(tmp, fname)
json.dump(q, open(qpath, "w", encoding="utf-8"), ensure_ascii=False)
subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), "make_quote.py"), qpath, pdf], check=True)

def zl(v):
    return f"{v:,.2f}".replace(",", " ").replace(".", ",") + " zł"

def telegram(caption):
    with open(pdf, "rb") as f:
        t = requests.post(f"https://api.telegram.org/bot{env('TELEGRAM_BOT_TOKEN')}/sendDocument",
                          data={"chat_id": env("OUTPUT_CHAT_ID"), "caption": caption[:1000]},
                          files={"document": (fname, f, "application/pdf")}, timeout=60)
    print("telegram", t.status_code)
    return t.ok

BODY = """Dzień dobry,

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

def send_mail(to):
    user = env("SMTP_USER")
    m = EmailMessage()
    m["From"] = formataddr(("Dobry Piec", user))
    m["To"] = to
    m["Bcc"] = user
    m["Subject"] = f"Wycena nr {nr} – Dobry Piec"
    m["Message-ID"] = make_msgid(domain=user.split("@")[-1])
    m.set_content(BODY.replace("{nr}", nr))
    with open(pdf, "rb") as f:
        m.add_attachment(f.read(), maintype="application", subtype="pdf", filename=fname)
    port = int(env("SMTP_PORT") or 465)
    ctx = ssl.create_default_context()
    s = smtplib.SMTP_SSL(env("SMTP_HOST"), port, context=ctx, timeout=30) if port == 465 else smtplib.SMTP(env("SMTP_HOST"), port, timeout=30)
    with s:
        if port != 465:
            s.starttls(context=ctx)
        s.login(user, env("SMTP_PASSWORD"))
        s.send_message(m)

where = ", ".join(filter(None, [q.get("ulica"), q["miejscowosc"]]))
if mode == "build":
    cap = f"📄 Wycena {nr} — {where} — {q['pakiet']} — {zl(q['brutto'])} brutto\nSzkic do sprawdzenia. Klient nic nie dostał."
    if q.get("kalkulacja"):
        cap += f"\n\nKalkulacja (wewn.):\n{q['kalkulacja']}"
    sys.exit(0 if telegram(cap) else 1)

to = q.get("email", "")
err = None
try:
    send_mail(to)
except Exception as e:
    err = f"{type(e).__name__}: {e}"
cap = f"❌ Wycena {nr} NIE wysłana do {to}\n{(err or '')[:400]}" if err else f"✅ Wycena {nr} wysłana do {to} ({zl(q['brutto'])})"
ok = telegram(cap)
requests.post(f"{base}/quotes/{nr}/sent", headers=H, json={"ok": not err, "error": err}, timeout=30)
print("send", "error" if err else "ok")
sys.exit(1 if err or not ok else 0)
