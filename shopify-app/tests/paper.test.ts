import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import ExcelJS from "exceljs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { ReportView } from "../app/components/ReportView";
import { emailText, excel, pdf } from "../app/export.server";
import {
  HEADS,
  layoutFor,
  orderRows,
  recapBlocks,
  recapTexts,
  rowTexts,
  type Layout,
} from "../app/paper";
import {
  asDefinitive,
  makeReport,
  statusDetail,
  statusName,
  type Order,
  type Report,
} from "../app/report";

// La data di oggi è fissa: oltre 60 giorni il rapportino mostra un avviso.
const TODAY = new Date("2026-09-27T20:00:00Z");
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: TODAY }));
afterAll(() => void vi.useRealTimers());

const money = (amount: number) => ({
  shopMoney: { amount: amount.toFixed(2), currencyCode: "EUR" },
});
const names = [
  "Lampada da tavolo in ceramica smaltata: base larga e paralume - Sabbia",
  "Set 6 bicchieri in vetro soffiato: calice basso per acqua e vino",
  "Plaid in lana merino con frange: 130 x 180 cm lavorato a trama fitta - Grigio",
];
const sale = (n: number, rows: number): Order => ({
  id: String(n),
  name: `#${1000 + n}`,
  createdAt: "2026-09-27T10:00:00Z",
  sourceName: "pos",
  cancelledAt: null,
  test: false,
  paymentGatewayNames: ["cash"],
  totalPriceSet: money(20 * rows + 7),
  totalTaxSet: money(3.61 * rows),
  totalShippingPriceSet: money(7),
  totalDiscountsSet: money(0),
  lineItems: {
    nodes: Array.from({ length: rows }, (_, i) => ({
      name: names[(n + i) % names.length],
      quantity: 1,
      originalUnitPriceSet: money(20),
      discountedTotalSet: money(20),
      variant: { compareAtPrice: "25" },
    })),
    pageInfo: { hasNextPage: false, endCursor: null },
  },
  transactions: [],
});
const expense = (n: number, cancelled = false) => ({
  id: String(n),
  amountCents: 750,
  reason: `Corriere ${n}`,
  note: "Ritiro pacchi",
  operatorId: "42",
  createdAt: "2026-09-27T10:00:00Z",
  ...(cancelled && {
    cancelledAt: "2026-09-27T10:05:00Z",
    cancelledBy: "43",
  }),
});
const day = (
  rowsPerSale: number[],
  expenses = [expense(1), expense(2, true)],
) =>
  makeReport({
    date: "2026-09-27",
    shopName: "Test",
    timezone: "Europe/Rome",
    currency: "EUR",
    sales: rowsPerSale.map((rows, i) => sale(i + 1, rows)),
    movements: [],
    expenses,
    cashGateways: ["cash"],
  });
const pages = (bytes: Buffer) =>
  bytes.toString("latin1").match(/\/Type \/Page\b/g)!.length;
const contentOf = (bytes: Buffer) =>
  [
    ...bytes
      .toString("latin1")
      .matchAll(/FlateDecode\s*>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ]
    .map(([, data]) =>
      inflateSync(Buffer.from(data, "latin1")).toString("latin1"),
    )
    .join("\n");
// PDFKit scrive il testo in esadecimale, con la codifica WinAnsi.
const winAnsi = new TextDecoder("windows-1252");
const textOf = (bytes: Buffer) =>
  [...contentOf(bytes).matchAll(/\[(.*?)\] TJ/g)]
    .map(([, line]) =>
      [...line.matchAll(/<([0-9a-f]+)>/gi)]
        .map(([, hex]) => winAnsi.decode(Buffer.from(hex, "hex")))
        .join(""),
    )
    .join("\n");
const count = (text: string, part: string) => text.split(part).length - 1;

// Tutto quello che il rapportino deve dire, e nient'altro.
const contentsOf = (report: Report) =>
  [
    report.title,
    statusName(report),
    report.shopName,
    statusDetail(report),
    ...HEADS,
    ...report.orders.flatMap((o) => [
      o.name,
      `${o.time} ${o.channel} · ${o.payment}`,
      ...orderRows(o).flatMap((row) => [row.label, ...rowTexts(row)]),
    ]),
    ...recapBlocks(report).flatMap((block) => [
      block.title,
      ...block.heads,
      ...block.rows.flatMap((row) => [row.label, ...recapTexts(row)]),
    ]),
  ].filter(Boolean);
// Gli a capo cambiano da un formato all'altro: si confronta senza spazi.
const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();
const pageOf = (report: Report) =>
  renderToStaticMarkup(createElement(ReportView, { report }));
const sheetOf = (report: Report) => {
  const html = pageOf(report);
  return html.slice(html.indexOf('class="sheet"'));
};
const textsOf = (html: string) =>
  [...html.replace(/<!--.*?-->/g, "").matchAll(/>([^<]+)</g)].map(
    ([, text]) => text,
  );
const workbook = async (report: Report) => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await excel(report)) as never);
  return book;
};

