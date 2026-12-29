import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { HEADS, orderRows, recapBlocks, type RecapRow } from "../paper";
import {
  dateTimeOf,
  shortDate,
  statusDetail,
  statusName,
  type MetricFormat,
  type Report,
} from "../report";

type Sheet = ExcelJS.Worksheet;
interface Look {
  font?: Partial<ExcelJS.Font>;
  align?: Partial<ExcelJS.Alignment>;
  numFmt?: string;
}

const INK = { argb: "FF000000" };
const MONEY = '#,##0.00 "€";-#,##0.00 "€"';
const PLAIN = "#,##0.00";
const PERCENT = "0.0%";
// Come nel PDF, solo in bianco e nero: vendite a sinistra, riepilogo a destra. In Excel ora,
// canale e pagamento hanno la loro colonna.
const TITLES = [HEADS[0], "Ora", "Canale", "Pagamento", ...HEADS.slice(1)];
const WIDTHS = [7.5, 6, 7, 15, 58, 5, 9.5, 9, 9, 9, 9.5, 2, 27, 10, 10.5];
const FORMATS = ["0", PLAIN, PLAIN, PLAIN, PERCENT, PLAIN];
const PRODUCT = 5;
const SALES = TITLES.length;
const SIDE = SALES + 2;
const LAST = WIDTHS.length;
// Altezze in punti. Fino a ONE_PAGE la stampa si riduce a un foglio (testo di circa 6 punti),
// oltre va su più pagine alte al massimo PAGE.
const ROW = 15;
const HEAD = 26;
const ONE_PAGE = 860;
const PAGE = 700;

