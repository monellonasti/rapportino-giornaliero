# Sicurezza e dipendenze

Aggiornato il 26 dicembre 2026, versione 1.0.0.

## Stato delle dipendenze

`npm audit --omit=dev`: **0 vulnerabilità** al 26 dicembre 2026.

- Migrazione da Remix 2 a React Router 7.18.5 con `@shopify/shopify-app-react-router` 3.0.2: risolte le 9 segnalazioni di Remix (`turbo-stream` 2.x e React Router 6.x: GHSA-rxv8-25v2-qmq8, GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg).
- Segnalazioni comparse in autunno e corrette: `nodemailer` 10.3.1, `zod` 4.6.7, `qs` 6.17.1 (override), `body-parser` 1.20.9, `source-map-js` 1.2.2, `vite` 6.4.5. `@react-router/fs-routes` è una dipendenza di sviluppo: serve solo alla build.
- Segnalazioni di dicembre 2026, corrette con override: `effect` 3.22.6 (GHSA-7589-6fvf-x4pw, usato dalla CLI di Prisma) e `unzipper` 0.12.5 (GHSA-2756-j7rr-9464, usato da `exceljs` solo per leggere file .xlsx: l'app li scrive e basta).
- `npm run audit:prod` (`scripts/audit-prod.mjs`) fallisce su ogni segnalazione moderate o più grave nelle dipendenze di produzione. Può accettare eccezioni solo con motivo e scadenza; oggi non ce ne sono. Gira in `release:check`, prima del deploy, e su GitHub Actions a ogni pull request.

## Controlli implementati

Autenticazione SDK per ogni loader/API sensibile, bearer e Origin per le mutazioni, allowlist shop, scope di lettura, sessioni online per operatore, isolamento dati per shop ricavato dalla sessione (anche per l'annullamento delle uscite), webhook verificati, assenza di secret nel client, destinatario email fisso, idempotenza uscite/email, importi in centesimi, rapportini definitivi immutabili per trigger PostgreSQL. L'idempotenza email non garantisce exactly-once quando SMTP ha un esito incerto; non ritentare alla cieca.

## Destinazione

App privata per singolo commerciante. Non pronta per App Store pubblico: prima di una distribuzione pubblica occorrono flussi privacy/compliance, retention/cancellazione documentate e revisione completa. Non è implementata una chiusura fiscale o riconciliazione POS certificata.