// Una giornata molto piena: 14 vendite e 30 righe.
const busy = [3, 3, 2, 2, 4, 2, 2, 4, 2, 2, 1, 1, 1, 1];

it.each([
  ["senza vendite", day([], [])],
  ["normale", day([2, 1, 2, 3, 1])],
  ["molto piena", day(busy)],
  [
    "con molte uscite di cassa",
    day(
      [2, 1],
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => expense(n)),
    ),
  ],
])(
  "la giornata %s sta in una pagina, in bozza e definitiva",
  async (_, report) => {
    expect(pages(await pdf(report))).toBe(1);
    expect(pages(await pdf(asDefinitive(report, "42", new Date())))).toBe(1);
  },
);

it("oltre una pagina il PDF prosegue senza perdere né ripetere vendite", async () => {
  const report = day(Array.from({ length: 30 }, (_, i) => 1 + (i % 4)));
  const bytes = await pdf(report);
  expect(pages(bytes)).toBeGreaterThan(1);
  const text = textOf(bytes);
  for (const o of report.orders) expect(count(text, o.name)).toBe(1);
  expect(count(text, "Corriere 1")).toBe(1);
  expect(count(text, "Corriere 2 (annullata)")).toBe(1);
  expect(count(text, "Contanti attesi")).toBe(1);
});

it("pagina, stampa e PDF hanno tutti i dati e nessun testo in più", async () => {
  const draft = day(busy);
  const final = asDefinitive(day([2, 1]), "42", new Date());
  // Il PDF definitivo è cifrato: qui si legge solo quello in bozza.
  const outputs: [Report, string[]][] = [
    [draft, textOf(await pdf(draft)).split("\n")],
    [draft, textsOf(sheetOf(draft))],
    [final, textsOf(sheetOf(final))],
  ];
  for (const [report, texts] of outputs) {
    const contents = contentsOf(report).map(squash);
    const written = squash(texts.join(""));
    expect(contents.filter((part) => !written.includes(part))).toEqual([]);
    const all = contents.join("|");
    expect(texts.filter((text) => !all.includes(squash(text)))).toEqual([]);
    const page = squash(textsOf(pageOf(report)).join(""));
    expect(contents.filter((part) => !page.includes(part))).toEqual([]);
  }
  expect(pageOf(draft)).toMatch(/annullata il .* operatore 43/);
});

it("avvisa solo se gli ordini del giorno potrebbero essere incompleti", async () => {
  expect(day([1]).alert).toBeUndefined();
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  const old = day([1]);
  vi.setSystemTime(TODAY);
  expect(old.alert).toContain("60 giorni");
  for (const text of [
    textOf(await pdf(old)),
    sheetOf(old),
    pageOf(old),
    emailText(old),
  ])
    expect(text).toContain(old.alert);
});

it("Excel ha gli stessi dati, come numeri", async () => {
  const report = day(busy);
  const ws = (await workbook(report)).getWorksheet("Rapportino")!;
  const sales: unknown[] = [];
  const recap: unknown[] = [];
  ws.eachRow((row, n) => {
    const cells = (from: number, to: number) =>
      Array.from(
        { length: to - from + 1 },
        (_, i) => row.getCell(from + i).value,
      );
    const product = row.getCell(5).value;
    if (product && product !== "Prodotto") sales.push(cells(5, 11));
    if (n > 4 && row.getCell(13).value) recap.push(cells(13, 15));
  });
  const cents = (value: number | null) =>
    value === null ? null : value / 100 || 0;
  expect(sales).toEqual(
    report.orders
      .flatMap(orderRows)
      .map(({ label, values }) => [
        label,
        values[0],
        ...values.slice(1, 4).map(cents),
        values[4],
        cents(values[5]),
      ]),
  );
  for (const { title, rows } of recapBlocks(report))
    for (const { label, values, format = "money" } of rows) {
      const found = recap.find((row) => (row as unknown[])[0] === label);
      const last = values.at(-1)!;
      expect([title, label, (found as unknown[])?.[2]]).toEqual([
        title,
        label,
        format === "money" ? cents(last) : last,
      ]);
    }
});