const font = (f: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({
  name: "Arial",
  size: 10,
  color: INK,
  ...f,
});
const numFmt = (format: MetricFormat = "money") =>
  format === "money" ? MONEY : format === "percent" ? PERCENT : "0";
const cellValue = (value: number | null, format: MetricFormat = "money") =>
  value !== null && format === "money" ? value / 100 : value;
// Righe occupate da un testo a capo: Excel non adatta l'altezza da solo.
const linesOf = (text: string, chars: number) =>
  Math.max(1, Math.ceil(text.length / chars));
const heightOf = (lines: number) => ROW + 12 * (lines - 1);

function put(
  ws: Sheet,
  row: number,
  col: number,
  value: ExcelJS.CellValue,
  { font: f, align, numFmt: format }: Look = {},
  to = col,
) {
  if (to > col) ws.mergeCells(row, col, row, to);
  const cell = ws.getCell(row, col);
  cell.value = value;
  cell.font = font(f);
  cell.alignment = { vertical: "middle", ...align };
  if (format) cell.numFmt = format;
}
// Un testo poco più largo della sua colonna si stringe, uno molto più lungo va a capo.
function putText(
  ws: Sheet,
  row: number,
  col: number,
  text: string,
  f?: Partial<ExcelJS.Font>,
) {
  const chars = WIDTHS[col - 1] * 1.1;
  const wrapText = text.length > chars * 1.3;
  put(ws, row, col, text, {
    font: f,
    align: wrapText ? { wrapText } : { shrinkToFit: true },
  });
  // In una colonna stretta le parole si spezzano e serve una riga in più.
  const lines = linesOf(text, chars) + (chars < 10 ? 1 : 0);
  atLeast(ws, row, heightOf(wrapText ? lines : 1));
}
// I numeri troppo larghi si stringono, invece di diventare «####».
const NUMBER = { horizontal: "right", shrinkToFit: true } as const;
function rule(
  ws: Sheet,
  row: number,
  from: number,
  to: number,
  style: ExcelJS.BorderStyle,
  side: "top" | "bottom" = "bottom",
) {
  for (let col = from; col <= to; col++)
    ws.getCell(row, col).border = { [side]: { style, color: INK } };
}
// Vendite e riepilogo stanno sulle stesse righe: vale l'altezza maggiore.
function atLeast(ws: Sheet, row: number, height: number) {
  ws.getRow(row).height = Math.max(ws.getRow(row).height ?? 0, height);
}
function heightBetween(ws: Sheet, from: number, to: number) {
  let height = 0;
  for (let r = from; r < to; r++) height += ws.getRow(r).height ?? ROW;
  return height;
}

function header(ws: Sheet, report: Report) {
  put(ws, 1, 1, report.title, { font: { size: 18, bold: true } });
  // Bozza solo contornata, definitivo pieno: si distinguono anche in bianco e nero.
  const final = report.status === "definitivo";
  put(ws, 1, LAST, statusName(report).toUpperCase(), {
    font: {
      size: 9,
      bold: true,
      ...(final && { color: { argb: "FFFFFFFF" } }),
    },
    align: { horizontal: "center" },
  });
  const status = ws.getCell(1, LAST);
  const edge = { style: "medium" as const, color: INK };
  status.border = { top: edge, right: edge, bottom: edge, left: edge };
  if (final) status.fill = { type: "pattern", pattern: "solid", fgColor: INK };
  put(ws, 2, 1, report.shopName, { font: { size: 11, bold: true } });
  const when = { font: { size: 9 }, align: { horizontal: "right" } as const };
  put(ws, 2, SIDE, statusDetail(report), when, LAST);
  rule(ws, 2, 1, LAST, "medium");
  if (report.alert) put(ws, 3, 1, report.alert, { font: { bold: true } });
  [26, 20, report.alert ? 22 : 6].forEach((h, i) => atLeast(ws, i + 1, h));
  return 4;
}

// Titoli di una tabella; dalla colonna `right` in poi stanno sopra dei numeri.
function heads(
  ws: Sheet,
  r: number,
  from: number,
  titles: string[],
  right: number,
) {
  titles.forEach((title, i) =>
    put(ws, r, from + i, title.replace(/^Prezzo /, "Prezzo\n"), {
      font: { size: 9, bold: true },
      align: {
        horizontal: from + i >= right ? "right" : "left",
        vertical: "bottom",
        wrapText: title.startsWith("Prezzo"),
      },
    }),
  );
  rule(ws, r, from, from + titles.length - 1, "thin");
}

// Scrive le vendite e ne restituisce le altezze. `starts`: quelle che cominciano una pagina,
// dove si ripetono i titoli delle colonne.
function sales(
  ws: Sheet,
  report: Report,
  top: number,
  starts: ReadonlySet<number>,
) {
  let r = top;
  const titles = () => {
    heads(ws, r, 1, TITLES, PRODUCT + 1);
    atLeast(ws, r++, HEAD);
  };
  titles();
  const heights = report.orders.map((o, i) => {
    if (starts.has(i)) {
      ws.getRow(r - 1).addPageBreak();
      titles();
    }
    const first = r;
    putText(ws, r, 1, o.name, { bold: true });
    [o.time, o.channel, o.payment].forEach((text, n) =>
      putText(ws, r, 2 + n, text),
    );
    const rows = orderRows(o);
    for (const row of rows) {
      const bold = !!row.total;
      putText(ws, r, PRODUCT, row.label, { bold });
      row.values.forEach((value, n) => {
        const format = n === 0 ? "number" : n === 4 ? "percent" : "money";
        put(ws, r, PRODUCT + 1 + n, cellValue(value, format), {
          // In evidenza il totale della vendita, non quello di ogni articolo.
          font: { bold: bold || (rows.length === 1 && n === 5) },
          align: NUMBER,
          numFmt: FORMATS[n],
        });
      });
      r++;
    }
    rule(ws, r - 1, 1, SALES, "hair");
    return heightBetween(ws, first, r);
  });
  if (!heights.length) put(ws, r, 1, "Nessuna vendita");
  return heights;
}

function recapRow(ws: Sheet, r: number, row: RecapRow) {
  const { label, values, format, look } = row;
  const key = look === "key";
  const expense = look === "expense" || look === "cancelled";
  const font = { bold: key || look === "strong", size: expense ? 9 : 10 };
  // Un solo valore usa due colonne, tranne nelle uscite: lì servono alla causale.
  put(
    ws,
    r,
    SIDE,
    label,
    {
      font,
      align: { horizontal: "left", wrapText: true, indent: expense ? 1 : 0 },
    },
    expense ? LAST - 1 : SIDE,
  );
  values.forEach((value, i) =>
    put(
      ws,
      r,
      expense ? LAST : SIDE + 1 + i,
      cellValue(value, format),
      {
        font: {
          ...font,
          ...(key && { size: 12 }),
          strike: look === "cancelled",
        },
        align: NUMBER,
        numFmt: numFmt(format),
      },
      values.length > 1 ? undefined : LAST,
    ),
  );
  atLeast(ws, r, heightOf(linesOf(label, expense ? 38 : 28)) + (key ? 1 : 0));
}
function recap(ws: Sheet, report: Report, top: number) {
  let r = top;
  recapBlocks(report).forEach(({ title, heads: columns, rows }, i) => {
    if (i) r++;
    heads(ws, r, SIDE, [title, columns[0] ?? "", columns[1] ?? ""], SIDE + 1);
    ws.getCell(r, SIDE).font = font({ size: 11, bold: true });
    atLeast(ws, r++, ROW);
    for (const row of rows) recapRow(ws, r++, row);
  });
}

// Riempie il foglio e ne restituisce le altezze: tutto, fino alle vendite e ogni vendita.
function fill(
  ws: Sheet,
  report: Report,
  starts: ReadonlySet<number> = new Set(),
) {
  ws.columns = WIDTHS.map((width) => ({ width }));
  const top = header(ws, report);
  recap(ws, report, top);
  const orders = sales(ws, report, top, starts);
  return {
    all: heightBetween(ws, 1, ws.rowCount + 1),
    before: heightBetween(ws, 1, top + 1),
    orders,
  };
}

// Le vendite che cominciano una pagina nuova, perché nessuna si spezzi tra due.
function pageStarts({ before, orders }: ReturnType<typeof fill>) {
  const starts = new Set<number>();
  let used = before;
  orders.forEach((height, i) => {
    if (i && used + height > PAGE) {
      starts.add(i);
      used = HEAD;
    }
    used += height;
  });
  return starts;
}

function rapportino(book: ExcelJS.Workbook, report: Report) {
  // Una prova a parte dice quanto è alto il foglio e dove cominciano le pagine.
  const trial = fill(new ExcelJS.Workbook().addWorksheet("Prova"), report);
  const single = trial.all <= ONE_PAGE;
  const ws = book.addWorksheet("Rapportino", {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: single ? 1 : 0,
      margins: {
        left: 0.35,
        right: 0.35,
        top: 0.4,
        bottom: 0.5,
        header: 0.2,
        footer: 0.25,
      },
    },
  });
  fill(ws, report, single ? undefined : pageStarts(trial));
  ws.pageSetup.printArea = `A1:${ws.getColumn(LAST).letter}${ws.rowCount}`;
  // Data, stato e numero di pagina servono solo se i fogli sono più di uno. "&" è un codice
  // di formato nel piè di pagina Excel: va raddoppiato.
  if (single) return;
  const footer = `Rapportino del ${shortDate(report.date)} · ${report.shopName} · ${statusName(report)}`;
  ws.headerFooter.oddFooter = `&L&8${footer.replace(/&/g, "&&")}&R&8Pagina &P di &N`;
}

