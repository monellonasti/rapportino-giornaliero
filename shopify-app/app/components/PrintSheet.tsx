import { useEffect, useRef } from "react";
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
} from "../paper";
import { displayMetric, euro, type Report, type ReportOrder } from "../report";

// Altezza utile in pixel CSS: A4 orizzontale meno i margini di @page in app/style.css (192 mm)
// e meno 4 mm di riserva, perché su carta il testo può andare a capo poco diversamente.
const PAGE_HEIGHT = (188 / 25.4) * 96;

function setLayout(sheet: HTMLElement, { scale, pad, below }: Layout) {
  sheet.style.setProperty("--scale", String(scale));
  sheet.style.setProperty("--pad", String(pad));
  // Con il testo più piccolo c'è posto per i dati della vendita su una riga.
  sheet.classList.toggle("is-wide", scale < 0.87);
  sheet.classList.toggle("is-below", below);
}
function fitSheet(sheet: HTMLElement, report: Report) {
  sheet.classList.add("is-measuring");
  const layout = layoutFor(report, (l) => {
    setLayout(sheet, l);
    return sheet.offsetHeight <= PAGE_HEIGHT;
  });
  setLayout(sheet, layout);
  sheet.classList.remove("is-measuring");
}

function Sale({ order: o }: { order: ReportOrder }) {
  const rows = orderRows(o);
  return (
    <tbody>
      {rows.map((row, i) => (
        <tr
          key={i}
          className={row.total ? "sum" : rows.length === 1 ? "only" : undefined}
        >
          {i === 0 && (
            <th scope="rowgroup" rowSpan={rows.length}>
              <strong>{o.name}</strong> <span>{o.time}</span>{" "}
              <span>
                {o.channel} · {o.payment}
              </span>
            </th>
          )}
          <td>
            {row.label}
            {row.note && (
              <>
                {"\u2003"}
                <small>{row.note}</small>
              </>
            )}
          </td>
          {row.values.map((value, n) => (
            <td key={n} className="num">
              {value}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

function Expenses({ report }: { report: Report }) {
  return (
    <ul className="sheet-expenses">
      {report.expenses.map((e) => (
        <li key={e.id} className={e.cancelledAt ? "cancelled" : undefined}>
          <span>{expenseLabel(e)}</span>
          <span className="num">{euro(e.amountCents)}</span>
          <small>{expenseDetail(e, report.timezone)}</small>
        </li>
      ))}
    </ul>
  );
}

// Il rapportino su carta, con la stessa impaginazione del PDF (app/export/pdf.server.ts).
// Sullo schermo è nascosto: serve solo alla stampa.
export function PrintSheet({ report }: { report: Report }) {
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => sheet.current && fitSheet(sheet.current, report);
    fit();
    // Di nuovo prima di stampare, quando i caratteri sono di certo caricati.
    window.addEventListener("beforeprint", fit);
    return () => window.removeEventListener("beforeprint", fit);
  }, [report]);
  const final = report.status === "definitivo";
  const sales = report.summary.filter((m) => m.group === "vendite");
  return (
    <div className="sheet" ref={sheet}>
      <header className="sheet-header">
        <h1>{report.title}</h1>
        <p>
          <span className={final ? "status status-final" : "status"}>
            {final ? "Definitivo" : "Bozza"}
          </span>
          {statusDetail(report)}
        </p>
        <p className="sheet-shop">{report.shopName}</p>
        <dl>
          {reportMeta(report).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <ul className="sheet-kpis">
        {report.kpis.map((k) => (
          <li key={k.label} className={k.highlight ? "highlight" : undefined}>
            {k.label}
            <strong>{displayMetric(k)}</strong>
            <span>{k.hint}</span>
          </li>
        ))}
      </ul>
      <div className="sheet-body">
        <section>
          <h2>
            Dettaglio vendite
            <span>{salesCount(report)}</span>
          </h2>
          {report.orders.length ? (
            <table className="sheet-sales">
              <thead>
                <tr>
                  <th scope="col">Vendita</th>
                  <th scope="col">Prodotto</th>
                  <th scope="col">Q.tà</th>
                  <th scope="col">Prezzo confronto</th>
                  <th scope="col">Prezzo vendita</th>
                  <th scope="col">Sconto €</th>
                  <th scope="col">Sconto %</th>
                  <th scope="col">Totale</th>
                </tr>
              </thead>
              {report.orders.map((o) => (
                <Sale key={o.id} order={o} />
              ))}
            </table>
          ) : (
            <p className="muted">Nessuna vendita nella data scelta.</p>
          )}
          {/* Le uscite sono qui o nel riepilogo: lo decide setLayout. */}
          {report.expenses.length > 0 && (
            <div className="sheet-below">
              <h2>
                Uscite di cassa
                <span>{expensesCount(report)}</span>
              </h2>
              <Expenses report={report} />
            </div>
          )}
        </section>
        <aside>
          <h2>Riepilogo giornaliero</h2>
          <section>
            <h3>Vendite</h3>
            <table>
              <tbody>
                {sales.map((m) => (
                  <tr key={m.label} className={m.strong ? "strong" : undefined}>
                    <th scope="row">{m.label}</th>
                    <td className="num">{displayMetric(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h3>Pagamenti del giorno</h3>
            <table>
              <thead>
                <tr>
                  <th scope="col">Metodo</th>
                  <th scope="col">Incassi</th>
                  <th scope="col">Rimborsi</th>
                </tr>
              </thead>
              <tbody>
                {report.payments.map((p) => (
                  <tr key={p.gateway}>
                    <th scope="row">
                      {p.label} <small>{paymentDetail(report, p)}</small>
                    </th>
                    <td className="num">{euro(p.receipts)}</td>
                    <td className="num">
                      {p.refunds ? euro(p.refunds) : DASH}
                    </td>
                  </tr>
                ))}
                {!report.payments.length && (
                  <tr>
                    <th scope="row" colSpan={3}>
                      Nessun movimento nel giorno
                    </th>
                  </tr>
                )}
                <tr className="strong">
                  <th scope="row">Totale</th>
                  <td className="num">{euro(report.receiptsTotal)}</td>
                  <td className="num">
                    {report.refundsTotal ? euro(report.refundsTotal) : DASH}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
          <section>
            <h3>Cassa contanti</h3>
            <table>
              <tbody>
                <tr>
                  <th scope="row">Contanti incassati</th>
                  <td className="num">{euro(report.cashReceipts)}</td>
                </tr>
                <tr>
                  <th scope="row">Rimborsi contanti</th>
                  <td className="num">{euro(-report.cashRefunds)}</td>
                </tr>
                <tr>
                  <th scope="row">Uscite di cassa</th>
                  <td className="num">{euro(-report.expensesTotal)}</td>
                </tr>
              </tbody>
            </table>
            {report.expenses.length > 0 && <Expenses report={report} />}
            <p className="sheet-cash">
              Contanti attesi <strong>{euro(report.cashExpected)}</strong>
            </p>
            <p className="muted">
              <small>{cashNote(report)}</small>
            </p>
          </section>
        </aside>
      </div>
      <footer>
        <h2>Note di lettura</h2>
        <p>{report.warnings.join("  •  ")}</p>
      </footer>
    </div>
  );
}
