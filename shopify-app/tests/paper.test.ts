import { inflateSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReportView } from "../app/components/ReportView";
import { pdf } from "../app/export.server";
import { layoutFor, type Layout } from "../app/paper";
import { asDefinitive, makeReport, type Order } from "../app/report";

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
// PDFKit scrive il testo in esadecimale dentro flussi compressi.
const textOf = (bytes: Buffer) =>
  [
    ...bytes
      .toString("latin1")
      .matchAll(/FlateDecode\s*>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ]
    .flatMap(([, data]) => [
      ...inflateSync(Buffer.from(data, "latin1"))
        .toString("latin1")
        .matchAll(/\[(.*?)\] TJ/g),
    ])
    .map(([, line]) =>
      [...line.matchAll(/<([0-9a-f]+)>/gi)]
        .map(([, hex]) => Buffer.from(hex, "hex").toString("latin1"))
        .join(""),
    )
    .join("\n");
const count = (text: string, part: string) => text.split(part).length - 1;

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
  expect(count(text, "Riepilogo giornaliero")).toBe(1);
});

it("la stampa dalla pagina ha le stesse righe del PDF", async () => {
  const report = day(busy);
  const html = renderToStaticMarkup(createElement(ReportView, { report }));
  const sheet = html.slice(html.indexOf('class="sheet"'));
  const text = textOf(await pdf(report));
  for (const o of report.orders) expect(count(sheet, `>${o.name}<`)).toBe(1);
  for (const part of ["Totale ordine", "spedizione 7,00", "Contanti attesi"])
    expect([part, count(sheet, part)]).toEqual([part, count(text, part)]);
  expect(sheet).toContain("Corriere 2 (annullata)");
  expect(sheet).toContain("annullata il 27/09/2026 12:05");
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
