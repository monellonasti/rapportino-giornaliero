import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import {
  cashNote,
  DASH,
  expenseDetail,
  expenseLabel,
  expensesCount,
  layoutFor,
  orderRows,
  paymentDetail,
  reportMeta,
  salesCount,
  statusDetail,
  type Layout,
  type PaperRow,
} from "../paper";
import {
  displayMetric,
  euro,
  shortDate,
  statusLabel,
  type Expense,
  type Report,
  type ReportOrder,
} from "../report";
import { palette as P } from "./theme";

type Doc = PDFKit.PDFDocument;
interface TextStyle {
  size?: number;
  bold?: boolean;
  color?: string;
}
interface Area {
  x: number;
  width: number;
}

// Tutta la giornata in un foglio A4 orizzontale: vendite a sinistra, riepilogo a destra.
const MARGIN = { x: 28, top: 26, bottom: 34 };
const SIDE = 196;
const GUTTER = 14;
const PAD = 5;

// I font standard PDF usano la codifica WinAnsi: i caratteri non rappresentabili
// diventano "?" invece di corrompere l'impaginazione.
const clean = (s: string) =>
  s.replace(/[^\x20-\x7e\xa0-\xff€–—‘’“”•…\n]/g, "?");

// Strumenti di disegno. Con `dry` misurano senza scrivere nel PDF.
class Pen {
  constructor(
    readonly doc: Doc,
    readonly dry = false,
  ) {}
  private font({ size = 8.5, bold = false }: TextStyle) {
    return this.doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  }
  widthOf(value: string, style: TextStyle = {}) {
    return this.font(style).widthOfString(clean(value));
  }
  measure(value: string, width: number, style: TextStyle = {}) {
    return this.font(style).heightOfString(clean(value), { width });
  }
  // Testo su una riga; restituisce la larghezza occupata.
  text(value: string, x: number, y: number, style: TextStyle = {}) {
    const width = this.widthOf(value, style);
    if (!this.dry)
      this.font(style)
        .fillColor(style.color ?? P.ink)
        .text(clean(value), x, y, { lineBreak: false });
    return width;
  }
  // Come `text`, ma allineato al bordo destro: gli importi non vengono mai accorciati.
  right(value: string, x: number, y: number, style: TextStyle = {}) {
    return this.text(value, x - this.widthOf(value, style), y, style);
  }
  paragraph(
    value: string,
    x: number,
    y: number,
    width: number,
    style: TextStyle = {},
  ) {
    if (this.dry) return;
    // Altezza libera: le pagine nuove le decide `Page`, non PDFKit.
    this.font(style)
      .fillColor(style.color ?? P.ink)
      .text(clean(value), x, y, { width, height: Infinity });
  }
  rule(x: number, y: number, width: number, color = P.line, weight = 0.5) {
    if (this.dry) return;
    this.doc
      .moveTo(x, y)
      .lineTo(x + width, y)
      .lineWidth(weight)
      .strokeColor(color)
      .stroke();
  }
  box(x: number, y: number, w: number, h: number, fill: string, radius = 5) {
    if (!this.dry) this.doc.roundedRect(x, y, w, h, radius).fill(fill);
  }
  frame(x: number, y: number, w: number, h: number) {
    if (this.dry) return;
    this.doc
      .roundedRect(x, y, w, h, 5)
      .lineWidth(0.75)
      .strokeColor(P.lineStrong)
      .stroke();
  }
}

