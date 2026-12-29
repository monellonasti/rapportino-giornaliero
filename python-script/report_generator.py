"""Rapportino vendite in Excel, con lo stesso layout dell'app Shopify."""
import math
import re
import secrets
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Optional
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.protection import WorkbookProtection
from openpyxl.worksheet.page import PageMargins
from openpyxl.worksheet.pagebreak import Break

# Solo bianco e nero, con lo stesso foglio dell'app (app/export/excel.server.ts): vendite a
# sinistra, riepilogo a destra.
INK = '000000'
WHITE = 'FFFFFF'
FONT = 'Arial'
MONEY = '#,##0.00 "€";-#,##0.00 "€"'
PLAIN = '#,##0.00'
PERCENT = '0.0%'
HEADS = ['Vendita', 'Ora', 'Canale', 'Pagamento', 'Prodotto', 'Q.tà', 'Prezzo confronto', 'Prezzo vendita',
         'Sconto €', 'Sconto %', 'Totale']
FORMATS = ['0', PLAIN, PLAIN, PLAIN, PERCENT, PLAIN]  # dalla quantità in poi
WIDTHS = [7.5, 6, 7, 15, 58, 5, 9.5, 9, 9, 9, 9.5, 2, 27, 10, 10.5]
PRODUCT = 5
SALES = len(HEADS)
SIDE = SALES + 2
LAST = len(WIDTHS)
# Altezze in punti. Fino a ONE_PAGE la stampa si riduce a un foglio (testo di circa 6 punti), oltre
# va su più pagine alte al massimo PAGE.
ROW = 15
HEAD = 26
ONE_PAGE = 860
PAGE = 700
GIORNI = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica']
MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto',
        'settembre', 'ottobre', 'novembre', 'dicembre']


def money(value):
    if value is None or value == '':
        return Decimal('0.00')
    return Decimal(str(value)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)


def get_amount(money_set):
    try:
        return money(money_set['shopMoney']['amount'])
    except Exception:
        return Decimal('0.00')


def euro(value):
    return f'{money(value):,.2f} €'.replace(',', 'X').replace('.', ',').replace('X', '.')


def normalize_channel(source_name):
    if not source_name:
        return 'Online'
    src = source_name.lower()
    if 'pos' in src:
        return 'POS'
    if 'web' in src or 'online' in src or src == 'shopify_draft_order':
        return 'Online'
    return str(source_name)


def payment_label(gateway):
    """Etichetta leggibile del gateway, come nell'app."""
    g = str(gateway).strip().lower()
    if not g:
        return 'Non specificato'
    if re.search(r'delivery|\bcod\b|contrassegno', g):
        return 'Contrassegno'
    if 'cash' in g or 'contant' in g:
        return 'Contanti'
    if 'gift' in g:
        return 'Gift card'
    if 'paypal' in g:
        return 'PayPal'
    if re.search(r'bank|bonifico|transfer', g):
        return 'Bonifico'
    if re.search(r'shopify.?payments|stripe|card|carta|visa|mastercard|maestro|amex|\bpos\b', g):
        return 'Carta'
    if g == 'manual':
        return 'Manuale'
    return str(gateway).strip()


def report_title(report_date):
    day = datetime.strptime(report_date, '%Y-%m-%d')
    # "del venerdì", ma "della domenica" (femminile).
    article = 'della' if day.weekday() == 6 else 'del'
    return f'Rapportino {article} {GIORNI[day.weekday()]} {day.day} {MESI[day.month - 1]} {day.year}'


# Righe che in cassa portano il totale al prezzo del negozio: non sono articoli venduti.
# "Articolo personalizzato" è il nome che dà Shopify POS quando non se ne scrive uno.
ADJUSTMENT = re.compile(r'\s*(arrotond|differenza prezzo|articolo personalizzato\s*$)', re.IGNORECASE)


@dataclass
class Line:
    name: str
    qty: int
    compare: Decimal
    sold: Decimal
    total: Decimal
    discount: Decimal
    discount_pct: float
    # Riga che porta il totale al prezzo del negozio: conta negli importi, non negli articoli.
    adjustment: bool = False


