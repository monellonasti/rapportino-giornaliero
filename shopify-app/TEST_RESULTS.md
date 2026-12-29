# Verifiche — 27 settembre 2026

Ambiente: Windows ARM64, Node 24.15, npm 11.12. Database temporaneo PostgreSQL 18.4 eseguito localmente su loopback tramite binario x64; nessun accesso al database del negozio.

| Verifica | Risultato |
|---|---|
| TOML: embedded, scope, callback, webhook/versione coerenti | PASS; Client ID e URL sono placeholder da configurare |
| TypeScript | PASS |
| Test unitari e integrazione simulata | 17 PASS: calcoli, ambiente, auth/API, webhook, export, paginazione |
| Build client e server Remix | PASS |
| Migrazione PostgreSQL iniziale | PASS; seconda esecuzione senza migrazioni pendenti |
| Session storage reale, chiusura/riapertura client DB e refresh token | PASS |
| Uscite: importo, shop, doppio invio concorrente, validazione | PASS su PostgreSQL |
| Handler HTTP reali del build eseguiti in memoria | PASS: health 200, redirect login, pagina login, API senza bearer 401, JWT non valido 401, webhook HMAC non valido rifiutato |
| Generazione e riapertura XLSX | PASS; note interpretate come testo, non formule |
| Generazione PDF | PASS struttura header/EOF; verifica visiva multipagina da completare |
| Audit dipendenze runtime | BLOCCO: 7 high / 2 moderate (9 pacchetti), nessun critical |
| OAuth reale, installazione/reinstallazione su store, permessi staff, POS, SMTP e stampa fisica | NON ESEGUITI; richiedono development store/servizi configurati |
| Deploy e immagine Docker | NON ESEGUITI |

Il test HTTP usa il request handler di produzione in memoria: non certifica HTTPS, reverse proxy, navigazione iframe o interazione browser. I test unitari dei webhook simulano anche il caso autenticato; il test HTTP verifica il rigetto della firma invalida con il vero SDK. Non sono stati generati token Shopify reali né inviate email.

Il runtime Prisma inizialmente falliva su ARM64 con engine nativo; la versione finale usa l'adattatore PostgreSQL JavaScript e passa il test DB. I limiti funzionali (EUR, tutte le sedi, ordini storici, contanti senza fondo, caratteri PDF) sono elencati nel README.

Comandi ripetibili: `npm ci`, `npm run setup` con DB di test, `npm run check`, `npm run test:db`, `npm run test:http` con `TEST_DATABASE_URL`. Non copiare credenziali reali nei test. L'audit viene riprodotto con `npm audit --omit=dev`; leggere `SECURITY.md` prima di un rilascio.

## Aggiornamento 28 settembre 2026 — nuovo layout, stampa bozza e definitiva

| Verifica | Risultato |
|---|---|
| `npm run check`: TOML, TypeScript, 32 test, build | PASS |
| Chiusura definitiva con database e SMTP simulati: copia servita al posto dei dati ricalcolati, una sola copia anche con due operatori, lock sulle uscite, email al gestore solo alla chiusura, esito incerto e reinvio | PASS (test unitari) |
| Excel/PDF definitivi protetti (fogli bloccati, PDF con permessi senza modifica), bozze libere e con filigrana | PASS (test unitari e verifica visiva) |
| Anteprima web desktop e mobile (390 px), stampa browser A4 orizzontale di bozza e definitivo, con dati di esempio (`npm run preview:report`) | PASS verifica visiva |
| Excel aperto con LibreOffice: A4 orizzontale, blocchi ordine e riepilogo non spezzati | PASS verifica visiva |
| PDF multipagina: ordini brevi interi, ordine da 45 righe con intestazioni ripetute | PASS verifica visiva |
| Campi `paymentGatewayNames` e `subtotalPriceSet` aggiunti alla query ordini | Validati sullo schema Admin API 2026-07; non provati su uno store reale |
| Migrazione `202609280001_report_closure` (tabella e trigger di immutabilità) e `npm run test:db` esteso alle chiusure | NON ESEGUITI: nessun PostgreSQL disponibile in questa sessione; SQL della tabella generato da Prisma, trigger scritto a mano |

