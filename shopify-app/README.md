# Rapportino Giornaliero — Shopify Admin App

Versione 1.2.0. App embedded React Router 7/TypeScript, Shopify App Bridge, PostgreSQL/Prisma. Lo script Python che produce lo stesso rapportino è nella cartella [`../python-script`](../python-script).

**Stato: installata sul primo negozio il 26 dicembre 2026.** Invio email e stampa definitiva sono ancora da attivare. La versione 1.0.0 passa da Remix a React Router 7 con il pacchetto ufficiale `@shopify/shopify-app-react-router`; l'audit delle dipendenze di produzione è pulito (vedi `SECURITY.md`). A ogni pull request GitHub Actions esegue test, build, migrazioni e test sul database PostgreSQL.

## Cosa contiene

- Accesso embedded con `authenticate.admin`, token exchange gestito dal SDK, sessioni online per rispettare i permessi dell'operatore e sessioni offline persistenti con refresh token. Route `/auth/*` e login Shopify; nessun token Admin nel browser.
- Scope `read_orders,read_products,read_locations`, configurazione app TOML e web TOML per Shopify CLI.
- Database PostgreSQL con migrazione versionata per sessioni, uscite ed esiti email. Adattatore `@prisma/adapter-pg`, compatibile anche con Node Windows ARM64 senza motore Prisma nativo per le query.
- Rapportino per data nel fuso del negozio; ordini/articoli paginati, confronto catalogo/prezzo vendita, sconti, riepilogo, pagamenti.
- Uscite con data, importo, causale, note e ID operatore ricavato dalla sessione; importi in centesimi, validazione e protezione dal doppio invio. Un'uscita del giorno ancora aperto si annulla dalla pagina («Annulla uscita», con conferma): resta registrata con operatore, data e ora dell'annullamento, appare barrata in pagina, PDF ed Excel e non conta più nei totali. Le uscite non si cancellano e dopo la stampa definitiva non si annullano più.
- Rapportino in bianco e nero con i soli dati: le vendite con numero, ora, canale, pagamento, una riga per articolo e il totale; accanto il riepilogo con vendite, pagamenti del giorno e cassa contanti. Pagina, stampa, PDF ed Excel prendono il contenuto dallo stesso punto (`app/paper.ts`) e mettono la giornata in un foglio A4 orizzontale. Non ci sono note di spiegazione: regole e limiti sono nella sezione 6. L'Excel aggiunge i fogli «Uscite» e «Pagamenti» quando ci sono dati; l'email ha entrambi gli allegati e i numeri principali nel testo. Nessun invio email automatico all'avvio.
- Stampa bozza e stampa definitiva (vedi sezione 5): la definitiva chiude il giorno, salva una copia non modificabile e la invia al gestore.
- Webhook firmati di disinstallazione e cambio scope: invalidano tutte le sessioni dello shop. Le uscite e i rapportini definitivi restano nel database per continuità contabile.

## 1. Prerequisiti e database

Node **22 LTS >=22.12** (anche Node 24 supportato), npm e PostgreSQL 16+ oppure Docker Desktop avviato. Il lockfile è incluso; usare `npm ci`.

```powershell
cd shopify-app
npm ci
Copy-Item .env.example .env
docker compose up -d db
```

Se hai un database PostgreSQL esistente, crea un database dedicato e imposta `DATABASE_URL`: Docker non è obbligatorio. Il volume `rapportino_db` conserva i dati tra i riavvii; non eseguire `docker compose down -v` se vuoi conservarli. Il compose è solo per sviluppo, non è un database pronto per internet.

## 2. Shopify Dev Dashboard e collegamento CLI