@dataclass
class Sale:
    name: str
    time: str
    channel: str
    payment: str
    total: Decimal
    items: int
    compare_total: Decimal
    # Merce dopo tutti gli sconti; sconto e percentuale includono lo sconto sull'ordine.
    merchandise: Decimal
    discount: Decimal
    discount_pct: float
    order_discount: Decimal
    shipping: Decimal
    # Resto del totale ordine oltre merce e spedizione (tasse escluse, mance…).
    other: Decimal
    lines: list


@dataclass
class Report:
    date: str
    title: str
    shop_name: str
    timezone: str
    status: str  # 'bozza' | 'definitivo'
    generated_at: datetime
    closed_by: Optional[str]
    sales: list
    kpis: list
    summary: list
    payments: list
    payments_total: Decimal

    @property
    def final(self):
        return self.status == 'definitivo'

    def status_detail(self):
        when = f'{self.generated_at:%d/%m/%Y} alle {self.generated_at:%H:%M}'
        if not self.final:
            return when
        return f'chiuso il {when}' + (f' · operatore {self.closed_by}' if self.closed_by else '')


def build_sale(order, zone):
    lines = []
    for edge in order.get('lineItems', {}).get('edges', []):
        item = edge['node']
        qty = int(item.get('quantity') or 0)
        # Prezzo venduto al netto degli sconti di riga; il prezzo di listino è il "prezzo di confronto".
        # Un omaggio ha prezzo scontato 0,00: non va sostituito con il prezzo pieno.
        discounted = item.get('discountedUnitPriceSet')
        sold = get_amount(discounted if discounted else item.get('originalUnitPriceSet'))
        variant = item.get('variant') or {}
        compare = money(variant.get('compareAtPrice')) if variant.get('compareAtPrice') else Decimal('0')
        if compare <= 0:
            compare = sold
        total = sold * qty
        listed = compare * qty
        lines.append(Line(item.get('name', ''), qty, compare, sold, total, listed - total,
                          float((listed - total) / listed) if listed else 0.0))
    # Se la vendita ha solo queste righe, sono loro l'articolo venduto.
    if any(not ADJUSTMENT.match(l.name) for l in lines):
        for l in lines:
            l.adjustment = bool(ADJUSTMENT.match(l.name))
    lines_total = sum((l.total for l in lines), Decimal('0'))
    compare_total = sum((l.compare * l.qty for l in lines), Decimal('0'))
    # I prezzi di riga escludono gli sconti sull'ordine, il subtotale Shopify li comprende.
    merchandise = get_amount(order['subtotalPriceSet']) if order.get('subtotalPriceSet') else lines_total
    total = get_amount(order.get('totalPriceSet'))
    shipping = get_amount(order.get('totalShippingPriceSet'))
    labels = []
    for gateway in order.get('paymentGatewayNames') or []:
        label = payment_label(gateway)
        if label not in labels:
            labels.append(label)
    created = order.get('createdAt')
    time = datetime.fromisoformat(created.replace('Z', '+00:00')).astimezone(zone).strftime('%H:%M') if created else ''
    return Sale(
        name=order.get('name', ''),
        time=time,
        channel=normalize_channel(order.get('sourceName')),
        payment=' + '.join(labels) or 'Non specificato',
        total=total,
        items=sum(l.qty for l in lines if not l.adjustment),
        compare_total=compare_total,
        merchandise=merchandise,
        discount=compare_total - merchandise,
        discount_pct=float((compare_total - merchandise) / compare_total) if compare_total else 0.0,
        order_discount=lines_total - merchandise,
        shipping=shipping,
        other=total - merchandise - shipping,
        lines=lines,
    )


