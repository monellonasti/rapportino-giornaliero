import { displayMetric, statusDetail, statusName, type Report } from "./report";

export { excel } from "./export/excel.server";
export { pdf } from "./export/pdf.server";

export const fileName = (report: Report, extension: "xlsx" | "pdf") =>
  `Rapportino_${report.date}_${report.status}.${extension}`;

export const emailSubject = (report: Report) =>
  `${report.title} – ${statusName(report).toUpperCase()} – ${report.shopName}`;

// Corpo dell'email: i numeri principali leggibili senza aprire gli allegati.
export function emailText(report: Report) {
  return [
    `${report.title} – ${report.shopName}`,
    `${statusName(report)} · ${statusDetail(report)}`,
    ...(report.alert ? [report.alert] : []),
    "",
    ...report.kpis.map((k) => `${k.label}: ${displayMetric(k)}`),
    "",
    "In allegato il rapportino completo in PDF ed Excel.",
  ].join("\n");
}
