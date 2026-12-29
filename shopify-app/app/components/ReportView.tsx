import type { ReactNode } from "react";
import { dateTimeOf, euro, timeOf, type Expense, type Report } from "../report";
import { PrintSheet } from "./PrintSheet";
import { Recap, ReportHeader, SalesTable } from "./ReportParts";

export function ReportView({
  report,
  expenseForm,
  expenseAction,
  loading = false,
}: {
  report: Report;
  expenseForm?: ReactNode;
  // Comandi per riga (es. annullamento), solo in bozza.
  expenseAction?: (expense: Expense) => ReactNode;
  loading?: boolean;
}) {
  return (
    <article
      className={loading ? "report is-loading" : "report"}
      data-status={report.status}
    >
      <ReportHeader report={report} />
      <div className="report-body">
        <Recap report={report} />
        <div>
          <div className="table-wrap">
            <SalesTable report={report} />
          </div>
          {(expenseForm || report.expenses.length > 0) && (
            <section className="expenses" aria-labelledby="uscite">
              <h2 id="uscite">Uscite di cassa</h2>
              {expenseForm}
              {report.expenses.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Ora</th>
                        <th scope="col">Causale</th>
                        <th scope="col">Note</th>
                        <th scope="col">Operatore</th>
                        <th scope="col" className="num">
                          Importo
                        </th>
                        {expenseAction && (
                          <th scope="col">
                            <span className="sr-only">Azioni</span>
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {report.expenses.map((e) => (
                        <tr
                          key={e.id}
                          className={e.cancelledAt ? "cancelled" : undefined}
                        >
                          <td>{timeOf(e.createdAt, report.timezone)}</td>
                          <td>
                            {e.reason}
                            {e.cancelledAt && (
                              <small>
                                annullata il{" "}
                                {dateTimeOf(e.cancelledAt, report.timezone)} ·
                                operatore {e.cancelledBy}
                              </small>
                            )}
                          </td>
                          <td>{e.note}</td>
                          <td>{e.operatorId}</td>
                          <td className="num">{euro(e.amountCents)}</td>
                          {expenseAction && (
                            <td className="row-action">
                              {!e.cancelledAt && expenseAction(e)}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      <PrintSheet report={report} />
    </article>
  );
}
