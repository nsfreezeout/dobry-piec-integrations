"""Render a Dobry Piec quote PDF from JSON: python make_quote.py quote.json out.pdf"""
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor, white
import json, os, re, sys
F='/usr/share/fonts/truetype/dejavu/'
pdfmetrics.registerFont(TTFont('R',F+'DejaVuSans.ttf')); pdfmetrics.registerFont(TTFont('B',F+'DejaVuSans-Bold.ttf'))
W,H=A4
NAVY=HexColor('#1b2a38'); GREEN=HexColor('#17c964'); INK=HexColor('#1f2933'); GRAY=HexColor('#6b7480')
LIGHT=HexColor('#f3f5f7'); LINE=HexColor('#dde2e7'); DGREEN=HexColor('#0f8f47')
def zl(v): return f"{v:,.2f}".replace(","," ").replace(".",",")+" zł"
def wrap(t,font,size,width):
    out=[];cur=""
    for w in t.split():
        test=(cur+" "+w).strip()
        if pdfmetrics.stringWidth(test,font,size)<=width: cur=test
        else: out.append(cur);cur=w
    if cur: out.append(cur)
    return out

Q=json.load(open(sys.argv[1], encoding='utf-8'))
path=sys.argv[2]
LOGO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','assets','logo.png')
BRUTTO=round(float(Q['brutto']),2); RATE=int(Q.get('vat') or 8); NETTO=round(BRUTTO/(1+RATE/100),2); VAT=round(BRUTTO-NETTO,2)
NR=str(Q['nr']); DATA=Q['data']
# installation time: optional field 'termin' (days) or "termin realizacji do N dni" in the scope text; default 7
_m=re.search(r'termin realizacji do (\d+) dni',json.dumps(Q.get('zakres') or [],ensure_ascii=False))
DNI=str(Q.get('termin') or (_m.group(1) if _m else 7))
c=canvas.Canvas(path,pagesize=A4); c.setTitle(f"Wycena nr {NR} – Dobry Piec"); c.setAuthor("Dobry Piec")
M=40
# header
c.drawImage(LOGO,M,H-86,width=32,height=46,mask='auto')
c.setFillColor(INK); c.setFont('B',20); c.drawString(M+42,H-63,"Dobry Piec")
c.setFillColor(GREEN); c.setFont('B',7); c.drawString(M+43,H-77,"MONTAŻ · WYMIANA · SERWIS")
c.setFillColor(GRAY); c.setFont('R',7.5)
for i,t in enumerate(["tel. +48 784 637 595","sales@dobry-piec.pl","dobry-piec.pl"]):
    c.drawRightString(W-M,H-52-i*11,t)
c.setStrokeColor(GREEN); c.setLineWidth(2); c.line(M,H-100,W-M,H-100)
# title band
c.setFillColor(NAVY); c.roundRect(M,H-176,W-2*M,58,6,stroke=0,fill=1)
c.setFillColor(white); c.setFont('B',26); c.drawString(M+18,H-156,"WYCENA")
c.setFont('R',8.5); c.drawString(M+18+pdfmetrics.stringWidth("WYCENA",'B',26)+14,H-150,"Piece gazowe: montaż, wymiana i serwis")
c.setFillColor(GREEN); c.setFont('B',8.5); c.drawString(M+18+pdfmetrics.stringWidth("WYCENA",'B',26)+14,H-162,"pod klucz")
c.setFillColor(HexColor('#9fb0c0')); c.setFont('R',7.5); c.drawRightString(W-M-18,H-140,"NUMER WYCENY")
c.setFillColor(white); c.setFont('B',18); c.drawRightString(W-M-18,H-161,NR)
# info cards
cw=(W-2*M-12)/2; top=H-188; ch=96
def segs(x,y,t,font,size,col):
    # every word "Dobry" in green, rest in col
    import re
    for part in re.split(r'(Dobry)',t):
        if not part: continue
        c.setFillColor(GREEN if part=="Dobry" else col); c.setFont(font,size); c.drawString(x,y,part)
        x+=pdfmetrics.stringWidth(part,font,size)