// Posizione nella pagina, in scala: `y` avanza a ogni blocco disegnato.
class Page extends Pen {
  y: number;
  overflow = false;
  // La prima pagina lascia la colonna destra al riepilogo, le successive usano tutto il foglio.
  main: Area;
  readonly full: Area;
  readonly side: Area;
  readonly top: number;
  readonly bottom: number;
  readonly pad: number;
  constructor(
    doc: Doc,
    readonly layout: Layout,
    dry = false,
  ) {
    super(doc, dry);
    const { width, height } = doc.page;
    const { scale } = layout;
    const x = MARGIN.x / scale;
    this.full = { x, width: (width - 2 * MARGIN.x) / scale };
    this.side = { x: this.end - SIDE, width: SIDE };
    this.main = { x, width: this.full.width - SIDE - GUTTER };
    this.top = MARGIN.top / scale;
    this.bottom = (height - MARGIN.bottom) / scale;
    this.pad = layout.pad;
    this.y = this.top;
    this.open();
  }
  get end() {
    return this.full.x + this.full.width;
  }
  private open() {
    if (!this.dry) this.doc.save().scale(this.layout.scale);
  }
  close() {
    if (!this.dry) this.doc.restore();
  }
  // Va a pagina nuova se il blocco non entra; `repeat` ridisegna le intestazioni.
  ensure(height: number, repeat?: () => void) {
    if (this.y + height <= this.bottom) return;
    if (this.dry) {
      this.overflow = true;
      return;
    }
    this.close();
    this.doc.addPage();
    this.open();
    this.y = this.top;
    this.main = this.full;
    repeat?.();
  }
}

function section(pg: Page, area: Area, title: string, aside = "") {
  pg.text(title, area.x, pg.y, { size: 10.5, bold: true });
  if (aside)
    pg.right(aside, area.x + area.width, pg.y + 2.5, {
      size: 7.5,
      color: P.muted,
    });
  pg.y += 14;
  pg.rule(area.x, pg.y, area.width, P.brand, 1);
  pg.y += 5;
}

function header(pg: Page, report: Report) {
  const { x } = pg.full;
  const top = pg.y;
  // Stato in alto a destra: bozza in ambra, definitivo nel colore dell'app.
  const final = report.status === "definitivo";
  const tag = final ? "DEFINITIVO" : "BOZZA";
  const detail = statusDetail(report);
  const small = { size: 7.5, color: P.muted };
  const tagWidth = pg.widthOf(tag, { size: 7, bold: true }) + 12;
  const tagX = pg.end - pg.widthOf(detail, small) - 7 - tagWidth;
  pg.box(tagX, top + 2, tagWidth, 13, final ? P.accent : P.warnSoft, 6.5);
  pg.text(tag, tagX + 6, top + 5.2, {
    size: 7,
    bold: true,
    color: final ? P.white : P.warn,
  });
  pg.right(detail, pg.end, top + 4.8, small);
  pg.text(report.title, x, top, { size: 17, bold: true });
  pg.text(report.shopName, x, top + 22, {
    size: 10.5,
    bold: true,
    color: P.ink2,
  });
  let right = pg.end;
  for (const [label, value] of reportMeta(report).reverse()) {
    right -= pg.right(value, right, top + 23.6, { size: 8 }) + 4;
    right -= pg.right(label, right, top + 24.2, small) + 14;
  }
  pg.y = top + 37;
  pg.rule(x, pg.y, pg.full.width, P.brand, 2);
  pg.y += 9;
}

function kpis(pg: Page, report: Report) {
  const gap = 7;
  const h = 43;
  const count = report.kpis.length;
  const w = (pg.full.width - gap * (count - 1)) / count;
  report.kpis.forEach((k, i) => {
    const x = pg.full.x + i * (w + gap);
    const value = displayMetric(k);
    let size = 15;
    while (size > 9 && pg.widthOf(value, { size, bold: true }) > w - 18)
      size -= 0.5;
    pg.box(x, pg.y, w, h, k.highlight ? P.accentSoft : P.soft);
    pg.text(k.label, x + 9, pg.y + 6.5, {
      size: 7,
      bold: true,
      color: P.muted,
    });
    pg.text(value, x + 9, pg.y + 16, {
      size,
      bold: true,
      color: k.highlight ? P.accent : P.ink,
    });
    pg.text(k.hint, x + 9, pg.y + 32.5, { size: 7, color: P.muted });
  });
  pg.y += h + 11;
}

