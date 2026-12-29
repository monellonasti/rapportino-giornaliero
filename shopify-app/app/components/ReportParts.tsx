import {
  expenseRows,
  HEADS,
  orderRows,
  recapBlocks,
  recapTexts,
  rowTexts,
  type RecapBlock,
} from "../paper";
import {
  statusDetail,
  statusName,
  type Report,
  type ReportOrder,
} from "../report";

// Le parti del rapportino, uguali nella pagina e nella stampa: cambia solo lo stile.

export function ReportHeader({ report }: { report: Report }) {
  return (
    <>
      <header className="report-header">
        <h1>{report.title}</h1>
        <p className={`status status-${report.status}`}>{statusName(report)}</p>
        <p className="report-shop">{report.shopName}</p>
        <p className="report-when">{statusDetail(report)}</p>
      </header>
      {report.alert && <p className="report-alert">{report.alert}</p>}
    </>
  );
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
          <td>{row.label}</td>
          {rowTexts(row).map((text, n) => (
            <td key={n} className="num">
              {text}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export function SalesTable({ report }: { report: Report }) {
  return (
    <table className="sales">
      <colgroup>
        {HEADS.map((head) => (
          <col key={head} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {HEADS.map((head) => (
            <th key={head} scope="col">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      {report.orders.map((o) => (
        <Sale key={o.id} order={o} />
      ))}
      {!report.orders.length && (
        <tbody>
          <tr>
            <td colSpan={HEADS.length}>Nessuna vendita</td>
          </tr>
        </tbody>
      )}
    </table>
  );
}

function Block({ title, heads, rows }: RecapBlock) {
  return (
    <table className="rows">
      <thead>
        <tr>
          <th scope="col" colSpan={heads.length ? 1 : 2}>
            {title}
          </th>
          {heads.map((head) => (
            <th key={head} scope="col">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className={row.look}>
            <th scope="row">{row.label}</th>
            {recapTexts(row).map((text, n) => (
              <td key={n} className="num">
                {text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const Recap = ({ report }: { report: Report }) => (
  <aside className="recap">
    {recapBlocks(report).map((block) => (
      <Block key={block.title} {...block} />
    ))}
  </aside>
);

export const ExpenseList = ({ report }: { report: Report }) => (
  <Block title="Uscite di cassa" heads={[]} rows={expenseRows(report)} />
);