def card(x,title,rows):
    c.setFillColor(LIGHT); c.roundRect(x,top-ch,cw,ch,5,stroke=0,fill=1)
    c.setFillColor(GREEN); c.rect(x,top-ch,3,ch,stroke=0,fill=1)
    c.setFillColor(GRAY); c.setFont('B',7); c.drawString(x+14,top-17,title.upper())
    y=top-33
    for k,v in rows:
        c.setFillColor(GRAY); c.setFont('R',8); c.drawString(x+14,y,k)
        c.setFont('B',8.5); segs(x+92,y,v,'B',8.5,INK); y-=13.5
rows=[]
if Q.get('ulica'): rows.append(("Adres",Q['ulica']))
rows.append(("Miejscowość",Q['miejscowosc']))
if Q.get('obiekt'): rows.append(("Obiekt",Q['obiekt']))
if Q.get('obecny_kociol'): rows.append(("Obecny kocioł",Q['obecny_kociol']))
rows.append(("Pakiet",Q['pakiet']))
card(M,"Miejsce montażu",rows[:5])
card(M+cw+12,"Szczegóły oferty",[("Data",DATA),("Ważność","14 dni"),("Realizacja","do "+DNI+" dni od akceptacji"),("Ekspres 48 h","do uzgodnienia z doradcą"),("Płatność","faktura / gotówka / przelew")])
# item table
y=top-ch-24
c.setFillColor(INK); c.setFont('B',11.5); c.drawString(M,y,"Przedmiot oferty"); y-=12
c.setFillColor(NAVY); c.roundRect(M,y-20,W-2*M,20,3,stroke=0,fill=1)
c.setFillColor(white); c.setFont('B',7.5)
c.drawString(M+10,y-13,"POZ."); c.drawString(M+42,y-13,"OPIS"); c.drawCentredString(W-M-128,y-13,"ILOŚĆ"); c.drawRightString(W-M-10,y-13,"WARTOŚĆ NETTO")
y-=20
c.setFillColor(INK); c.setFont('R',9); c.drawString(M+14,y-16,"1")
c.setFont('B',9.5); c.drawString(M+42,y-16,Q['tytul'])
segs(M+42,y-29,Q['opis'],'R',8,GRAY)
c.setFillColor(INK); c.setFont('R',9); c.drawCentredString(W-M-128,y-16,"1 kpl")
c.setFont('B',9.5); c.drawRightString(W-M-10,y-16,zl(NETTO))
y-=38; c.setStrokeColor(LINE); c.setLineWidth(0.8); c.line(M,y,W-M,y)
# scope
y-=20
c.setFillColor(INK); c.setFont('B',11.5); c.drawString(M,y,"Zakres prac i dostawy"); y-=10
items=[tuple(x) for x in Q['zakres']][:7]
SERWIS=bool(Q.get('serwis24'))  # paid add-on: grey cross until the client takes it
items.append(("Pakiet Serwis 24H","dojazd serwisanta w ramach pakietu") if SERWIS else
             ("Serwis 24H – opcja dodatkowo płatna","dojazd serwisanta; warunki do uzgodnienia z doradcą"))