// Colonne del dettaglio. Il prodotto prende lo spazio rimanente; se ne avanza si allarga
// anche la prima, così i dati della vendita stanno su una riga.
const COLUMNS = [
  { label: ["Vendita"], width: 93 },
  { label: ["Prodotto"], width: 0 },
  { label: ["Q.tà"], width: 27 },
  { label: ["Prezzo", "confronto"], width: 51 },
  { label: ["Prezzo", "vendita"], width: 49 },
  { label: ["Sconto €"], width: 49 },
  { label: ["Sconto %"], width: 43 },
  { label: ["Totale"], width: 54 },
];
const HEAD = 24;
function columns({ x, width }: Area): Area[] {
  const flex = width - COLUMNS.reduce((n, c) => n + c.width, 0);
  const extra = Math.min(57, Math.max(0, flex - 320));
  return COLUMNS.map((c, i) => {
    const column = { x, width: c.width || flex - extra };
    if (!i) column.width += extra;
    x += column.width;
    return column;
  });
}

function tableHead(pg: Page) {
  const style = { size: 7, bold: true, color: P.muted };
  columns(pg.main).forEach(({ x, width }, i) => {
    const { label } = COLUMNS[i];
    label.forEach((line, n) => {
      const y = pg.y + 8 * (n + 2 - label.length);
      if (i < 2) pg.text(line, x + (i ? PAD : 0), y, style);
      else pg.right(line, x + width - PAD, y, style);
    });
  });
  pg.y += 18.5;
  pg.rule(pg.main.x, pg.y, pg.main.width, P.lineStrong, 0.6);
  pg.y += HEAD - 18.5 - 2;
}

// Etichetta con una nota: la nota va a capo se non entra accanto.
function labelled(
  pg: Page,
  label: string,
  note: string,
  width: number,
  style: TextStyle,
  small: TextStyle,
) {
  const height = pg.measure(label, width, style);
  const left = pg.widthOf(label, style) + 6;
  const beside = left + pg.widthOf(note, small) <= width;
  return {
    height: note && !beside ? height + pg.measure(note, width, small) : height,
    draw(x: number, y: number) {
      pg.paragraph(label, x, y, width, style);
      if (note && beside) pg.text(note, x + left, y + 1.1, small);
      else if (note) pg.paragraph(note, x, y + height - 0.5, width, small);
    },
  };
}
const rowText = (pg: Page, row: PaperRow) =>
  labelled(
    pg,
    row.label,
    row.note ?? "",
    columns(pg.main)[1].width - 2 * PAD,
    { bold: row.total },
    { size: 7, color: P.muted },
  );

function orderRow(pg: Page, row: PaperRow, single: boolean) {
  const cols = columns(pg.main);
  const text = rowText(pg, row);
  const h = text.height + 2 * pg.pad;
  const y = pg.y + pg.pad + 0.9;
  if (row.total)
    pg.box(
      cols[1].x,
      pg.y,
      pg.main.x + pg.main.width - cols[1].x,
      h,
      P.soft,
      0,
    );
  text.draw(cols[1].x + PAD, y);
  row.values.forEach((value, i) => {
    const c = cols[i + 2];
    // In evidenza il totale della vendita, non quello di ogni articolo.
    const bold = row.total || (single && i === row.values.length - 1);
    if (value)
      pg.right(value, c.x + c.width - PAD, y, {
        bold,
        color: value === DASH ? P.muted : P.ink,
      });
  });
  pg.y += h;
}

