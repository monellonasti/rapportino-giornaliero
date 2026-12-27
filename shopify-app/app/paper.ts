// Regole e testi del foglio A4, uguali nel PDF e nella stampa dalla pagina.
import {
  dateTimeOf,
  euro,
  generatedLabel,
  percent,
  plural,
  statusLabel,
  timeOf,
  type Expense,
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

export const DASH = "–";

export const statusDetail = (report: Report) =>
  statusLabel(report).split(" · ").slice(1).join(" · ") +
  (report.closedBy ? ` · operatore ${report.closedBy}` : "");
export const salesCount = ({ orders }: Report) =>
  `${plural(orders.length, "vendita", "vendite")} · ${plural(
    orders.reduce((n, o) => n + o.items, 0),
    "articolo",
    "articoli",
  )}`;
export const expensesCount = ({ expenses, expensesTotal }: Report) =>
  `${plural(expenses.filter((e) => !e.cancelledAt).length, "uscita", "uscite")} · ${euro(expensesTotal)}`;
export const reportMeta = (report: Report): [string, string][] => [
  ["Fuso orario", report.timezone],
  ["Sedi", "Tutte"],
  ["Valuta", report.currency],
  ["Generato", generatedLabel(report)],
];

export interface PaperRow {
  label: string;
  note?: string;
  // Q.tà, prezzo confronto, prezzo vendita, sconto €, sconto %, totale.
  values: string[];
  total?: boolean;
}

// Righe di una vendita: gli articoli e, se non basta l'unica riga, il totale dell'ordine
// con le voci che lo compongono.
export function orderRows(o: ReportOrder): PaperRow[] {
  const discount = (value: number, rate: number) =>
    value ? [euro(value), percent(rate)] : [DASH, DASH];
  const rows: PaperRow[] = o.lines.map((l) => ({
    label: l.name,
    values: [
      l.adjustment ? DASH : String(l.qty),
      euro(l.compare),
      euro(l.sold),
      ...discount(l.discount, l.discountPercent),
      euro(l.total),
    ],
  }));
  if (o.lines.length !== 1 || o.orderDiscount || o.shipping || o.other)
    rows.push({
      label: "Totale ordine",
      note: [
        (o.shipping || o.other) && `merce ${euro(o.merchandise)}`,
        o.shipping && `spedizione ${euro(o.shipping)}`,
        o.other && `altre voci ${euro(o.other)}`,
        o.orderDiscount && `incl. sconto ordine ${euro(o.orderDiscount)}`,
      ]
        .filter(Boolean)
        .join(" · "),
      values: [
        String(o.items),
        "",
        "",
        ...discount(o.discount, o.discountPercent),
        euro(o.total),
      ],
      total: true,
    });
  return rows;
}

// Il nome tecnico serve solo a distinguere due metodi con la stessa etichetta.
export const paymentDetail = (
  { payments }: Report,
  p: Report["payments"][number],
) => (payments.some((q) => q !== p && q.label === p.label) ? p.gateway : "");

export const expenseLabel = (e: Expense) =>
  e.cancelledAt ? `${e.reason} (annullata)` : e.reason;
export const expenseDetail = (e: Expense, zone: string) =>
  [
    timeOf(e.createdAt, zone),
    e.note,
    `operatore\u00a0${e.operatorId}`,
    e.cancelledAt &&
      `annullata il ${dateTimeOf(e.cancelledAt, zone)} da operatore\u00a0${e.cancelledBy}`,
  ]
    .filter(Boolean)
    .join(" · ");

export const cashNote = ({ expenses }: Report) =>
  `${expenses.length ? "" : "Nessuna uscita registrata. "}Senza fondo cassa iniziale, versamenti e trasferimenti.`;