colw=(W-2*M-16)/2
for i,(t,d) in enumerate(items):
    x=M+(i%2)*(colw+16); yy=y-18-(i//2)*33
    off=i==len(items)-1 and not SERWIS
    c.setFillColor(GRAY if off else GREEN); c.circle(x+7,yy+3,6.5,stroke=0,fill=1)
    c.setStrokeColor(white); c.setLineWidth(1.4); p=c.beginPath()
    if off: p.moveTo(x+4.5,yy+0.5); p.lineTo(x+9.5,yy+5.5); p.moveTo(x+4.5,yy+5.5); p.lineTo(x+9.5,yy+0.5)
    else: p.moveTo(x+4,yy+3.2); p.lineTo(x+6.3,yy+0.8); p.lineTo(x+10.2,yy+5.8)
    c.drawPath(p,stroke=1,fill=0)
    c.setFillColor(INK); c.setFont('B',8.5); c.drawString(x+20,yy,t)
    c.setFillColor(GRAY); c.setFont('R',7.5)
    for j,l in enumerate(wrap(d,'R',7.5,colw-22)): c.drawString(x+20,yy-11-j*9.5,l)
y=y-18-4*33+8
# totals + conditions side by side
tw=200; tx=W-M-tw; ty=y-6
c.setFillColor(LIGHT); c.roundRect(tx,ty-108,tw,108,5,stroke=0,fill=1)
c.setFillColor(GRAY); c.setFont('R',8.5); c.drawString(tx+14,ty-22,"Razem netto"); c.drawString(tx+14,ty-40,f"VAT {RATE}%")
c.setFillColor(INK); c.setFont('B',9); c.drawRightString(tx+tw-14,ty-22,zl(NETTO)); c.drawRightString(tx+tw-14,ty-40,zl(VAT))
c.setFillColor(GREEN); c.roundRect(tx+8,ty-100,tw-16,46,4,stroke=0,fill=1)
c.setFillColor(white); c.setFont('B',7.5); c.drawString(tx+18,ty-68,"RAZEM BRUTTO")
c.setFont('B',18); c.drawRightString(tx+tw-18,ty-92,zl(BRUTTO))
# conditions
cx=M; c.setFillColor(INK); c.setFont('B',11.5); c.drawString(cx,ty-12,"Warunki")
conds=["Rozliczenie: faktura / gotówka / przelew; zaliczka 30%, reszta po odbiorze.",
 "Gwarancja: montaż 2 lata, urządzenia wg warunków "+Q.get("marka_gwarancji","producenta")+".",
 "Termin: do "+DNI+" dni; ekspres 48 h – do uzgodnienia z doradcą.",
 f"Cena zawiera opisany zakres oraz VAT {RATE}%"+(" (budynek mieszkalny)." if RATE==8 else ".")]
yy=ty-30; maxw=tx-cx-24
if Q.get('uwaga'):  # the note takes the place of the "Termin" bullet (already in the offer card)
    conds=[x for x in conds if not x.startswith("Termin:")]; conds.insert(0,"UWAGA: "+str(Q['uwaga']))
for t in conds:
    bold=t.startswith("UWAGA: ")
    ls=wrap(t,'B' if bold else 'R',8,maxw-10)
    c.setFillColor(GREEN); c.circle(cx+3,yy+2.7,1.8,stroke=0,fill=1)
    c.setFillColor(DGREEN if bold else INK); c.setFont('B' if bold else 'R',8)
    for j,l in enumerate(ls): c.drawString(cx+10,yy-j*10,l)
    yy-=10*len(ls)+5
# quick start: QR strip
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderPDF
def qr(data,x,y,size):
    w=QrCodeWidget(data); w.barLevel='M'; b=w.getBounds(); bw=b[2]-b[0]; bh=b[3]-b[1]
    d=Drawing(size,size,transform=[size/bw,0,0,size/bh,0,0]); d.add(w); renderPDF.draw(d,c,x,y)
ZAL=round(BRUTTO*0.3,2); RESZTA=round(BRUTTO-ZAL,2)
IBAN="PL16109016940000000167794160"
sms="SMSTO:+48784637595:Jestem gotowy do podpisania umowy. Wycena nr "+NR+", "+(Q["ulica"]+", " if Q.get("ulica") else "")+Q["miejscowosc"]+"."
zbp="|PL|"+IBAN[2:]+"|"+f"{int(round(ZAL*100)):06d}"+"|Double Yellow|Zaliczka Wycena "+NR+"|||"
sy=ty-112; sh=96
c.setFillColor(INK); c.setFont('B',11.5); c.drawString(M,sy,"Szybki start – zeskanuj telefonem"); sy-=8
bw=(W-2*M-12)/2
def qbox(x,title,lines,data,accent):
    c.setFillColor(LIGHT); c.roundRect(x,sy-sh,bw,sh,5,stroke=0,fill=1)
    c.setFillColor(accent); c.rect(x,sy-sh,3,sh,stroke=0,fill=1)
    c.setFillColor(white); c.roundRect(x+10,sy-sh+8,sh-16,sh-16,3,stroke=0,fill=1)
    qr(data,x+12,sy-sh+10,sh-20)
    tx2=x+sh+2
    c.setFillColor(GREEN); c.setFont('B',7); c.drawString(tx2,sy-18,title[0])
    c.setFillColor(INK); c.setFont('B',11); c.drawString(tx2,sy-33,title[1])
    yy2=sy-48
    for f,sz,col,t in lines:
        c.setFillColor(col); c.setFont(f,sz); c.drawString(tx2,yy2,t); yy2-=9.6
qbox(M,("KROK 1 · SMS","Gotowy do podpisania?"),
 [('R',7.5,GRAY,"Zeskanuj kod – otworzy się SMS"),('R',7.5,GRAY,"z gotową wiadomością do doradcy:"),
  ('B',7.5,INK,"„Jestem gotowy do podpisania"),('B',7.5,INK,"umowy. Wycena nr "+NR+"…”"),('R',7.5,GRAY,"Wystarczy nacisnąć „Wyślij”.")],sms,GREEN)
qbox(M+bw+12,("KROK 2 · ZALICZKA 30%",zl(ZAL)),
 [('R',7.5,GRAY,"Kod QR przelewu (aplikacja banku):"),('R',7.5,GRAY,"dane i kwota wypełnią się same."),
  ('R',7,INK,"Odbiorca: Double Yellow Sp. z o.o."),('R',7,INK,"PL16 1090 1694 0000 0001 6779 4160"),('R',7,INK,"Tytuł: Zaliczka Wycena "+NR)],zbp,GREEN)
c.setFillColor(GRAY); c.setFont('R',7.5)
c.drawString(M,sy-sh-14,f"Pozostałe 70% ({zl(RESZTA)}) płatne po odbiorze prac.")
def footer():
    c.setFillColor(NAVY); c.rect(0,0,W,46,stroke=0,fill=1)
    c.setFillColor(GREEN); c.rect(0,46,W,2,stroke=0,fill=1)
    c.setFillColor(white); c.setFont('B',8); c.drawCentredString(W/2,28,"Dobry Piec  ·  tel. +48 784 637 595  ·  sales@dobry-piec.pl  ·  dobry-piec.pl")
    c.setFillColor(HexColor('#9fb0c0')); c.setFont('R',6)
    c.drawCentredString(W/2,15,'Double Yellow Sp. z o.o., działająca pod marką handlową "Dobry Piec" | NIP 8943130542 | ul. Stanisławowska 47, 54-611 Wrocław')
footer(); c.showPage()
# page 2: technical data of the device (optional)
DT=[tuple(x) for x in (Q.get('dane_tech') or [])][:24]
if DT:
    c.setFillColor(INK); c.setFont('B',20); c.drawString(M,H-63,"Dane techniczne urządzenia")
    c.setFillColor(GREEN); c.setFont('B',7); c.drawString(M+1,H-77,("WYCENA NR "+NR+"  ·  "+(Q.get('pakiet') or '')).upper())
    c.setStrokeColor(GREEN); c.setLineWidth(2); c.line(M,H-90,W-M,H-90)
    c.setFillColor(NAVY); c.roundRect(M,H-142,W-2*M,40,6,stroke=0,fill=1)
    c.setFillColor(white); c.setFont('B',13)
    tt=Q.get('dane_tech_tytul') or Q['tytul']
    while pdfmetrics.stringWidth(tt,'B',13)>W-2*M-36: tt=tt[:-2]
    c.drawString(M+18,H-127,tt)
    y=H-162; rh=24; c1=M+12; c2=M+230
    for i,(k,v) in enumerate(DT):
        if i%2==0: c.setFillColor(LIGHT); c.rect(M,y-rh+7,W-2*M,rh,stroke=0,fill=1)
        c.setFillColor(GRAY); c.setFont('R',8.5); c.drawString(c1,y,k)
        c.setFillColor(INK); c.setFont('B',8.5)
        ls=wrap(v,'B',8.5,W-M-c2-12)[:2]
        for j,l in enumerate(ls): c.drawString(c2,y-j*10,l)
        y-=rh
    c.setFillColor(GRAY); c.setFont('R',7)
    for j,l in enumerate(wrap("Dane wg materiałów producenta; ostateczne parametry określa karta produktu dostarczona z urządzeniem. Wygląd i zakres wyposażenia mogą się różnić w zależności od wersji.",'R',7,W-2*M)):
        c.drawString(M,y-6-j*9,l)
    footer(); c.showPage()
# last page: ladder of stages (standard for every quote)
c.setFillColor(INK); c.setFont('B',20); c.drawString(M,H-63,"Etapy realizacji")
c.setFillColor(GREEN); c.setFont('B',7); c.drawString(M+1,H-77,("WYCENA NR "+NR+"  ·  "+(Q.get('pakiet') or '')).upper())
c.setStrokeColor(GREEN); c.setLineWidth(2); c.line(M,H-90,W-M,H-90)
STEPS=[("Podpisanie umowy","Akceptujesz wycenę, a doradca przygotowuje umowę. Wystarczy zeskanować kod QR (SMS) ze strony 1.","DZIEŃ 0"),
       ("Zaliczka 30%","Przelew "+zl(ZAL)+" na rachunek Double Yellow Sp. z o.o. – tytuł: Zaliczka Wycena "+NR+". Potwierdza termin montażu.","PO PODPISANIU"),
       ("Montaż","Montaż nowego urządzenia przez wykwalifikowanego montażystę, wraz z instalacją. Termin do "+DNI+" dni od akceptacji (ekspres 48 h do uzgodnienia).","DO "+DNI+" DNI"),
       ("Uruchomienie","Uruchomienie i regulacja urządzenia, instruktaż obsługi, odbiór prac. Pozostałe 70% ("+zl(RESZTA)+") płatne po odbiorze.","ODBIÓR")]
sw=W-2*M-3*70; sy2=H-130; sh2=104
for i,(t,d,tag) in enumerate(STEPS):
    x=M+i*70; yb=sy2-i*(sh2+14)-sh2
    c.setFillColor(LIGHT); c.roundRect(x,yb,sw,sh2,6,stroke=0,fill=1)
    c.setFillColor(GREEN if i<3 else DGREEN); c.rect(x,yb,4,sh2,stroke=0,fill=1)
    c.setFillColor(NAVY); c.circle(x+34,yb+sh2/2,18,stroke=0,fill=1)
    c.setFillColor(white); c.setFont('B',16); c.drawCentredString(x+34,yb+sh2/2-6,str(i+1))
    c.setFillColor(GREEN); c.setFont('B',7); c.drawString(x+64,yb+sh2-20,tag)
    c.setFillColor(INK); c.setFont('B',12.5); c.drawString(x+64,yb+sh2-38,t)
    c.setFillColor(GRAY); c.setFont('R',8.5)
    for j,l in enumerate(wrap(d,'R',8.5,sw-64-16)[:4]): c.drawString(x+64,yb+sh2-54-j*11.5,l)
    if i<3:  # connector arrow to the next step
        c.setStrokeColor(GREEN); c.setLineWidth(1.6); ax=x+34; c.line(ax,yb,ax,yb-14+0)
footer(); c.showPage()
c.save()
