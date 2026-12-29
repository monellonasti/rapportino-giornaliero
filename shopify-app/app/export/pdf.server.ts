import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import {
  expenseRows,
  HEADS,
  layoutFor,
  orderRows,
  recapBlocks,
  recapTexts,
  rowTexts,
  type Layout,
  type OrderRow,
  type RecapRow,
} from "../paper";
import {
  shortDate,
  statusDetail,
  statusName,
  type Report,
  type ReportOrder,
} from "../report";
// Solo bianco e nero: si stampa così.
const INK = "black";
const WHITE = "white";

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
// Nero su bianco e senza fondini: resta nitido anche con una stampante in bianco e nero.
const MARGIN = { x: 28, top: 26, bottom: 34 };
const SIDE = 192;
const GUTTER = 22;

// I font standard PDF usano la codifica WinAnsi: i caratteri non rappresentabili
// diventano "?" invece di corrompere l'impaginazione.
const clean = (s: string) =>
  s.replace(/[^\x20-\x7e\xa0-\xff€–—‘’“”•…\n]/g, "?");

// Strumenti di disegno. Con `dry` misurano senza scrivere nel PDF. Cercando la dimensione
// giusta gli stessi testi si misurano decine di volte: `sizes` ricorda le misure già prese.
class Pen {
  constructor(
    readonly doc: Doc,
    readonly dry = false,
    private readonly sizes = new Map<string, number>(),
  ) {}
  private font({ size = 9, bold = false }: TextStyle) {
    return this.doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  }
  // Larghezza del testo su una riga o, con `width`, altezza a capo in quello spazio.
  private sizeOf(value: string, style: TextStyle, width?: number) {
    const key = [value, style.size, style.bold, width].join("\n");
    let size = this.sizes.get(key);
    if (size === undefined) {
      const font = this.font(style);
      size =
        width === undefined
          ? font.widthOfString(clean(value))
          : font.heightOfString(clean(value), { width });
      this.sizes.set(key, size);
    }
    return size;
  }
  widthOf(value: string, style: TextStyle = {}) {
    return this.sizeOf(value, style);
  }
  measure(value: string, width: number, style: TextStyle = {}) {
    // Se non va a capo, l'altezza non dipende dallo spazio che ha.
    const single = this.widthOf(value, style) + 2 <= width;
    return this.sizeOf(value, style, single ? Infinity : width);
  }
  // Testo su una riga; restituisce la larghezza occupata.
  text(value: string, x: number, y: number, style: TextStyle = {}) {
    const width = this.widthOf(value, style);
    if (!this.dry)
      this.font(style)
        .fillColor(style.color ?? INK)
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
      .fillColor(INK)
      .text(clean(value), x, y, { width, height: Infinity });
  }
  // Sempre nera: una linea grigia, in bianco e nero, uscirebbe a puntini.
  rule(x: number, y: number, width: number, weight = 0.25) {
    if (this.dry) return;
    this.doc
      .moveTo(x, y)
      .lineTo(x + width, y)
      .lineWidth(weight)
      .strokeColor(INK)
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
    sizes?: Map<string, number>,
  ) {
    super(doc, dry, sizes);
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

function header(pg: Page, report: Report) {
  const { x, width } = pg.full;
  const top = pg.y;
  pg.text(report.title, x, top, { size: 17, bold: true });
  // Stato in alto a destra: pieno se definitivo, solo contornato se bozza.
  const final = report.status === "definitivo";
  const tag = statusName(report).toUpperCase();
  const style = { bold: true, color: final ? WHITE : INK };
  const tagWidth = pg.widthOf(tag, style) + 14;
  if (!pg.dry)
    pg.doc
      .roundedRect(pg.end - tagWidth, top, tagWidth, 16, 3)
      .lineWidth(0.9)
      .fillAndStroke(final ? INK : WHITE, INK);
  pg.text(tag, pg.end - tagWidth + 7, top + 4.6, style);
  pg.text(report.shopName, x, top + 22, { size: 10.5, bold: true });
  pg.right(statusDetail(report), pg.end, top + 23.6, { size: 8 });
  pg.y = top + 38;
  pg.rule(x, pg.y, width, 1.5);
  pg.y += 9;
  if (!report.alert) return;
  pg.paragraph(report.alert, x, pg.y, width, { bold: true });
  pg.y += pg.measure(report.alert, width, { bold: true }) + 5;
}

// Titoli in testa alle colonne, con la stessa linea nera a sinistra e a destra.
const HEAD = 21;
const HEADING = { size: 7.5, bold: true };
function headRule(pg: Page, { x, width }: Area) {
  pg.y += HEAD - 2;
  pg.rule(x, pg.y, width, 0.9);
  pg.y += 2;
}
function title(pg: Page, area: Area, text: string, ...heads: string[]) {
  pg.text(text, area.x, pg.y + 6, { size: 10, bold: true });
  heads.forEach((head, i) =>
    pg.right(
      head,
      area.x + area.width - (heads.length - 1 - i) * 54,
      pg.y + 8.5,
      HEADING,
    ),
  );
  headRule(pg, area);
}

// Colonne del dettaglio. Il prodotto prende lo spazio rimanente; se ne avanza si allarga
// anche la prima, così i dati della vendita stanno su una riga.
const COLUMNS = [90, 0, 27, 48, 46, 46, 46, 46];
function columns({ x, width }: Area): Area[] {
  const flex = width - COLUMNS.reduce((n, w) => n + w, 0);
  const extra = Math.min(60, Math.max(0, flex - 320));
  return COLUMNS.map((fixed, i) => {
    const column = { x, width: fixed || flex - extra };
    if (!i) column.width += extra;
    x += column.width;
    return column;
  });
}

function tableHead(pg: Page) {
  columns(pg.main).forEach(({ x, width }, i) => {
    // I titoli lunghi («Prezzo confronto») vanno su due righe.
    const lines = HEADS[i].split(/(?<=^Prezzo) /);
    lines.forEach((line, n) => {
      const y = pg.y + 8.5 * (n + 2 - lines.length);
      if (i < 2) pg.text(line, x, y, HEADING);
      else pg.right(line, x + width, y, HEADING);
    });
  });
  headRule(pg, pg.main);
}

function orderRow(pg: Page, row: OrderRow, only: boolean) {
  const [, product, ...cells] = columns(pg.main);
  const style = { bold: row.total };
  const y = pg.y + pg.pad / 2;
  pg.paragraph(row.label, product.x, y, product.width, style);
  rowTexts(row).forEach((value, i) => {
    // In evidenza il totale della vendita, non quello di ogni articolo.
    const bold = row.total || (only && i === row.values.length - 1);
    if (value) pg.right(value, cells[i].x + cells[i].width, y, { bold });
  });
  pg.y += pg.measure(row.label, product.width, style) + pg.pad;
}

// A sinistra delle righe: numero, ora, canale e pagamento. Accanto al numero va quello che
// ci sta, il resto a capo.
const INFO = { size: 8 };
function orderInfo(pg: Page, o: ReportOrder, continued = false) {
  const { x, width: column } = columns(pg.main)[0];
  const width = column - 7;
  const name = { bold: true };
  const time = continued ? "(continua)" : o.time;
  const rest = `${o.channel} · ${o.payment}`;
  const all = `${time} ${rest}`;
  const left = pg.widthOf(o.name, name) + 5;
  const beside = [all, time].find((s) => left + pg.widthOf(s, INFO) <= width);
  const under = beside === all ? "" : beside ? rest : all;
  const head = pg.measure(o.name, width, name);
  return {
    height: head + (under ? pg.measure(under, width, INFO) : 0) + pg.pad,
    draw() {
      const y = pg.y + pg.pad / 2;
      pg.paragraph(o.name, x, y, width, name);
      if (beside) pg.text(beside, x + left, y + 0.8, INFO);
      if (under) pg.paragraph(under, x, y + head, width, INFO);
    },
  };
}

function order(pg: Page, o: ReportOrder) {
  const rows = orderRows(o);
  // Le righe di una vendita sono vicine; tra una vendita e l'altra c'è più spazio e una linea.
  const gap = pg.pad / 2 + 0.5;
  const heightOf = (row: OrderRow) =>
    pg.measure(row.label, columns(pg.main)[1].width, { bold: row.total }) +
    pg.pad;
  const block = () =>
    2 * gap +
    Math.max(
      rows.reduce((n, row) => n + heightOf(row), 0),
      orderInfo(pg, o).height,
    );
  const head = () => tableHead(pg);
  // Una vendita resta intera; solo se è più lunga di una pagina prosegue su quella dopo.
  const whole = block() <= pg.bottom - pg.top - HEAD;
  pg.ensure(whole ? block() : 2 * gap + orderInfo(pg, o).height, head);
  for (let start = 0; start < rows.length;) {
    pg.y += gap;
    let end = start;
    let height = 0;
    do height += heightOf(rows[end++]);
    while (
      end < rows.length &&
      (pg.dry || pg.y + height + heightOf(rows[end]) + gap <= pg.bottom)
    );
    const top = pg.y;
    const info = orderInfo(pg, o, start > 0);
    info.draw();
    for (const row of rows.slice(start, end))
      orderRow(pg, row, rows.length === 1);
    pg.y = top + Math.max(height, info.height) + gap;
    pg.rule(pg.main.x, pg.y, pg.main.width);
    start = end;
    if (start < rows.length) pg.ensure(Infinity, head);
  }
}

function orders(pg: Page, report: Report) {
  tableHead(pg);
  for (const o of report.orders) order(pg, o);
  if (report.orders.length) return;
  pg.text("Nessuna vendita", pg.main.x, pg.y + 6);
  pg.y += 22;
}

// Riga del riepilogo, con i valori allineati a destra.
function recapRow(pg: Page, row: RecapRow) {
  const { x, width } = pg.side;
  const key = row.look === "key";
  const pad = Math.min(pg.pad, 2);
  const style = { size: 8.5, bold: key || row.look === "strong" };
  const size = key ? 12 : style.size;
  const values = recapTexts(row);
  let room = width;
  values.forEach((value, i) => {
    const right = width - (values.length - 1 - i) * 54;
    const used = pg.right(value, x + right, pg.y + pad, { ...style, size });
    if (value) room = Math.min(room, right - 6 - used);
  });
  const y = pg.y + pad + (size - style.size) * 0.75;
  pg.paragraph(row.label, x, y, room, style);
  pg.y = y + pg.measure(row.label, room, style) + pad;
}

// Singola uscita di cassa: causale, note e importo, barrato se è stata annullata.
const isExpense = ({ look }: RecapRow) =>
  look === "expense" || look === "cancelled";
function expense(pg: Page, { x, width }: Area, row: RecapRow) {
  const style = { size: 8 };
  const [value] = recapTexts(row);
  const used = pg.widthOf(value, style);
  const room = width - used - 8;
  const height = pg.measure(row.label, room, style) + 2;
  pg.ensure(height);
  pg.paragraph(row.label, x, pg.y, room, style);
  pg.right(value, x + width, pg.y, style);
  if (row.look === "cancelled") pg.rule(x + width - used, pg.y + 4, used, 0.5);
  pg.y += height;
}

function recap(pg: Page, report: Report) {
  const inset = { x: pg.side.x + 8, width: SIDE - 8 };
  recapBlocks(report).forEach(({ title: text, heads, rows }, i) => {
    if (i) pg.y += 5;
    title(pg, pg.side, text, ...heads);
    for (const row of rows)
      if (!isExpense(row)) recapRow(pg, row);
      else if (!pg.layout.below) expense(pg, inset, row);
  });
}

function expenses(pg: Page, report: Report) {
  const rows = expenseRows(report);
  if (!rows.length) return;
  pg.ensure(60);
  const area = { x: pg.main.x, width: Math.min(pg.main.width, 360) };
  title(pg, area, "Uscite di cassa");
  for (const row of rows) expense(pg, area, row);
}

// Disegna (o misura) tutto il rapportino.
function compose(pg: Page, report: Report) {
  header(pg, report);
  const top = pg.y;
  recap(pg, report);
  if (pg.y > pg.bottom) pg.overflow = true;
  pg.y = top;
  orders(pg, report);
  if (pg.layout.below) expenses(pg, report);
  pg.close();
}

// Data, stato e numero di pagina servono solo se i fogli sono più di uno.
function footers(doc: Doc, report: Report) {
  const { start, count } = doc.bufferedPageRange();
  if (count === 1) return;
  const pen = new Pen(doc);
  const label = `Rapportino del ${shortDate(report.date)} · ${report.shopName} · ${statusName(report)}`;
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    const { width, height } = doc.page;
    const y = height - MARGIN.bottom + 12;
    const page = `Pagina ${i + 1} di ${count}`;
    pen.text(label, MARGIN.x, y, { size: 7.5 });
    pen.right(page, width - MARGIN.x, y, { size: 7.5 });
  }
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
  const sizes = new Map<string, number>();
  const layout = layoutFor(report, (l) => {
    const trial = new Page(doc, l, true, sizes);
    compose(trial, report);
    return !trial.overflow;
  });
  compose(new Page(doc, layout, false, sizes), report);
  footers(doc, report);
  doc.end();
  return done;
}