def build_report(orders, report_date, shop_name, timezone, status='bozza', closed_by=None, now=None):
    zone = ZoneInfo(timezone)
    valid = [o for o in orders if not o.get('test') and not o.get('cancelledAt')]
    sales = [build_sale(o, zone) for o in valid]
    total = sum((s.total for s in sales), Decimal('0'))
    tax = sum((get_amount(o.get('totalTaxSet')) for o in valid), Decimal('0'))
    discounts = sum((get_amount(o.get('totalDiscountsSet')) for o in valid), Decimal('0'))
    merchandise = sum((s.merchandise for s in sales), Decimal('0'))
    compare_total = sum((s.compare_total for s in sales), Decimal('0'))
    shipping = sum((s.shipping for s in sales), Decimal('0'))
    items = sum(s.items for s in sales)
    count = len(sales)
    compare_discount = compare_total - merchandise
    rate = float(compare_discount / compare_total) if compare_total else 0.0
    average = money(total / count) if count else Decimal('0.00')
    share = (lambda channel: sum(1 for s in sales if s.channel == channel) / count if count else 0.0)
    cash = sum((s.total for s in sales if s.payment == 'Contanti'), Decimal('0'))
    mixed = any('Contanti' in s.payment.split(' + ') and s.payment != 'Contanti' for s in sales)
    payments = {}
    for s in sales:
        payments[s.payment] = payments.get(s.payment, Decimal('0')) + s.total
    return Report(
        date=report_date,
        title=report_title(report_date),
        shop_name=shop_name,
        timezone=timezone,
        status=status,
        generated_at=now or datetime.now(zone),
        closed_by=closed_by,
        sales=sales,
        kpis=[
            ('Vendite IVA inclusa', total, 'money'),
            ('Vendite IVA esclusa', total - tax, 'money'),
            ('Sconto totale', compare_discount, 'money'),
            ('Numero vendite', count, 'number'),
            ('Scontrino medio', average, 'money'),
            # I pagamenti misti restano fuori: Shopify non dice qui quanta parte era in contanti.
            ('Incasso contanti (esclusi pagamenti misti)' if mixed else 'Incasso contanti', cash, 'money'),
        ],
        # Voci di vendita nell'ordine del rapportino originale.
        summary=[
            ('Totale vendite IVA inclusa', total, 'money', True),
            ('Totale vendite IVA esclusa', total - tax, 'money', True),
            ('Sconto confronto totale', compare_discount, 'money', True),
            ('Sconto confronto medio', rate, 'percent', False),
            ('Sconti applicati Shopify', discounts, 'money', False),
            ('Totale merce', merchandise, 'money', False),
            ('Totale spedizione', shipping, 'money', False),
            ('Numero vendite', count, 'number', False),
            ('Percentuale Online', share('Online'), 'percent', False),
            ('Percentuale POS', share('POS'), 'percent', False),
            ('Articoli venduti', items, 'number', False),
            ('Scontrino medio', average, 'money', False),
        ],
        payments=sorted(payments.items(), key=lambda item: item[1], reverse=True),
        payments_total=total,
    )


def sale_rows(sale):
    """Righe di una vendita: (etichetta, valori dalla quantità in poi, è il totale). `None` dove non c'è
    niente da scrivere. Il totale c'è se non basta l'unica riga e comprende lo sconto sull'ordine."""
    def off(value, rate):
        return [value, rate] if value else [None, None]

    rows = [(line.name, [None if line.adjustment else line.qty, line.compare, line.sold,
                         *off(line.discount, line.discount_pct), line.total], False) for line in sale.lines]
    for label, value in (('Spedizione', sale.shipping), ('Altre voci', sale.other)):
        if value:
            rows.append((label, [None] * 5 + [value], False))
    if len(rows) != 1 or sale.order_discount:
        rows.append(('Totale', [sale.items, None, None, *off(sale.discount, sale.discount_pct), sale.total], True))
    return rows


def recap_blocks(report):
    """Riepilogo: (titolo, colonne, righe), dove ogni riga è (etichetta, [(valore, tipo)], stile)."""
    total = report.payments_total
    looks = ['key'] + ['strong' if strong else '' for *_, strong in report.summary[1:]]
    return [
        ('Vendite', [], [(label, [(value, kind)], look)
                         for (label, value, kind, _), look in zip(report.summary, looks)]),
        ('Pagamenti', ['Incassi', '%'],
         [(label, [(amount, 'money'), (float(amount / total) if total else 0.0, 'percent')], '')
          for label, amount in report.payments] + [('Totale', [(total, 'money'), (None, 'percent')], 'strong')]),
    ]