1. Accedi a [Shopify Dev Dashboard](https://dev.shopify.com/) con l'organizzazione che possiede/gestisce il negozio. Crea un'app dedicata **Rapportino Giornaliero DEV** e un development store per i test. Per lo store reale predisponi un'app distinta, con credenziali e database separati.
2. Dalla cartella esegui `npm run config:link` e seleziona l'app DEV. La CLI apre l'accesso Shopify nel browser. Non riutilizzare alla cieca il vecchio client Python.
3. Mantieni in `shopify.app.toml` `embedded = true`, gli scope richiesti, `use_legacy_install_flow = false`, le due sottoscrizioni webhook e API `2026-07`. `config:link` può riscrivere il file: esegui `npm run config:check` e ripristina eventuali sezioni mancanti prima di proseguire.
4. In `.env`: `SHOPIFY_API_KEY` = Client ID; `SHOPIFY_API_SECRET` = Client secret; `ALLOWED_SHOPS` = dominio esatto del development store (`nome.myshopify.com`). Non usare dominio personalizzato o URL completo. Puoi elencare più store autorizzati separati da virgole, tutti della stessa organizzazione/destinazione email.
5. Il TOML contiene solo il Client ID pubblico, mai il secret. `SHOPIFY_APP_URL` è l'origine HTTPS dell'app; in sviluppo viene fornita dal tunnel della CLI. Durante `npm run dev` la CLI aggiorna application URL e redirect sullo store di sviluppo. Lascia `automatically_update_urls_on_dev = true` solo nella configurazione DEV.
6. `SCOPES` nell'ambiente deve corrispondere al TOML. Per questa versione sono richiesti solo permessi di lettura, nessun `write_products`.

Il placeholder `replace-me.example.com` rende il template leggibile ma non rappresenta un endpoint funzionante. Va sostituito per avvio fuori dalla CLI/deploy. `npm run env:check` rifiuta i placeholder; in sviluppo eseguirlo con l'URL corrente del tunnel se vuoi verificare il file `.env` separatamente.

## 3. Avvio e installazione nel development store

```powershell
npm run setup
npm run dev -- --store nome-dev.myshopify.com
```

`setup` genera il client e applica `prisma migrate deploy`; la CLI lo esegue anche come `predev`, in modo idempotente. Usa il collegamento preview indicato dalla CLI, installa l'app e approva i permessi. Aprila da **Shopify Admin → App → Rapportino Giornaliero**. Non navigare direttamente agli endpoint API: richiedono il bearer token di App Bridge.

L'app usa `AppDistribution.SingleMerchant`: è destinata a una distribuzione personalizzata per questo commerciante, non a una pubblicazione App Store. Per installarla su uno store reale imposta la distribuzione personalizzata nell'interfaccia Shopify dell'app di produzione, seleziona il negozio e usa il link di installazione generato. Se il negozio appartiene a un'altra organizzazione o non è eleggibile, verifica le opzioni di distribuzione offerte da Shopify prima di cambiare questa architettura.

Il vecchio `client_credentials` del Python non viene usato dalla web app. L'embedded app usa session token App Bridge + token exchange del pacchetto ufficiale; non è necessario copiare manualmente access token o costruire URL OAuth a mano.

## 4. Variabili e email

| Variabile                                | Uso                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` | Client ID e secret dell'app corretta                                                                |
| `SHOPIFY_APP_URL`                        | Origine HTTPS pubblica, senza path                                                                  |
| `SCOPES`                                 | Scope coerenti con TOML                                                                             |
| `DATABASE_URL`                           | PostgreSQL dedicato; in produzione TLS e credenziali del secret manager                             |
| `ALLOWED_SHOPS`                          | Domini myshopify autorizzati, verificati dopo autenticazione                                        |
| `CASH_GATEWAYS`                          | Nomi esatti dei gateway contanti, default `cash,contanti`; confrontare con la tabella pagamenti POS |
| `EMAIL_ENABLED`                          | `false` per default                                                                                 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`  | Server SMTP; 465/true oppure 587/false con STARTTLS obbligatorio                                    |
| `SMTP_USER`, `SMTP_PASSWORD`             | Credenziali SMTP                                                                                    |
| `EMAIL_FROM`, `EMAIL_TO`                 | Indirizzi singoli validi, configurati sul server                                                    |
| `EMAIL_GESTORE`                          | Gestore che riceve la stampa definitiva; se vuoto si usa `EMAIL_TO`                                 |

L'utente non può impostare un destinatario arbitrario dall'interfaccia. Il pulsante email è attivo solo se la configurazione SMTP è completa. `sent` significa accettato dal server SMTP, non consegna certificata. Un errore dopo l'invio può risultare `uncertain`: verificare la casella e i log del provider prima di ripetere l'operazione. La stessa richiesta non è inviata due volte; ricaricare la pagina genera una nuova richiesta. Non è presente una coda con retry automatici.

## 5. Stampa bozza e stampa definitiva

- **Stampa bozza**: stampa di controllo in qualsiasi momento, con l'etichetta «BOZZA» in alto a destra e, se le pagine sono più di una, nel piè di pagina. Non chiude il giorno e non invia email.
- **Stampa definitiva**: dopo una conferma, il server rilegge i dati da Shopify e le uscite registrate, salva una copia del rapportino (tabella `ReportClosure`), la invia al gestore (`EMAIL_GESTORE`, altrimenti `EMAIL_TO`) con PDF ed Excel allegati e poi apre la stampa. È disponibile solo con l'email configurata e da una sessione operatore; l'operatore che chiude viene registrato.
- **Non modificabile**: dopo la chiusura pagina, stampa, export ed email usano sempre la copia salvata, anche se in Shopify cambiano i dati; le nuove uscite per quel giorno sono rifiutate. Un trigger PostgreSQL impedisce modifica e cancellazione della copia (resta aggiornabile solo l'esito dell'email). Il PDF definitivo è protetto da modifiche e i fogli Excel sono bloccati con password casuale non salvata.
- Chiusura e nuove uscite dello stesso giorno sono serializzate con un lock del database: una stampa definitiva non può includere a metà un'uscita registrata nello stesso istante. Due operatori che chiudono insieme producono una sola copia e una sola email.
- Se l'SMTP non conferma l'invio, il definitivo resta salvato e l'app segnala l'esito incerto con il pulsante «Reinvia al gestore»: verificare la casella prima di reinviare. «Ristampa definitiva» non invia altre email.
- Annullare una chiusura richiede un intervento amministrativo sul database; non è previsto dall'interfaccia.

## 6. Regole del report e limiti noti

- Valuta supportata **EUR**, tutte le sedi aggregate. `read_locations` è predisposto; il filtro per sede/cassa non è ancora implementato.
- La sezione vendite comprende ordini **creati** nella data scelta, escluse vendite test e ordini annullati. Nelle bozze i valori sono quelli restituiti da Shopify al momento della richiesta; dopo la stampa definitiva si usa sempre la copia salvata (sezione 5). Vendite e incassi non sono equivalenti (es. ordine non ancora pagato).
- Gli incassi comprendono solo transazioni `SUCCESS` di tipo `SALE`/`CAPTURE`; i rimborsi `SUCCESS` di tipo `REFUND` sono separati. Il filtro temporale usa `processedAt` nel fuso negozio, con fine giorno esclusiva. `AUTHORIZATION`, `VOID` e tentativi falliti non incrementano la cassa.
- Per trovare rimborsi su ordini precedenti, si leggono anche ordini aggiornati da inizio giornata in poi. Questo include ordini modificati dopo la data selezionata: le transazioni sono poi filtrate per il giorno. Il limite sincrono è 200 pagine per ricerca (1.000 ordini vendite / 600 ordini candidati ai movimenti), 100 transazioni per ordine e 100 pagine aggiuntive di articoli. Al raggiungimento del limite la generazione è bloccata, non produce un totale parziale.
- **Contanti attesi = incassi contanti − rimborsi contanti − uscite**. Non comprende fondo iniziale, versamenti, trasferimenti o riconciliazione della cassa fisica. Non è una chiusura fiscale certificata.
- Accesso Shopify standard limitato agli ordini degli ultimi 60 giorni. Anche un rimborso odierno su un ordine più vecchio può mancare. Per la completezza storica occorre approvazione `read_all_orders`, aggiornamento TOML/SCOPES e nuova autorizzazione. Se la data scelta è più vecchia di 60 giorni il rapportino mostra un avviso; un rimborso di oggi su un ordine più vecchio, invece, può mancare senza avviso.
- Il prezzo confronto è quello **attuale** del catalogo, non il prezzo storico alla vendita. In assenza del confronto si usa il prezzo venduto; gli omaggi restano a zero. Sconto confronto e sconti Shopify sono indicatori distinti. I totali di riga sono autorevoli; il prezzo unitario visualizzato è arrotondato ai centesimi.
- Le righe che in cassa portano il totale al prezzo del negozio contano negli importi ma non nel numero di articoli: la loro quantità resta vuota. Si riconoscono dal nome: «Articolo personalizzato» (quello che Shopify POS assegna da solo), «Differenza prezzo…» e «Arrotond…». Se una vendita contiene solo queste righe, contano come articolo venduto.
- Il PDF usa font standard occidentali: caratteri non supportati sono sostituiti da `?`. Il testo completo Unicode resta in Excel e anteprima. Per cataloghi multilingua aggiungere un font Unicode con licenza appropriata.
- Per le bozze esportazione ed email rigenerano i dati al momento della richiesta: nuovi ordini o nuove uscite possono cambiare i valori rispetto all'anteprima precedente. Per un giorno chiuso usano la copia definitiva.
- Ogni vendita mostra il metodo di pagamento registrato da Shopify sull'ordine (`paymentGatewayNames`, con etichette come Carta o Contanti; i gateway in `CASH_GATEWAYS` appaiono come «Contanti»).
- La riga «Totale» di ogni vendita è il totale dell'ordine Shopify, spedizione compresa, e il suo sconto comprende quello fatto sull'ordine (es. arrotondamenti in cassa), che i totali degli articoli escludono. Manca quando la vendita ha un solo articolo senza spedizione né sconto sull'ordine: il totale è quello dell'articolo, in grassetto. Eventuali differenze residue (tasse escluse, mance, sconti sulla spedizione) compaiono come «Altre voci». Totale merce e sconto confronto del riepilogo usano il subtotale Shopify (`subtotalPriceSet`), quindi con gli sconti sull'ordine e senza spedizione.
- PDF e stampa scelgono la misura più comoda con cui la giornata entra in un foglio A4 orizzontale: prima stringono le righe, poi riducono il testo fino a circa 6 punti (`app/paper.ts`). Se non basta, il dettaglio prosegue su altre pagine. Se il dispositivo stampa comunque in verticale, il riepilogo va sotto le vendite. L'Excel segue la stessa regola; nelle sue celle i numeri molto grandi si stringono e i testi molto lunghi vanno a capo.
- Stampa tramite dialogo browser, non stampa silenziosa. Anteprima, Excel e PDF riprendono la struttura del vecchio file Python ma non ne sono copie grafiche identiche.

## 7. Test automatici e collaudo Shopify

```powershell
npm run check
```

Genera il client Prisma e i tipi delle route, poi controlla TOML, TypeScript, test unitari e build: funziona anche su una copia appena scaricata, senza database. Gli stessi controlli, più migrazioni, `test:db`, `test:http` su PostgreSQL e `npm run audit:prod`, girano su GitHub Actions a ogni pull request (`.github/workflows/ci.yml`). I test verificano fuso/orario legale, pagamenti misti, rimborsi di ordini precedenti, duplicati, omaggi, limiti, limite di velocità Shopify (THROTTLED), uscite ripetute con dati uguali o diversi, invio email manuale, annullamento delle uscite, validazione ambiente, protezioni API/webhook ed esportazione Excel/PDF.

Per vedere il rapportino senza Shopify né database:

```powershell
npm run preview:report
```

Crea in `preview/` anteprima HTML, Excel e PDF con dati di esempio. Con `npm run preview:report -- --ordini 30` simula una giornata con molte vendite per controllare l'impaginazione su più pagine. L'HTML è statico: la misura automatica della stampa si vede solo nell'app.

Per il test reale PostgreSQL usa **solo un database di test dedicato** già migrato:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://utente:password@localhost:5432/rapportino_test?schema=public'
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm run setup
npm run test:db
```

Il test inserisce record sintetici con shop univoco, verifica persistenza delle sessioni dopo riconnessione, refresh token, validazione e idempotenza concorrente delle uscite, poi elimina soltanto i suoi record. Riapri il terminale prima di tornare al database normale per non riutilizzare le variabili di test.

Prima del rilascio, sul development store:

1. Installa e apri l'app dentro Admin; chiudi e riapri. Verifica che non vi siano loop di accesso. Riavvia il processo web: le sessioni e le uscite devono rimanere.
2. Usa un secondo operatore con permessi ridotti: accesso ordini deve rispettare le autorizzazioni Shopify. Tentare API senza token / con token alterato / shop contraffatto non deve mostrare dati.
3. Crea vendite normali del development store, anche POS se disponibile: contanti 40 + carta 60; rimborso contanti 10; uscita 5. Atteso contanti senza fondo **25 EUR**. Gli ordini marcati da Shopify `test=true` sono esclusi dal report.
4. Prova rimborso su ordine di un giorno precedente, annullamento, omaggio, giorno vuoto, uscita ripetuta, ordini con più di 20 articoli e più pagine. Confronta i gateway reali e le cifre con Shopify/POS.
5. Confronta anteprima/Excel/PDF/stampa e verifica data, note, importi e più pagine. Abilita SMTP su una casella di test e prova l'invio manuale una sola volta. Prova una stampa definitiva: il gestore deve ricevere PDF ed Excel, la pagina deve mostrare «Definitivo», le nuove uscite di quel giorno devono essere rifiutate e il PDF non deve essere modificabile.
6. Disinstalla: verifica eliminazione delle sessioni e conservazione delle uscite. Reinstalla e ricontrolla scope/riconciliazione. Un webhook senza HMAC valido deve essere rifiutato.

Le prove reali OAuth/installazione/POS/SMTP richiedono le tue configurazioni e non sono sostituite dai test locali. Vedi `TEST_RESULTS.md` per l'esito effettivamente ottenuto.

## 8. Deploy

`shopify app deploy` pubblica **configurazione e versioni Shopify**, non ospita il server React Router o il database. Servono un host Node/Docker con HTTPS stabile e PostgreSQL gestito.

1. Completa il collaudo su un development store. Crea app PROD separata e collega il suo Client ID. Non usare il dev tunnel come application URL permanente.
2. Crea il TOML di produzione con `npm run config:link:prod`: genera `shopify.app.production.toml`, che git ignora perché contiene l'ID e l'indirizzo dell'app di un negozio reale. Imposta `application_url` e `auth.redirect_urls` (`https://tuo-host/auth/callback`) e mantieni scope e webhook del template. Imposta `automatically_update_urls_on_dev = false`. Configura le stesse credenziali e origine nell'ambiente server. Non avviare `app dev` contro l'app PROD.
3. Provisiona PostgreSQL con TLS, backup/ripristino verificati, accesso di rete ristretto, cifratura a riposo e retention. Sessioni/access token sono dati sensibili: non esporre dump o log. Le uscite conservate dopo disinstallazione richiedono una procedura concordata di esportazione e cancellazione amministrativa.
4. Build: `npm ci`, `npm run db:generate`, `npm run build`. In alternativa `docker build -t rapportino .`. Non passare segreti in fase di build e non inserirli nell'immagine.
5. Esegui **una volta come release job** `npm run db:migrate` con `DATABASE_URL` di produzione (la versione 1.0.0 aggiunge la migrazione `202611020001_expense_cancellation`: va applicata prima di avviare il nuovo codice), poi avvia `npm start` con `NODE_ENV=production`, `PORT` dell'host e tutte le variabili server. Più istanze web devono condividere lo stesso database. Nessun SQLite o filesystem locale per sessioni.
6. Verifica `GET /healthz`: `200 ok` se il database è raggiungibile, `503` altrimenti. Configura timeout e rate limit sul proxy, incluso `/api/email`. Il processo non esegue invii automatici.
7. Da un checkout con le variabili PROD corrette, `npm run deploy`. Esegue controlli configurazione, ambiente, test, build e `npm run audit:prod` prima di contattare Shopify. L'audit fallisce su ogni segnalazione moderate o più grave che non sia tra le eccezioni motivate (con scadenza) in `scripts/audit-prod.mjs`: non aggiungere eccezioni senza valutarne la raggiungibilità.
8. Nella Dev Dashboard, in **Settings > Access requests**, richiedi l'accesso ai dati protetti dei clienti: senza, Shopify rifiuta la lettura degli ordini anche se l'app non usa nomi, email o indirizzi.
9. Una volta pubblicata la versione, installa sullo store tramite il link della distribuzione personalizzata e ripeti il test essenziale nell'Admin.

Su Railway i passi 4-6 si impostano sul servizio (i file `railway.json` non vengono più letti per i servizi nuovi): builder `DOCKERFILE`, pre-deploy command `npm run db:migrate`, healthcheck path `/healthz`. Se uno fallisce resta attiva la versione precedente. Servono un servizio PostgreSQL (`DATABASE_URL=${{Postgres.DATABASE_URL}}`), `PORT=3000` e le variabili della sezione 4; si pubblica con `railway up` da `shopify-app`. Il server parte solo quando la configurazione è completa, client secret compreso.

Per rollback conserva l'immagine precedente e un backup PostgreSQL verificato. Le migrazioni non si annullano automaticamente: verificare compatibilità schema prima di ripristinare codice precedente. Non fare `db push` o reset su produzione.

## Risoluzione problemi

- Login continuo: verificare Client ID coerente, URL tunnel/host, callback, allowlist, session table e App Bridge. Aprire dall'Admin; non copiare solo un URL iframe privo dei parametri Shopify.
- `403`: negozio fuori `ALLOWED_SHOPS`, token/permessi operatore non validi o origine API diversa da `SHOPIFY_APP_URL`.
- Errore DB: verificare servizio, URL, TLS e `npm run setup`. Sul PC ARM64 la query usa l'adattatore JS; non ripristinare il vecchio engine nativo.
- Report indisponibile: permessi insufficienti, valuta diversa da EUR, data errata, soglie superate, errore GraphQL. Se Shopify limita le richieste (THROTTLED) l'app attende il tempo indicato da Shopify e riprova fino a 4 volte; gli errori 429/503 sono ritentati dal client ufficiale. Nessun report parziale viene presentato come completo.
- Log: gli errori imprevisti sono scritti sul log del server (`console.error`) con il contesto, ad esempio `[api/close email]` o `[app/rapportino]`; al browser arriva solo un messaggio generico. Data non valida, valuta e limiti superati sono mostrati all'operatore con il motivo.
- Dati mancanti oltre 60 giorni: vedere `read_all_orders`, non cambiare la data per aggirare i permessi.

## Riferimenti ufficiali

- [Configurazione Shopify CLI](https://shopify.dev/docs/apps/build/cli-for-apps/app-configuration)
- [Pacchetto Shopify per React Router](https://github.com/Shopify/shopify-app-js/tree/main/packages/apps/shopify-app-react-router)
- [Template ufficiale Shopify per React Router](https://github.com/Shopify/shopify-app-template-react-router)
- [Ordini e accesso storico](https://shopify.dev/docs/api/admin-graphql/latest/objects/Order)

L'implementazione segue il template ufficiale Shopify per React Router 7 (React Router 7.18, `@shopify/shopify-app-react-router` 3.0) ma non eredita una garanzia di sicurezza o di compatibilità futura. React Router 8 è uscito, ma il pacchetto Shopify supporta ancora la 7: aggiornare quando lo supporterà.
