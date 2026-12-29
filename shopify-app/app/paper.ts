// Contenuto e misure del rapportino, uguali in pagina, stampa, PDF ed Excel.
import {
  displayMetric,
  euroPlain,
  percent,
  type Expense,
  type MetricFormat,
  type Report,
  type ReportOrder,
} from "./report";

// Tutta la giornata sta in un foglio orizzontale. Con molte vendite si stringono prima le
// righe (`pad`), poi si riduce tutto (`scale`), fino a circa 6 punti di testo. Le uscite di
// cassa stanno nel riepilogo o, se lì farebbero rimpicciolire il testo, sotto le vendite.
export interface Layout {
  scale: number;
  pad: number;
  below: boolean;
}
const PADS = [3, 2.6, 2.2, 1.9, 1.6, 1.3, 1, 0.8];
const SCALES = Array.from({ length: 30 }, (_, i) => 0.99 - i * 0.01);
// Se nemmeno così entra, il dettaglio prosegue su altre pagine con un testo più comodo.
const FLOW: Layout = { scale: 0.9, pad: 1.6, below: true };

// La misura più comoda con cui `fits` conferma che tutto entra in una pagina.
export function layoutFor(
  report: Report,
  fits: (layout: Layout) => boolean,
): Layout {
  const places = report.expenses.length ? [false, true] : [false];
  const layouts = [
    ...places.flatMap((below) => PADS.map((pad) => ({ scale: 1, pad, below }))),
    ...SCALES.flatMap((scale) =>
      places.map((below) => ({ scale, pad: 0.8, below })),
    ),
  ];
  // Se non basta la misura più piccola, è inutile provare le altre.
  const possible = layouts.slice(-places.length).some(fits);
  return (possible && layouts.find(fits)) || FLOW;
}

export const HEADS = [
  "Vendita",
  "Prodotto",
  "Q.tà",
  "Prezzo confronto",
  "Prezzo vendita",
  "Sconto €",
  "Sconto %",
  "Totale",
];

export interface OrderRow {
  label: string;
  // Dalla quantità in poi, come in HEADS: `null` dove non c'è niente da scrivere.
  values: (number | null)[];
  total?: boolean;
}

// Righe di una vendita: articoli, spedizione e altre voci e, se non basta l'unica riga, il
// totale. Il suo sconto comprende quello fatto sull'ordine.
export function orderRows(o: ReportOrder): OrderRow[] {
  const discount = (value: number, rate: number) =>
    value ? [value, rate] : [null, null];
  const rows: OrderRow[] = o.lines.map((l) => ({
    label: l.name,
    values: [
      l.adjustment ? null : l.qty,
      l.compare,
      l.sold,
      ...discount(l.discount, l.discountPercent),
      l.total,
    ],
  }));
  const extra = (label: string, value: number) =>
    value &&
    rows.push({ label, values: [null, null, null, null, null, value] });
  extra("Spedizione", o.shipping);
  extra("Altre voci", o.other);
  if (rows.length !== 1 || o.orderDiscount)
    rows.push({
      label: "Totale",
      values: [
        o.items,
        null,
        null,
        ...discount(o.discount, o.discountPercent),
        o.total,
      ],
      total: true,
    });
  return rows;
}
// Importi senza simbolo: lo dice già il titolo della colonna.
export const rowTexts = ({ values }: OrderRow) =>
  values.map((value, i) =>
    value === null
      ? ""
      : i === 0
        ? String(value)
        : i === 4
          ? percent(value)
          : euroPlain(value),
  );

export interface RecapRow {
  label: string;
  values: (number | null)[];
  format?: MetricFormat;
  // `key`: i due totali della giornata; `expense`: una singola uscita di cassa.
  look?: "key" | "strong" | "expense" | "cancelled";
}
export interface RecapBlock {
  title: string;
  heads: string[];
  rows: RecapRow[];
}

// Ora e operatore restano nella pagina e nel foglio «Uscite» di Excel.
export const expenseRows = ({ expenses }: Report): RecapRow[] =>
  expenses.map((e: Expense) => ({
    label: [e.cancelledAt ? `${e.reason} (annullata)` : e.reason, e.note]
      .filter(Boolean)
      .join(" · "),
    values: [e.amountCents],
    look: e.cancelledAt ? "cancelled" : "expense",
  }));

export function recapBlocks(report: Report): RecapBlock[] {
  const some = (value: number) => value || null;
  const { payments } = report;
  return [
    {
      title: "Vendite",
      heads: [],
      // Voci di vendita nell'ordine del rapportino originale.
      rows: report.summary
        .filter((m) => m.group === "vendite")
        .map(({ label, value, format, strong }, i) => ({
          label,
          values: [value],
          format,
          look: i === 0 ? "key" : strong ? "strong" : undefined,
        })),
    },
    {
      title: "Pagamenti",
      heads: ["Incassi", "Rimborsi"],
      rows: [
        ...payments.map((p) => ({
          // Il nome tecnico serve solo a distinguere due metodi con la stessa etichetta.
          label: payments.some((q) => q !== p && q.label === p.label)
            ? `${p.label} (${p.gateway})`
            : p.label,
          values: [some(p.receipts), some(p.refunds)],
        })),
        {
          label: "Totale",
          values: [report.receiptsTotal, some(report.refundsTotal)],
          look: "strong",
        },
      ],
    },
    {
      title: "Cassa",
      heads: [],
      rows: [
        { label: "Contanti incassati", values: [report.cashReceipts] },
        { label: "Rimborsi contanti", values: [-report.cashRefunds] },
        { label: "Uscite di cassa", values: [-report.expensesTotal] },
        ...expenseRows(report),
        {
          label: "Contanti attesi",
          values: [report.cashExpected],
          look: "key",
        },
      ],
    },
  ];
}
export const recapTexts = ({ values, format = "money" }: RecapRow) =>
  values.map((value) =>
    value === null ? "" : displayMetric({ value, format }),
  );