// Riquadro a sinistra delle righe: numero, ora, canale e pagamento. Accanto al numero va
// quello che ci sta, il resto a capo.
const INFO = { size: 7.5, color: P.ink2 };
function orderInfo(pg: Page, o: ReportOrder, continued = false) {
  const width = columns(pg.main)[0].width - 6;
  const inner = width - 2 * PAD;
  const name = { bold: true };
  const time = continued ? "(continua)" : o.time;
  const rest = `${o.channel} · ${o.payment}`;
  const all = `${time} · ${rest}`;
  const left = pg.widthOf(o.name, name) + 6;
  const beside = [all, time].find((s) => left + pg.widthOf(s, INFO) <= inner);
  const under = beside === all ? "" : beside ? rest : all;
  const head = pg.measure(o.name, inner, name);
  return {
    height:
      head + (under ? pg.measure(under, inner, INFO) : 0) + 2 * pg.pad + 0.2,
    draw(top: number, height: number) {
      const x = pg.main.x + PAD;
      const y = top + pg.pad + 0.9;
      pg.box(pg.main.x, top, width, height, P.accentSoft, 4);
      pg.paragraph(o.name, x, y, inner, name);
      if (beside) pg.text(beside, x + left, y + 0.8, INFO);
      if (under) pg.paragraph(under, x, y + head, inner, INFO);
    },
  };
}

function order(pg: Page, o: ReportOrder) {
  const rows = orderRows(o);
  const heightOf = (row: PaperRow) => rowText(pg, row).height + 2 * pg.pad;
  const block = () =>
    Math.max(
      rows.reduce((n, row) => n + heightOf(row), 0),
      orderInfo(pg, o).height,
    );
  const head = () => tableHead(pg);
  // Una vendita resta intera; solo se è più lunga di una pagina prosegue su quella dopo.
  const whole = block() <= pg.bottom - pg.top - HEAD;
  pg.ensure(whole ? block() : orderInfo(pg, o).height, head);
  for (let start = 0; start < rows.length;) {
    let end = start;
    let height = 0;
    do height += heightOf(rows[end++]);
    while (
      end < rows.length &&
      (pg.dry || pg.y + height + heightOf(rows[end]) <= pg.bottom)
    );
    const top = pg.y;
    const info = orderInfo(pg, o, start > 0);
    height = Math.max(height, info.height);
    info.draw(top, height);
    const { x } = columns(pg.main)[1];
    const width = pg.main.x + pg.main.width - x;
    rows.slice(start, end).forEach((row, i) => {
      if (i) pg.rule(x, pg.y, width);
      orderRow(pg, row, rows.length === 1);
    });
    pg.y = top + height;
    pg.rule(x, pg.y, width);
    pg.y += 3;
    start = end;
    if (start < rows.length) pg.ensure(Infinity, head);
  }
}

function orders(pg: Page, report: Report) {
  section(pg, pg.main, "Dettaglio vendite", salesCount(report));
  if (!report.orders.length) {
    pg.text("Nessuna vendita nella data scelta.", pg.main.x, pg.y + 2, {
      color: P.muted,
    });
    pg.y += 20;
    return;
  }
  pg.y -= 3;
  tableHead(pg);
  for (const o of report.orders) order(pg, o);
}

function panel(pg: Page, title: string, body: (inner: Area) => void) {
  const { x, width } = pg.side;
  const top = pg.y;
  pg.text(title, x + 9, top + 6.5, { size: 9, bold: true });
  pg.y = top + 19;
  body({ x: x + 9, width: width - 18 });
  pg.y += 4;
  pg.frame(x, top, width, pg.y - top);
  pg.y += 7;
}

// Riga etichetta/valori del riepilogo, con i valori allineati a destra.
function pair(
  pg: Page,
  { x, width }: Area,
  label: string,
  values: string[],
  { bold = false, detail = "", rule = true } = {},
) {
  const pad = Math.min(pg.pad, 2);
  const y = pg.y + pad + 0.9;
  const style = { size: 8, bold };
  let room = width;
  values.forEach((value, i) => {
    const right = width - (values.length - 1 - i) * 50;
    const color = value === DASH ? P.muted : P.ink;
    room = Math.min(
      room,
      right - 6 - pg.right(value, x + right, y, { ...style, color }),
    );
  });
  const text = labelled(
    pg,
    label,
    detail,
    room,
    { ...style, color: bold ? P.ink : P.ink2 },
    { size: 6.5, color: P.muted },
  );
  text.draw(x, y);
  pg.y += text.height + 0.2 + 2 * pad;
  if (rule) pg.rule(x, pg.y, width);
}