Non rieseguiti in questo aggiornamento: test HTTP, audit dipendenze, prove su development store e invio reale al gestore.

## Audit del 29 settembre 2026

Copia appena scaricata dalla repository, Windows, Node 24.15, Python 3.14. Nessun accesso allo store, nessuna email o stampa reale.

| Verifica | Risultato |
|---|---|
| `npm ci` + `npm run check` su copia nuova, prima delle correzioni | FALLIVA: typecheck senza client Prisma generato (5 errori). Ora `check` esegue `db:generate` |
| `npm run check`: Prisma, TOML, TypeScript, 43 test (9 file), build | PASS |
| Prettier su `app/` e `tests/` | PASS |
| Limite di velocità Shopify (THROTTLED): attesa calcolata, nuovo tentativo, rinuncia dopo 4 tentativi | PASS (test unitari; senza la correzione 3 test su 4 falliscono) |
| Uscite ripetute: stessi dati senza doppioni, dati diversi rifiutati (409), importi non validi con messaggio (422) | PASS (test unitari) |
| Invio email manuale: esito registrato, SMTP non confermato (502, esito incerto), richiesta ripetuta (409) | PASS (test unitari) |
| Pagina reale `app._index.tsx` in Chrome headless con Remix, App Bridge e rete simulati: secondo invio email, focus ed Esc nella conferma, importo non valido, ripetizione uscite, chiusura e stampa unica, nessuna stampa inattesa | PASS 11/11 (sulla versione precedente 4 controlli falliscono) |
| Handler HTTP della build di produzione in memoria senza database: salute 503, redirect, login con `lang="it"`, API 401, origine estranea 403, webhook con firma falsa rifiutato | PASS |
| Script Python: 10 test (calcolo, client Shopify, stampa definitiva) | PASS (5 falliscono senza le correzioni) |
| Query dello script (ordini con `pageInfo` sulle righe e righe oltre le prime 100) | Valide sullo schema Admin API 2026-07 (validatore Shopify) |
| `npm audit --omit=dev` | Invariato: 9 pacchetti (7 high, 2 moderate); nessuna correzione compatibile, solo migrazione a React Router 7 |
| Migrazioni, trigger, `test:db` e `test:http` su PostgreSQL | NON ESEGUITI: nessun PostgreSQL o Docker attivo su questa macchina |

## Versione finale 1.0.0, 2 novembre 2026

Annullamento delle uscite, migrazione a React Router 7, aggiornamento delle dipendenze segnalate e controlli automatici su GitHub Actions.

| Verifica | Risultato |
|---|---|
| GitHub Actions su PostgreSQL 16: migrazioni (tabelle e trigger di immutabilità), `test:db`, `test:http` | PASS: prima esecuzione delle migrazioni e dei test sul database reale |
| `npm run check`: Prisma, tipi delle route, TOML, TypeScript, 50 test (10 file), build React Router | PASS |
| `npm run audit:prod` | PASS: nessuna segnalazione aperta |
| Prettier su `app/`, `scripts/`, `tests/` | PASS |
| Pagina reale `app._index.tsx` in Chrome headless con React Router, App Bridge e rete simulati: email, conferma della definitiva, uscite, annullamento in due passi con focus su «No», riga barrata con operatore e ora, conteggio senza annullate, stampa unica, nessuna stampa inattesa, nessuno scorrimento orizzontale a 390 px | PASS 17/17 |
| Handler HTTP della build di produzione in memoria senza database | PASS: salute 503, redirect, login con `lang="it"`, API 401 (anche annullamento), origine estranea 403, webhook con firma falsa rifiutato. Questo controllo ha trovato un errore di avvio (`isEmbeddedApp` non più supportato dal pacchetto Shopify per React Router), corretto prima del rilascio |
| Script Python: 10 test, anche su Linux (Python 3.12, GitHub Actions) | PASS (la pulizia dei test non toglie più i permessi alle cartelle su Linux) |
| Store, invio email e stampa reali con la nuova versione | Store: verificato il 26 dicembre 2026 (sotto). Email e stampa: DA FARE |

### Ripetizione del 26 dicembre 2026, prima dell'installazione su uno store

