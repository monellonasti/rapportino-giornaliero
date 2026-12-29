import { useEffect, useRef } from "react";
import { layoutFor, type Layout } from "../paper";
import type { Report } from "../report";
import { ExpenseList, Recap, ReportHeader, SalesTable } from "./ReportParts";

// Altezza utile in pixel CSS: A4 orizzontale meno i margini di @page in app/style.css (192 mm)
// e meno 4 mm di riserva, perché su carta il testo può andare a capo poco diversamente.
const PAGE_HEIGHT = (188 / 25.4) * 96;

function setLayout(sheet: HTMLElement, { scale, pad, below }: Layout) {
  sheet.style.setProperty("--scale", String(scale));
  sheet.style.setProperty("--pad", String(pad));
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
  return (
    <div className="sheet" ref={sheet}>
      <ReportHeader report={report} />
      <div className="report-body">
        <Recap report={report} />
        <div>
          <SalesTable report={report} />
          {/* Le uscite sono qui o nel riepilogo: lo decide setLayout. */}
          {report.expenses.length > 0 && <ExpenseList report={report} />}
        </div>
      </div>
    </div>
  );
}