// Uscita di cassa: causale e importo, poi ora, note e operatore. Quelle annullate
// restano in elenco, barrate e in grigio, con chi le ha annullate e quando.
function expense(pg: Page, { x, width }: Area, e: Expense, report: Report) {
  const off = !!e.cancelledAt;
  const style = { size: 7.5, color: off ? P.muted : P.ink };
  const small = { size: 6.5, color: P.muted };
  const amount = euro(e.amountCents);
  const amountWidth = pg.widthOf(amount, style);
  const label = expenseLabel(e);
  const detail = expenseDetail(e, report.timezone);
  const labelWidth = width - amountWidth - 8;
  const h = pg.measure(label, labelWidth, style);
  const height = h + pg.measure(detail, width, small) + 3;
  pg.ensure(height);
  pg.paragraph(label, x, pg.y, labelWidth, style);
  pg.right(amount, x + width, pg.y, style);
  if (off) pg.rule(x + width - amountWidth, pg.y + 4, amountWidth, P.muted);
  pg.paragraph(detail, x, pg.y + h, width, small);
  pg.y += height;
}

function recap(pg: Page, report: Report) {
  section(pg, pg.side, "Riepilogo giornaliero");
  // Voci di vendita nell'ordine del rapportino originale.
  const sales = report.summary.filter((m) => m.group === "vendite");
  panel(pg, "Vendite", (inner) =>
    sales.forEach((m, i) =>
      pair(pg, inner, m.label, [displayMetric(m)], {
        bold: m.strong,
        rule: i < sales.length - 1,
      }),
    ),
  );
  panel(pg, "Pagamenti del giorno", (inner) => {
    const head = { size: 6.5, bold: true, color: P.muted };
    const right = inner.x + inner.width;
    pg.text("Metodo", inner.x, pg.y, head);
    pg.right("Incassi", right - 50, pg.y, head);
    pg.right("Rimborsi", right, pg.y, head);
    pg.y += 9.5;
    pg.rule(inner.x, pg.y, inner.width, P.lineStrong, 0.6);
    if (!report.payments.length)
      pair(pg, inner, "Nessun movimento nel giorno", []);
    for (const p of report.payments)
      pair(
        pg,
        inner,
        p.label,
        [euro(p.receipts), p.refunds ? euro(p.refunds) : DASH],
        { detail: paymentDetail(report, p) },
      );
    pair(
      pg,
      inner,
      "Totale",
      [
        euro(report.receiptsTotal),
        report.refundsTotal ? euro(report.refundsTotal) : DASH,
      ],
      { bold: true, rule: false },
    );
  });
  panel(pg, "Cassa contanti", (inner) => {
    pair(pg, inner, "Contanti incassati", [euro(report.cashReceipts)]);
    pair(pg, inner, "Rimborsi contanti", [euro(-report.cashRefunds)]);
    pair(pg, inner, "Uscite di cassa", [euro(-report.expensesTotal)], {
      rule: false,
    });
    if (!pg.layout.below) {
      const list = { x: inner.x + 7, width: inner.width - 7 };
      for (const e of report.expenses) expense(pg, list, e, report);
    }
    pg.y += 2;
    pg.box(inner.x - 4, pg.y, inner.width + 8, 21, P.accentSoft, 4);
    const accent = { bold: true, color: P.accent };
    pg.text("Contanti attesi", inner.x + 2, pg.y + 6.2, accent);
    pg.right(euro(report.cashExpected), inner.x + inner.width - 2, pg.y + 4.2, {
      ...accent,
      size: 12,
    });
    pg.y += 25;
    const small = { size: 6.5, color: P.muted };
    const note = cashNote(report);
    pg.paragraph(note, inner.x, pg.y, inner.width, small);
    pg.y += pg.measure(note, inner.width, small);
  });
}