| Verifica | Risultato |
|---|---|
| Audit: due segnalazioni high uscite dopo novembre (`effect`, `unzipper`) | CORRETTE con override; `npm audit --omit=dev` riporta 0 vulnerabilità |
| Typecheck, 50 test, build, configurazione, Prettier; 10 test dello script Python | PASS |
| Immagine Docker: build, migrazioni e avvio con PostgreSQL 16 | In GitHub Actions a ogni pull request (job «Immagine di produzione») |

### Installazione sul primo negozio, 26 dicembre 2026

| Verifica | Risultato |
|---|---|
| Migrazioni e avvio in produzione (PostgreSQL 18, immagine Docker), `/healthz` | PASS |
| Server pubblico: API senza accesso 401, origine estranea 403, webhook con firma falsa 401 | PASS |
| Installazione dall'Admin con i soli permessi di lettura; apertura incorporata e cambio data | PASS |
| Bozza di una giornata reale confrontata con i report Shopify: numero di vendite, imponibile, IVA, totale | PASS: coincidono |
| Righe della cassa che portano al prezzo del negozio («Arrotondamento», «Articolo personalizzato», «Differenza prezzo») contate come articoli | CORRETTO: contano negli importi, non negli articoli |
| Invio email, stampa definitiva, stampa su carta | DA FARE |

### PDF e stampa in una pagina, 27 dicembre 2026

| Verifica | Risultato |
|---|---|
| Typecheck, 60 test (11 file), build, Prettier, `npm audit --omit=dev` | PASS |
| PDF: una pagina per giornata vuota, normale, molto piena (14 vendite, 30 righe) e con otto uscite, in bozza e definitiva | PASS (test unitari) |
| PDF oltre una pagina (30 vendite): ogni vendita e ogni uscita compare una volta sola | PASS (test unitari) |
| Stampa dalla pagina con Chrome (componente reale e CSS della build): stesse giornate, un foglio A4 orizzontale | PASS |
| 48 giornate inventate a caso, da 0 a 24 vendite, con nomi, note e metodi di pagamento molto lunghi: nessun testo sovrapposto o fuori dai margini, nessuna vendita mancante in PDF e stampa | PASS |
| Stampa con dispositivo che impone il foglio verticale | PASS: riepilogo sotto le vendite |
| Stampa su carta | DA FARE |

### Rapportino in bianco e nero, 29 dicembre 2026 (versioni 1.2.0 e 1.2.1)

Via i colori, i riquadri degli indicatori, le note e i testi di spiegazione. Nessun numero del riepilogo è stato tolto.

| Verifica | Risultato |
|---|---|
| Typecheck, 67 test (11 file), build, configurazione, `npm run audit:prod`; 18 test dello script Python | PASS |
| Pagina, stampa, PDF ed Excel: stessi dati, nessun testo in più; su carta solo nero e bianco; nel CSS nessun colore, tranne errori e avvisi | PASS (test unitari). Quattro errori inseriti apposta fanno fallire i quattro test corrispondenti |
| 48 giornate inventate a caso, da 0 a 24 vendite, con testi e importi molto lunghi, in PDF e stampa da Chrome: nessun carattere perso o in più, sovrapposto o fuori dai margini | PASS |
| Fogli aperti e stampati con Microsoft Excel: un foglio fino a 14 vendite e 30 righe; con 42 vendite tre fogli, nessuna vendita spezzata, titoli ripetuti | PASS. Trovati e corretti qui: numeri grandi mostrati come «####», testi lunghi illeggibili, una vendita divisa tra due pagine |
| 60 giornate inventate a caso con lo script Python: vendite tutte presenti e intere | PASS |
| Pagina reale `app._index.tsx` in Chrome headless con React Router, App Bridge e rete simulati: email, conferma della definitiva, uscite e annullamento, stampa unica, 390 px | PASS 17/17 |
| Pagina a otto larghezze tra 390 e 1440 px, comprese quelle dell'Admin con e senza Sidekick: riepilogo affiancato o su due colonne, nessuna voce a capo | PASS dalla 1.2.1. Nella 1.2.0 con Sidekick aperto la cassa finiva sotto le vendite e lasciava un vuoto |
| Rapportini chiusi con la versione 1.1.0, aperti con questa: pagina, PDF ed Excel di nove giornate | PASS |
| Stampa su carta | DA FARE |