it("in Excel una vendita non si spezza tra due pagine", async () => {
  const report = day(Array.from({ length: 24 }, (_, i) => 1 + (i % 4)));
  const ws = (await workbook(report)).getWorksheet("Rapportino")!;
  const starts: number[] = [];
  ws.eachRow((row, n) => {
    if (row.getCell(1).value === "Vendita") starts.push(n);
  });
  expect(starts).toHaveLength(3);
  // Ogni pagina comincia con i titoli delle colonne e contiene solo vendite intere.
  starts.forEach((start, i) => {
    const end = (starts[i + 1] ?? ws.rowCount + 1) - 1;
    let height = 0;
    for (let r = i ? start : 1; r <= end; r++) height += ws.getRow(r).height;
    expect(height).toBeLessThanOrEqual(700);
    expect(ws.getCell(start + 1, 1).value).toMatch(/^#/);
    expect(ws.getCell(end, 5).value).toBe("Totale");
  });
  const normal = (await workbook(day([2, 1, 2, 3, 1]))).worksheets[0];
  expect([ws, normal].map((sheet) => sheet.pageSetup.fitToHeight)).toEqual([
    0, 1,
  ]);
});

it("in Excel i testi molto lunghi vanno a capo e i numeri si stringono", async () => {
  const report = day([1]);
  const [order] = report.orders;
  order.name = "#NEGOZIO-123456-7";
  order.lines[0].name = names.join(" ");
  const ws = (await workbook(report)).getWorksheet("Rapportino")!;
  const [name, time, product, total] = ["A5", "B5", "E5", "K5"].map((at) =>
    ws.getCell(at),
  );
  expect([name, product].map((c) => c.alignment.wrapText)).toEqual([
    true,
    true,
  ]);
  expect(ws.getRow(5).height).toBeGreaterThan(ws.getRow(6).height);
  expect([time, total].map((c) => c.alignment.shrinkToFit)).toEqual([
    true,
    true,
  ]);
});

it("su carta usa solo il nero e il bianco", async () => {
  const draft = day(busy);
  // I colori nel PDF: tre valori da 0 a 1 prima di `scn` (riempimento) o `SCN` (linee).
  const inks = [
    ...contentOf(await pdf(draft)).matchAll(/(.*) (?:scn|SCN)$/gm),
  ].map(([, ink]) => ink);
  expect(new Set(inks)).toEqual(new Set(["0 0 0", "1 1 1"]));
  for (const report of [draft, asDefinitive(draft, "42", new Date())]) {
    const argb = new Set<unknown>(["FFFFFFFF"]);
    (await workbook(report)).eachSheet((ws) =>
      ws.eachRow((row) =>
        row.eachCell((cell) => {
          argb.add(cell.font.color?.argb);
          const fill = cell.fill as ExcelJS.FillPattern | undefined;
          if (fill?.pattern === "solid") argb.add(fill.fgColor?.argb);
          for (const edge of Object.values(cell.border ?? {}))
            argb.add(edge.color?.argb);
        }),
      ),
    );
    expect(argb).toEqual(new Set(["FF000000", "FFFFFFFF"]));
  }
});

it("lo stile non ha colori, tranne che in errori e avvisi", () => {
  const css = readFileSync(
    new URL("../app/style.css", import.meta.url),
    "utf8",
  );
  const coloured = [...css.matchAll(/^.*#([0-9a-f]{3,6})\b.*$/gim)]
    .filter(
      ([, hex]) => new Set(hex.match(hex.length > 3 ? /../g : /./g)).size > 1,
    )
    .map(([line]) => line.trim().split(":")[0]);
  expect(coloured).toEqual([
    "--error-ink",
    "--error-soft",
    "--warn-ink",
    "--warn-soft",
  ]);
  // Sul foglio stampato nemmeno grigi, che in bianco e nero uscirebbero a puntini.
  const sheet = css.slice(css.indexOf("\n.sheet {"));
  expect(sheet.match(/#[0-9a-f]{3,6}\b/gi)).toEqual(["#000", "#fff"]);
});

it("l'email riporta solo i numeri principali", () => {
  const report = day([2, 1]);
  const lines = emailText(report).split("\n");
  expect(lines).toHaveLength(2 + 1 + report.kpis.length + 1 + 1);
  for (const { label } of report.kpis)
    expect(lines.filter((line) => line.startsWith(`${label}: `))).toHaveLength(
      1,
    );
});

it("sceglie la misura più comoda e sposta le uscite prima di rimpicciolire il testo", () => {
  const report = day([1]);
  expect(layoutFor(report, () => true)).toEqual({
    scale: 1,
    pad: 3,
    below: false,
  });
  expect(layoutFor(report, (l) => l.below)).toMatchObject({
    scale: 1,
    below: true,
  });
  expect(layoutFor(report, (l) => l.scale < 0.8).scale).toBeCloseTo(0.79);
});

it("se una pagina non basta usa un testo leggibile su più pagine", () => {
  const tried: Layout[] = [];
  const never = (l: Layout) => {
    tried.push(l);
    return false;
  };
  expect(layoutFor(day([1], []), never).scale).toBe(0.9);
  // Senza uscite non c'è nulla da spostare; il testo non scende mai sotto i 6 punti.
  expect(tried.some((l) => l.below)).toBe(false);
  expect(Math.min(...tried.map((l) => l.scale))).toBeCloseTo(0.7);
});