function dataSheet(
  book: ExcelJS.Workbook,
  name: string,
  columns: { header: string; key: string; width: number; numFmt?: string }[],
  rows: Record<string, ExcelJS.CellValue>[],
  total: Record<string, ExcelJS.CellValue>,
) {
  if (!rows.length) return;
  const ws = book.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  ws.columns = columns.map(({ header, key, width }) => ({
    header,
    key,
    width,
  }));
  [...rows, total].forEach((row) => ws.addRow(row));
  for (let r = 1; r <= ws.rowCount; r++) {
    // Uscite annullate: barrate, fuori dal totale.
    const strike = !!rows[r - 2]?.cancelledAt;
    const lines = columns.map(({ width, numFmt: format }, i) => {
      const cell = ws.getCell(r, i + 1);
      cell.font = font({
        bold: r === 1 || r === ws.rowCount,
        strike: strike && !!format,
      });
      cell.alignment = {
        vertical: "top",
        wrapText: true,
        ...(format
          ? { horizontal: "right" }
          : { horizontal: "left", indent: 1 }),
      };
      if (format && r > 1) cell.numFmt = format;
      return typeof cell.value === "string" ? linesOf(cell.value, width) : 1;
    });
    atLeast(ws, r, 5 + 13 * Math.max(...lines));
  }
  rule(ws, 1, 1, columns.length, "thin");
  rule(ws, ws.rowCount, 1, columns.length, "thin", "top");
}

export async function excel(report: Report) {
  const book = new ExcelJS.Workbook();
  book.creator = "Rapportino Giornaliero";
  book.created = new Date(report.generatedAt);
  rapportino(book, report);
  dataSheet(
    book,
    "Uscite",
    [
      { header: "Data e ora", key: "createdAt", width: 18 },
      { header: "Causale", key: "reason", width: 26 },
      { header: "Note", key: "note", width: 48 },
      { header: "Operatore ID", key: "operatorId", width: 22 },
      { header: "Importo EUR", key: "amount", width: 16, numFmt: MONEY },
      { header: "Annullata il", key: "cancelledAt", width: 18 },
      { header: "Annullata da", key: "cancelledBy", width: 22 },
    ],
    report.expenses.map((e) => ({
      createdAt: dateTimeOf(e.createdAt, report.timezone),
      reason: e.reason,
      note: e.note,
      operatorId: e.operatorId,
      amount: e.amountCents / 100,
      cancelledAt: e.cancelledAt
        ? dateTimeOf(e.cancelledAt, report.timezone)
        : "",
      cancelledBy: e.cancelledBy ?? "",
    })),
    { createdAt: "Totale", amount: report.expensesTotal / 100 },
  );
  dataSheet(
    book,
    "Pagamenti",
    [
      { header: "Metodo", key: "label", width: 22 },
      { header: "Gateway Shopify", key: "gateway", width: 28 },
      { header: "Incassi EUR", key: "receipts", width: 16, numFmt: MONEY },
      { header: "Rimborsi EUR", key: "refunds", width: 16, numFmt: MONEY },
      { header: "Netto EUR", key: "net", width: 16, numFmt: MONEY },
    ],
    report.payments.map((p) => ({
      label: p.label,
      gateway: p.gateway,
      receipts: p.receipts / 100,
      refunds: p.refunds / 100,
      net: (p.receipts - p.refunds) / 100,
    })),
    {
      label: "Totale",
      receipts: report.receiptsTotal / 100,
      refunds: report.refundsTotal / 100,
      net: (report.receiptsTotal - report.refundsTotal) / 100,
    },
  );
  // Definitivo: fogli protetti con password casuale non salvata, quindi non modificabili.
  if (report.status === "definitivo") {
    const password = randomUUID();
    for (const ws of book.worksheets)
      await ws.protect(password, {
        selectLockedCells: true,
        selectUnlockedCells: true,
      });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
