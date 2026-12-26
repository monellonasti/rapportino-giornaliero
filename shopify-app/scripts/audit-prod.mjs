// Audit delle dipendenze di produzione: fallisce su ogni segnalazione moderate o più grave,
// tranne quelle accettate qui sotto con motivo e scadenza. A scadenza raggiunta va rivista.
import { execSync } from "node:child_process";

// Formato: "GHSA-xxxx-xxxx-xxxx": { until: "AAAA-MM-GG", reason: "perché non è raggiungibile" }
const ACCEPTED = {};
const LEVELS = ["moderate", "high", "critical"];

let output;
try {
  output = execSync("npm audit --omit=dev --json", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
} catch (error) {
  // npm audit esce con codice 1 quando trova segnalazioni: il JSON è comunque su stdout.
  output = error.stdout;
}
const report = JSON.parse(output || "{}");
// Senza un rapporto completo (rete o registro non raggiungibili) l'audit non è superato.
if (!report.metadata?.vulnerabilities) {
  console.error(
    `Audit non eseguito: ${report.message ?? report.error?.summary ?? "nessuna risposta da npm"}`,
  );
  process.exit(1);
}
const today = new Date().toISOString().slice(0, 10);
const open = new Map();
const accepted = new Map();
for (const vulnerability of Object.values(report.vulnerabilities ?? {})) {
  for (const via of vulnerability.via) {
    if (typeof via !== "object" || !LEVELS.includes(via.severity)) continue;
    const id = via.url.split("/").pop();
    const exception = ACCEPTED[id];
    if (exception && today <= exception.until) accepted.set(id, exception);
    else
      open.set(
        id,
        `${via.severity} ${via.name}: ${via.title} (${via.url})${exception ? ` - eccezione scaduta il ${exception.until}` : ""}`,
      );
  }
}
for (const [id, { until, reason }] of accepted)
  console.log(`Accettata ${id} fino al ${until}: ${reason}`);
if (open.size) {
  console.error(`Segnalazioni da risolvere (${open.size}):`);
  for (const line of open.values()) console.error(`- ${line}`);
  process.exit(1);
}
console.log("Audit di produzione: nessuna segnalazione aperta.");