# --- Scrittura Excel -------------------------------------------------------------

def _put(ws, row, col, value, last=None, size=10, bold=False, color=INK, num_format=None, **align):
    if last and last > col:
        ws.merge_cells(start_row=row, start_column=col, end_row=row, end_column=last)
    cell = ws.cell(row, col)
    cell.value = float(value) if isinstance(value, Decimal) else value
    cell.font = Font(name=FONT, size=size, bold=bold, color=color)
    cell.alignment = Alignment(**{'vertical': 'center', **align})
    if num_format:
        cell.number_format = num_format
    return cell


def _rule(ws, row, first, last, style):
    for col in range(first, last + 1):
        ws.cell(row, col).border = Border(bottom=Side(style=style, color=INK))


def _at_least(ws, row, height):
    """Vendite e riepilogo stanno sulle stesse righe: vale l'altezza maggiore."""
    ws.row_dimensions[row].height = max(ws.row_dimensions[row].height or 0, height)


def _height(ws, first, end):
    return sum(ws.row_dimensions[row].height or ROW for row in range(first, end))


def _lines(text, chars):
    """Righe occupate da un testo a capo: Excel non adatta l'altezza da solo."""
    return max(1, math.ceil(len(text) / chars))


def _put_text(ws, row, col, text, bold=False):
    """Un testo poco più largo della sua colonna si stringe, uno molto più lungo va a capo."""
    chars = WIDTHS[col - 1] * 1.1
    wraps = len(text) > chars * 1.3
    _put(ws, row, col, text, bold=bold, **({'wrap_text': True} if wraps else {'shrink_to_fit': True}))
    # In una colonna stretta le parole si spezzano e serve una riga in più.
    lines = _lines(text, chars) + (1 if chars < 10 else 0)
    _at_least(ws, row, ROW + 12 * (lines - 1 if wraps else 0))


def _put_number(ws, row, col, value, last=None, **look):
    """I numeri troppo larghi si stringono, invece di diventare «####»."""
    _put(ws, row, col, value, last, horizontal='right', shrink_to_fit=True, **look)


def _header(ws, report):
    _put(ws, 1, 1, report.title, size=18, bold=True)
    # Bozza solo contornata, definitivo pieno: si distinguono anche in bianco e nero.
    status = _put(ws, 1, LAST, report.status.upper(), size=9, bold=True, color=WHITE if report.final else INK,
                  horizontal='center')
    edge = Side(style='medium', color=INK)
    status.border = Border(left=edge, right=edge, top=edge, bottom=edge)
    if report.final:
        status.fill = PatternFill('solid', fgColor=INK)
    _put(ws, 2, 1, report.shop_name, size=11, bold=True)
    _put(ws, 2, SIDE, report.status_detail(), LAST, size=9, horizontal='right')
    _rule(ws, 2, 1, LAST, 'medium')
    for row, height in enumerate((26, 20, 6), 1):
        _at_least(ws, row, height)
    return 4


def _heads(ws, row, first, titles, right):
    """Titoli di una tabella; dalla colonna `right` in poi stanno sopra dei numeri."""
    for col, title in enumerate(titles, first):
        _put(ws, row, col, title.replace('Prezzo ', 'Prezzo\n'), size=9, bold=True, vertical='bottom',
             horizontal='right' if col >= right else 'left', wrap_text=title.startswith('Prezzo'))
    _rule(ws, row, first, first + len(titles) - 1, 'thin')