function expenses(pg: Page, report: Report) {
  if (!report.expenses.length) return;
  pg.ensure(60);
  pg.y += 8;
  section(pg, pg.main, "Uscite di cassa", expensesCount(report));
  const { x, width } = pg.main;
  for (const e of report.expenses)
    expense(pg, { x, width: width - PAD }, e, report);
}

function notes(pg: Page, report: Report) {
  const { x, width } = pg.full;
  const style = { size: 6.5, color: P.muted };
  const text = report.warnings.join("  •  ");
  const inner = width - COLUMNS[0].width;
  const height = pg.measure(text, inner, style);
  pg.ensure(height + 6);
  pg.rule(x, pg.y, width);
  pg.y += 6;
  pg.text("Note di lettura", x, pg.y, { ...style, bold: true });
  pg.paragraph(text, x + COLUMNS[0].width, pg.y, inner, style);
  pg.y += height;
}

// Disegna (o misura) tutto il rapportino.
function compose(pg: Page, report: Report) {
  header(pg, report);
  kpis(pg, report);
  const top = pg.y;
  const first = pg.main;
  recap(pg, report);
  const side = pg.y;
  pg.y = top;
  orders(pg, report);
  if (pg.layout.below) expenses(pg, report);
  if (pg.main === first) pg.y = Math.max(pg.y, side);
  pg.y += 1;
  notes(pg, report);
  pg.close();
}

function footers(doc: Doc, report: Report) {
  const pen = new Pen(doc);
  const range = doc.bufferedPageRange();
  const final = report.status === "definitivo";
  const label = `Rapportino del ${shortDate(report.date)}  ·  ${report.shopName}  ·  ${
    final ? statusLabel(report) : "Bozza, non valida come chiusura"
  }`;
  const style = { size: 7, color: P.muted };
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    if (!final) watermark(doc);
    const { width, height } = doc.page;
    const y = height - MARGIN.bottom + 12;
    pen.rule(MARGIN.x, y - 5, width - 2 * MARGIN.x);
    pen.text(label, MARGIN.x, y, style);
    pen.right(`Pagina ${i + 1} di ${range.count}`, width - MARGIN.x, y, style);
  }
}

// Scritta "BOZZA" in trasparenza al centro della pagina.
function watermark(doc: Doc) {
  const { width, height } = doc.page;
  doc.save();
  doc.rotate(-24, { origin: [width / 2, height / 2] });
  doc.font("Helvetica-Bold").fontSize(130).fillColor(P.ink).fillOpacity(0.06);
  doc.text(
    "BOZZA",
    width / 2 - doc.widthOfString("BOZZA") / 2,
    height / 2 - 55,
    {
      lineBreak: false,
    },
  );
  doc.restore();
}

export async function pdf(report: Report): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 0,
    bufferPages: true,
    info: {
      Title: report.title,
      Author: report.shopName,
      Creator: "Rapportino Giornaliero",
    },
    // Definitivo: stampabile ma non modificabile (password proprietario casuale e non salvata).
    ...(report.status === "definitivo" && {
      pdfVersion: "1.7",
      ownerPassword: randomUUID(),
      permissions: {
        printing: "highResolution",
        modifying: false,
        copying: true,
        annotating: false,
        fillingForms: false,
        contentAccessibility: true,
        documentAssembly: false,
      },
    }),
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const layout = layoutFor(report, (l) => {
    const trial = new Page(doc, l, true);
    compose(trial, report);
    return !trial.overflow;
  });
  compose(new Page(doc, layout), report);
  footers(doc, report);
  doc.end();
  return done;
}