def _sales(ws, report, top, starts):
    """Scrive le vendite e ne restituisce le altezze. `starts`: quelle che cominciano una pagina, dove
    si ripetono i titoli delle colonne."""
    def heads(row):
        _heads(ws, row, 1, HEADS, PRODUCT + 1)
        _at_least(ws, row, HEAD)
        return row + 1

    r = heads(top)
    heights = []
    for i, sale in enumerate(report.sales):
        if i in starts:
            ws.row_breaks.append(Break(id=r - 1))
            r = heads(r)
        first = r
        _put_text(ws, r, 1, sale.name, bold=True)
        for col, text in enumerate((sale.time, sale.channel, sale.payment), 2):
            _put_text(ws, r, col, text)
        rows = sale_rows(sale)
        for label, values, total in rows:
            _put_text(ws, r, PRODUCT, label, bold=total)
            for n, value in enumerate(values):
                # In evidenza il totale della vendita, non quello di ogni articolo.
                bold = total or (len(rows) == 1 and n == len(values) - 1)
                _put_number(ws, r, PRODUCT + 1 + n, value, bold=bold, num_format=FORMATS[n])
            r += 1
        _rule(ws, r - 1, 1, SALES, 'hair')
        heights.append(_height(ws, first, r))
    if not heights:
        _put(ws, r, 1, 'Nessuna vendita')
    return heights


def _recap(ws, report, top):
    formats = {'money': MONEY, 'percent': PERCENT, 'number': '0'}
    r = top
    for i, (title, columns, rows) in enumerate(recap_blocks(report)):
        r += 1 if i else 0
        _heads(ws, r, SIDE, [title, *columns] if columns else [title, '', ''], SIDE + 1)
        ws.cell(r, SIDE).font = Font(name=FONT, size=11, bold=True, color=INK)
        _at_least(ws, r, ROW)
        r += 1
        for label, values, look in rows:
            key = look == 'key'
            _put(ws, r, SIDE, label, bold=bool(look), wrap_text=True)
            for col, (value, kind) in enumerate(values, SIDE + 1):
                # Un solo valore usa due colonne.
                _put_number(ws, r, col, value, LAST if len(values) == 1 else None, size=12 if key else 10,
                            bold=bool(look), num_format=formats[kind])
            _at_least(ws, r, ROW + 12 * (_lines(label, 28) - 1) + (1 if key else 0))
            r += 1


def _fill(ws, report, starts=()):
    """Riempie il foglio e ne restituisce le altezze: tutto, fino alle vendite e ogni vendita."""
    for i, width in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(i)].width = width
    top = _header(ws, report)
    _recap(ws, report, top)
    sales = _sales(ws, report, top, starts)
    return _height(ws, 1, ws.max_row + 1), _height(ws, 1, top + 1), sales


def _page_starts(before, sales):
    """Le vendite che cominciano una pagina nuova, perché nessuna si spezzi tra due."""
    starts = set()
    used = before
    for i, height in enumerate(sales):
        if i and used + height > PAGE:
            starts.add(i)
            used = HEAD
        used += height
    return starts


def generate_excel(report, output_path):
    wb = Workbook()
    ws = wb.active
    ws.title = 'Rapportino'
    ws.sheet_view.showGridLines = False
    # Una prova a parte dice quanto è alto il foglio e dove cominciano le pagine.
    height, before, sales = _fill(Workbook().active, report)
    single = height <= ONE_PAGE
    _fill(ws, report, () if single else _page_starts(before, sales))
    ws.print_area = f'A1:{get_column_letter(LAST)}{ws.max_row}'
    ws.page_setup.orientation = 'landscape'
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1 if single else 0
    ws.page_margins = PageMargins(left=0.35, right=0.35, top=0.4, bottom=0.5, header=0.2, footer=0.25)
    if not single:
        # Data, stato e numero di pagina servono solo se i fogli sono più di uno.
        # "&" è un codice di formato nel piè di pagina Excel: va raddoppiato.
        day = datetime.strptime(report.date, '%Y-%m-%d')
        footer = f'Rapportino del {day:%d/%m/%Y} · {report.shop_name} · {report.status.capitalize()}'
        ws.oddFooter.left.text = footer.replace('&', '&&')
        ws.oddFooter.left.size = 8
        ws.oddFooter.right.text = 'Pagina &P di &N'
        ws.oddFooter.right.size = 8

    if report.final:
        # Definitivo: foglio e struttura bloccati con password casuale non salvata.
        password = secrets.token_urlsafe(24)
        ws.protection.sheet = True
        ws.protection.password = password
        wb.security = WorkbookProtection(lockStructure=True)
        wb.security.set_workbook_password(password)

    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
