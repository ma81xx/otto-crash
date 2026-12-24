# OTTO — Crash Circuit

Un gioco di guida 3D da browser: **otto carrozzerie selezionabili** (dalla supercar alla GT3, dalla berlina sportiva alla 4x4 squadrata), **tre tracciati** — il circuito a otto con **incrocio centrale a raso**, il **GP Vallata**, 1,2 km con salite, discese, tornante ed esse, e il **Rally Alta Valle**, sterrato di montagna con polvere, tornanti e saliscendi — gare contro cinque rivali guidate dall'IA (8 giri sull'otto, 5 sul GP, 4 sul rally), **tre condizioni meteo** (sole, notte, pioggia), **carrozzeria deformabile in tempo reale**, **pannelli e vetri che si staccano** e una **regia slow-motion dinamica**.

![Stack](https://img.shields.io/badge/Three.js-0.187-black) ![Fisica](https://img.shields.io/badge/Rapier3D-0.21-orange) ![Build](https://img.shields.io/badge/Vite-8-blue)

![Menu principale](docs/screenshots/menu.png)

| Incidente con regia orbitale | Incrocio centrale del crash derby |
| --- | --- |
| ![Crash orbitale](docs/screenshots/crash-orbit.png) | ![Incrocio centrale](docs/screenshots/intersection.png) |

## Avvio

Requisiti: Node.js 22+ e Yarn (o npm/pnpm).

```bash
yarn install
yarn dev          # http://localhost:5173
yarn build        # build di produzione in dist/
yarn preview      # anteprima della build
yarn test         # test unitari (Vitest)
```

Apri il gioco su desktop (Chrome, Edge, Firefox o Safari recenti) con tastiera, oppure su smartphone Android in orizzontale con i comandi touch. La qualità predefinita è **Prestazioni**; puoi passare ad **Alta** dal menu e la scelta viene ricordata.

OTTO è anche una **PWA installabile**: quando il browser lo consente compare **INSTALLA APP** nel menu; in alternativa usa l’installazione dalla barra del browser. Avviata come app parte in schermo intero, in orizzontale, e dopo il primo caricamento funziona anche **offline**. Ogni nuova build viene rilevata e applicata automaticamente: la pagina si ricarica da sola quando il service worker aggiornato prende il controllo, anche nella PWA installata al ritorno in primo piano o al ritorno online. Le funzioni PWA richiedono HTTPS (oppure `localhost`).

### Deploy e anteprime delle branch

- Un push su **`master`** pubblica la produzione su GitHub Pages (`.github/workflows/deploy.yml`).
- Un push su qualsiasi altra branch pubblica automaticamente un’**anteprima separata** in `/preview/<slug>/`, per esempio `feat/tracciati-multipli` diventa `/preview/feat-tracciati-multipli/` (`.github/workflows/preview.yml`). Lo slug è la branch in minuscolo con i caratteri non alfanumerici sostituiti da `-`.
- Il workflow delle anteprime salva la build nella branch tecnica **`preview-assets`** (un solo commit fotografia, gestito da GitHub Actions: non va modificata a mano). Il deploy di Pages parte solo dal contesto di `master` tramite `workflow_run`, quindi rispetta la protezione dell’environment `github-pages`.
- Eliminando la branch, la relativa anteprima viene rimossa. Le PR provenienti da fork non pubblicano anteprime sul repository principale.
- Ogni anteprima è un sito statico completo e isolato: la cache del service worker include il percorso dello scope, così produzione e anteprime non si cancellano le cache a vicenda.
- Per pubblicare subito una branch senza aspettare un push si può lanciare manualmente **Anteprime branch** dalle Actions.

## Comandi

| Azione | Tastiera | Touch (Android) |
| --- | --- | --- |
| Accelerare | `W` o freccia su | tieni premuto `GAS` |
| Frenare / retromarcia | `S` o freccia giù | tieni premuto `FRENO` |
| Sterzare | `A` / `D` oppure frecce sinistra / destra | `SINISTRA` / `DESTRA` |
| Freno a mano | `Spazio` | — (solo tastiera) |
| Cambiare telecamera | `C` (Inseguimento → Ravvicinata → Panoramica) | `CAMERA` |
| Recuperare l'auto in pista | `R` | `RECUPERA` |
| Pausa / riprendi | `P` o `Esc` | `PAUSA` / `RIPRENDI` |
| Schermo intero | `F` o pulsante `SCHERMO INTERO` | `SCHERMO INTERO` in menu o pausa |
| Rallentatore incidenti on/off | pulsante `RALLENTATORE` in menu o pausa | pulsante `RALLENTATORE` in menu o pausa |
| Scegliere il meteo | pulsanti `METEO`: `SOLE`, `NOTTE`, `PIOGGIA` in menu o pausa | stessi pulsanti in menu o pausa |
| Scegliere l'auto | pulsanti `AUTO` in menu o pausa | stessi pulsanti in menu o pausa (striscia scorrevole) |
| Guardare l'auto | — | trascina in un'area libera da controlli (torna in inseguimento al rilascio) |
| Audio on/off | `M` o pulsante nel menu | pulsante nel menu o in pausa |
| Avviare / riprendere | `Invio` | tocca il pulsante |
| Nuova gara (a fine gara) | `Invio` o `NUOVA GARA` | tocca `NUOVA GARA` |

I comandi touch sono **multi-dito**: puoi tenere premuti gas, freno e sterzo insieme; il freno a mano resta solo da tastiera (`Spazio`). Trascinando il dito in un'area libera dello schermo (non sui pulsanti) puoi ruotare la visuale attorno all'auto, anche mentre guidi con un altro dito; al rilascio la camera resta per 3 secondi sulla visuale scelta e poi torna dolcemente in inseguimento. Su Android il gioco è pensato per l'orizzontale: in verticale compare l'invito a ruotare il telefono e la sessione va in pausa. Per collaudare l'interfaccia touch da desktop aggiungi `?touch=1` all'URL (oppure `?touch=0` per disattivarla).

## Cosa c'è nel gioco

- **Circuito ad otto** generato proceduralmente: anello a lemniscata piatto con **incrocio centrale a raso**, barriere e cordoli aperti sull'incrocio, asfalto di raccordo, vie di fuga, guardrail, gantry di partenza, tribuna con pubblico, torri faro, alberi e colline.
- **Meteo selezionabile** da menu e pausa (`otto.weather.v1`, default `SOLE`). **Sole** è il tramonto originale con i fari spenti; **Notte** aggiunge cielo stellato, luce lunare, fari accesi su tutte le auto con una proiezione a ventaglio ancorata all'asfalto che parte dal paraurti e sfuma in lontananza (resta accesa anche in frenata), lampioni fuori dal percorso e torri faro illuminate; **Pioggia** schiarisce il cielo in una foschia fredda, bagna asfalto, cordoli e guardrail (riflessi, pozze con increspature), fa cadere una pioggia animata in GPU, solleva spruzzi dalle ruote in movimento e aggiunge un velo bagnato ai bordi dello schermo dietro l'HUD, senza blur né oscuramento del centro. Anche il sottofondo audio della pioggia è sintetizzato.
  - Per non pesare sulle prestazioni non ci sono luci dinamiche extra: fari, lampioni e torri usano materiali emissivi, aloni additivi e mesh istanziate; la pioggia è un unico `LineSegments` animato nel vertex shader (480 gocce in `Prestazioni`, 900 in `Alta`) e gli spruzzi hanno un tetto di 140/220 particelle. Il velo bagnato è un overlay CSS statico senza `backdrop-filter`.
- **Otto modelli di auto selezionabili** (preferenza salvata in `otto.car.v1`): il selettore `AUTO` in menu e pausa cambia subito la carrozzeria del giocatore e l'anteprima nel menu. Il catalogo in `car-models.ts` comprende:
  - **STRADALE** — la supercar originale a motore centrale, rosso corsa;
  - **GT3 CORSA** — coupé da competizione bianca a strisce, con roll-bar, presa sul tetto, splitter e alettone maggiorato;
  - **TORO V12** — supercar a cuneo verde lime, linee tese, fari a Y, prese laterali e coda alta in carbonio;
  - **ROSSA GT** — supercar rossa morbida e muscolosa, con fiancate scavate, doppi fanali tondi e scarichi centrali;
  - **M-SPORT** — berlina sportiva blu con doppio rene, tetto in carbonio, gill laterali, quattro scarichi e spoiler sul baule;
  - **PANDA 4X4** — utilitaria bianca alta e squadrata, con barre sul tetto, plastica nera, fari tondi e tre finestrini laterali;
  - **TARGA GT** — supercar argento a goccia, con tettuccio scuro, passaruota generosi, cofano motore a lamelle e scarichi alti;
  - **GELÄNDE** — SUV di lusso squadrato verde scuro, con griglia a tre barre, cerchi passaruota, pedane, barre sul tetto e ruota di scorta sul portellone.
  Tutte le carrozzerie sono procedurali, hanno gli stessi pannelli deformabili, vetri frangibili e parti staccabili (fari, fanali, specchietti e un pezzo caratteristico: alettone, spoiler o ruota di scorta) e condividono telaio fisico, collisioni e prestazioni. Le rivali usano cinque carrozzerie diverse (M-SPORT, TORO V12, PANDA 4X4, ROSSA GT, TARGA GT) con i propri colori.
- **Crash derby su 8 giri**: cinque auto rivali con fisica completa, colori e **profili di guida distinti** girano in autonomia. Il pilota automatico calcola la traiettoria con offset personale più un taglio dell'interno basato sulla curvatura con segno, e la velocità con una vera frenata cinematica (`v = √(v_curva² + 2·a_frenata·distanza)`): **BLU** è equilibrata, **GIALLA** stacca tardi, **VERDE** è prudente, **VIOLA** taglia di più le curve, **BIANCA** è pulita e decisa sul freno. Giocatore e rivali partono insieme da una **griglia a due colonne**; alla partenza il semaforo sul gantry e l'overlay **3-2-1-VIA!** tengono le auto bloccate: cronometro, giri e IA partono solo al verde (i bip sono sintetizzati). Le auto si scontrano fisicamente tra loro, con danni, detriti e punteggio/regia per gli urti del giocatore. Sopra ogni rivale compaiono **posizione in gara** e una **piccola barra di integrità**; la classifica live è nel timer (`POS x/6`). Con integrità ridotta calano potenza e velocità massima (circa il 77% a metà integrità) e anche le rivali rallentano i propri obiettivi di velocità; quando l'integrità scende a zero l'auto è distrutta: motore spento e freni bloccati, non può più guidare né essere recuperata. La gara termina quando la prima auto completa i giri previsti dal tracciato (**8** sull'otto, **5** sul GP), con schermata di risultato e pulsante **NUOVA GARA**.
- **Auto procedurali** (nessun modello esterno): ogni carrozzeria è costruita da superfici parametriche e primitive (pannelli separati, abitacolo, motore, cerchi con numero di razze e colore dedicati, fari e fanali emissivi, vernice clearcoat con riflessi generati dal cielo). Lo stile di ogni modello vive in `car-variants.ts`; le parti statiche restano unite per materiale per contenere le draw call.
- **Guida**: fisica Rapier a 120 Hz, trazione integrale a prevalenza posteriore, sospensioni a ray-cast, freno a mano che riduce l'aderenza posteriore, deportanza e resistenza aerodinamica, limitatore di velocità, danni al motore che riducono la potenza e fumano. L'acceleratore risponde subito (circa il 97% in 100 ms, sia da tastiera sia da touch).
- **Cronometraggio**: quattro checkpoint in ordine, giri cronometrati, miglior giro salvato in `localStorage`, settori, punteggio danni e integrità dell'auto.
- **Incidenti**:
  - gli urti contro muri, piloni e altre auto vengono accumulati in "raffiche" di contatto e trasformati in delta-v equivalenti;
  - gli urti radenti contro i muretti (sotto ~15°) non inchiodano l'auto: la fanno strisciare lungo il muretto con rallentamento progressivo e yaw stabile, continuando a generare scintille, rumore e danni;
  - la lamiera si ammacca in modo **permanente**: campo di spostamento locale con profilo `(1 - (d/R)²)²`, limite di schiacciamento per vertice, ricalcolo delle normali e graffi procedurali nello shader;
  - paraurti, cofano, parafanghi, portiere, fiancate, copertura motore, fari, fanali, specchietti e alettone possono staccarsi e diventare **corpi rigidi autonomi** (collider convesso della geometria deformata);
  - parabrezza, lunotto e vetri laterali si frantumano in **schegge fisiche** con collider, scia di detriti e suono sintetizzato;
  - scintille, fumo, polvere, lampi di luce, shake, segni di gomma e fumo dal vano motore danneggiato.
- **Regia cinematografica**:
  - il rallentatore può essere disattivato dalle impostazioni (`RALLENTATORE ON/OFF`, preferenza salvata) e spegne subito un’eventuale regia in corso;
  - quando attivo usa soglie selettive: non scatta sotto 3.1, tra 3.1 e 3.6 serve un distacco o un vetro rotto, oltre 3.6 scatta anche senza detriti; il cooldown dopo ogni regia è di 3.2 s;
  - `timeScale` della fisica scende al 16% mentre la telecamera continua a muoversi in tempo reale;
  - quattro inquadrature procedurali — **Orbitale**, **Bordo pista**, **Carrellata**, **Dettaglio** — scelte in base a zona d'impatto e gravità, sempre dal lato del danno;
  - letterbox, didascalia con velocità dell'urto e nome della regia, aberrazione cromatica e vignettatura nel post-processing.
- **Audio interamente sintetizzato** con Web Audio: motore (armoniche + filtro + distorsione), vento, stridio pneumatici, impatti, vetri, detriti e transizioni del rallentatore.
- **Due profili grafici**: `Prestazioni` (predefinito: niente post-processing, ombre disattivate, risoluzione adattiva) e `Alta` (ombre, bloom, post-processing, DPR fino a 1.75 con budget di pixel).
- **Ottimizzazioni per Android modesti**: parti statiche delle auto unite per materiale e cerchi in un'unica mesh (36 mesh per auto invece di circa 80), niente MSAA su touch o sotto 6 core/4 GB, nessun `backdrop-filter` su HUD e comandi touch, HUD aggiornato a 20 Hz, tetti detriti ridotti in `Prestazioni` (54 schegge / 84 corpi), risoluzione iniziale 0.65×/0.8×/0.85× e dinamica tra 0.6× e 1×; la simulazione resta in tempo reale fino a circa 15 fps e i comandi restano lontani dai bordi gesture di Android.
- **HUD essenziale**: un unico indicatore circolare con contagiri (scala 800–8000 giri/min, zona rossa oltre 6800), velocità digitale e marcia, più il piccolo valore giri/min. Timer compatto in alto a sinistra, pannello unico danni/integrità in alto a destra e minimappa in sovraimpressione con tracciato, linea di partenza, rivali e freccia del giocatore; niente pannello telemetria né suggerimenti tastiera in HUD. Su touch l'indicatore è in alto al centro e la minimappa sotto il timer, su desktop l'indicatore è in basso a sinistra e la minimappa sotto il pannello danni.
- **PWA e schermo intero**: manifest installabile con icone normali e maskable, service worker con precache dei bundle e avvio offline, prompt di installazione nativo, modalità fullscreen/standalone e pulsante o tasto `F` per lo schermo intero nel browser.

## Struttura del progetto

```text
index.html                 UI: menu, HUD, pausa, didascalie
src/main.ts                bootstrap: init Rapier, font, avvio Game, registrazione PWA
src/pwa.ts                 service worker, prompt di installazione, stato app installabile
src/styles.css             interfaccia e HUD
public/                    font locali, favicon, manifest.webmanifest, sw.js, icons/
src/game/
  game.ts                  loop a passo fisso, contatti, punteggio, giri, regia UI
  ai.ts                    griglia di partenza e pilota automatico delle rivali
  race.ts                  tracker giri, progresso continuo e classifica di gara
  countdown.ts             fasi e tempi del countdown di partenza (puro, testato)
  fullscreen.ts            Fullscreen API, stato schermo intero/PWA standalone
  track.ts                 costruzione della pista: asfalto/sterrato, cordoli, barriere, gantry, terrapieno, pozze
  track-defs.ts            catalogo dei tracciati (otto, GP, rally), dimensioni, griglia, checkpoint e giri (puro)
  track-shape.ts           centrolinea, profilo altimetrico, curvatura e validazioni geometriche (puro)
  environment.ts           cielo shader, luci, prato, colline, alberi, tribuna, torri, meteo notturno
  weather.ts               tipi e configurazioni meteo, budget pioggia/spruzzi (puro, testato)
  car.ts                   fisica auto, telemetria, danni, distacco, frattura vetri, spruzzi
  car-models.ts            catalogo modelli auto, nomi, descrizioni, vernici e preferenza (puro)
  car-model.ts             materiali, helper geometrici, modello originale e dispatcher delle carrozzerie
  car-variants.ts          specifiche e geometria procedurale delle sette carrozzerie aggiuntive
  car-geometry.ts          helper geometrici riusati da motore, interni e sottoscocca
  deformation.ts           funzione pura di ammaccatura plastica
  fracture.ts              frammentazione griglie in schegge
  debris.ts                pool di detriti rigidi con limiti e scadenze
  effects.ts               particelle (scintille/fumo/spruzzi/polvere), pioggia GPU, lampi, gomme
  wall-scrape.ts           strisciamento e rallentamento progressivo contro i muretti
  audio.ts                 sintesi Web Audio
  camera.ts                inseguimento, orbita touch attorno all'auto, menu, regia slow-motion
  slowmo.ts                curva temporale del rallentatore
  input.ts                 tastiera e stato touch con assi smorzati
  performance.ts           scala iniziale e risoluzione adattiva per device modesti
  touch.ts                 comandi touch multi-dito e rilevamento dispositivo
  ui.ts                    DOM/HUD
  textures.ts              texture procedurali (asfalto, terra battuta, erba, ghiaia, banner...)
tests/deformation.test.ts  test unitari su deformazione, frattura, tempo
tests/input.test.ts        test unitari su comandi touch e smorzamento assi
tests/ai.test.ts           test unitari su griglia di partenza e sterzo IA
tests/slowmo.test.ts       test unitari su soglie del rallentatore
tests/performance.test.ts  test unitari su risoluzione adattiva e device modesti
tests/race.test.ts         test unitari su giri, progresso e posizioni di gara
tests/car-performance.test.ts test unitari su prestazioni in base all'integrità
tests/weather.test.ts       test unitari su meteo, budget pioggia e spruzzi
tests/countdown.test.ts     test unitari su fasi e tempi del countdown di partenza
tests/camera-look.test.ts   test unitari su orbita touch e ritorno della telecamera
tests/wall-scrape.test.ts   test unitari su strisciamento contro i muretti
tests/car-models.test.ts    test unitari su catalogo, validazione e scorrimento dei modelli auto
tests/tracks.test.ts        test unitari su catalogo, geometria e pendenze dei tracciati
```

## Note tecniche

- La deformazione è un **modello ibrido**, non un soft-body FEM completo: il telaio resta un corpo rigido Rapier e la lamiera è una mesh ad alta densità deformata plasticamente dagli impulsi reali di collisione. Questo permette di mantenere stabilità e 60 fps con detriti e rallentatore attivi.
- Tutti i modelli condividono lo stesso telaio fisico (collider, masse, sospensioni a ray-cast e `WHEEL_SPECS`): cambiano solo geometria, vernice, cerchi e dettagli visivi, con un eventuale `outset` visivo delle ruote. Ogni carrozzeria deve comunque esporre gli stessi id di pannelli (`hood`, `frontBumper`, `fender-sx/dx`, `door-sx/dx`, `quarter-sx/dx`, `roof`, `rearDeck`, `rearBumper`), vetri (`windshield`, `rearGlass`, `sideGlass-sx/dx`) e parti con prefissi `headlight`, `taillight`, `mirror`, più un pezzo caratteristico. `Game.setCarModel()` sostituisce l'auto del giocatore ricreandola con lo stesso telaio, preservando posa e velocità fuori dal menu, ripulendo detriti e risorse e aggiornando la mappa dei collider. Il pilota automatico (`src/game/ai.ts`) segue la linea della pista con offset personale e taglio dell'interno (`cornerLineBias` sulla `signedCurvature` precalcolata), frena in base a `cornerEntrySpeedLimit` e si ricolloca in pista se viene ribaltato o bloccato. Ogni rivale ha un proprio profilo in `RIVAL_PROFILES` (linea, frenata, tenuta in curva, sterzo, ritmo) e una carrozzeria dedicata: non uniformare i profili. I detriti sono separati per auto tramite un prefisso sull'id sorgente, così il ripristino di una vettura non rimuove i pezzi delle altre.
- La gara usa un tracker per auto (`src/game/race.ts`): il primo passaggio sulla linea avvia il primo giro, i successivi completano i giri; progresso continuo `laps + u` e classifica per posizione. I marker sopra le rivali sono DOM proiettati dalla camera e si sovrappongono il meno possibile; la gara finisce al primo che completa i giri previsti dal tracciato (8 sull'otto, 5 sul GP). Un'auto con integrità ≤ 0,5% è considerata distrutta (`Car.isWrecked`): non riceve coppia, frena e non viene recuperata.
- I tracciati sono descritti in `track-defs.ts`; il GP e il Rally Alta Valle sono anelli chiusi senza incroci con quota zero su partenza e griglia e raccordi verticali ampi. Il GP sale fino a circa 5,8 m; il rally è uno sterrato di montagna con saliscendi fino a circa 6,9 m, curve più strette e fondo in terra battuta. Il campo `surface` (`asphalt` / `dirt`) decide la resa: sul rally niente cordoli o linee verniciate, barriere in legno, fondo procedurale e polvere leggera dalle ruote. La guida resta identica all'asfalto: lo sterrato è solo visivo. `Track` segue la pendenza con collisioni, gantry e pozze; sui tratti in quota un terrapieno erboso raccorda la pista al prato. L'IA considera la pendenza nella frenata (`cornerEntrySpeedLimit` con `grades`), la camera usa la quota reale e la griglia, i checkpoint e i giri arrivano dal profilo.
- L'incrocio centrale del circuito a otto è a raso: `Track` interrompe barriere, cordoli, linee e ghiaia attorno al centro e copre la sovrapposizione dei due nastri d'asfalto con piastre di raccordo. Il GP non ha incroci e mantiene i muri continui.
- La scelta della pista è nel menu e nella pausa (`PISTA`), viene salvata in `otto.track.v1` e ricrea mondo fisico, ambiente e auto. Dal menu aggiorna subito l'anteprima; dalla pausa la gara riparte da zero dalla griglia del nuovo tracciato. In gara il cambio resta bloccato. I migliori giri sono separati per pista.
- La fisica gira a **120 Hz** con accumulatore e rendering interpolato dal vsync; il rallentatore rallenta solo il tempo simulato. Il delta reale è limitato a `8 / 120 s`, così fino a ~15 fps la simulazione non perde tempo.
- La qualità `Prestazioni` usa una risoluzione dinamica: parte a `0.65×` su ≤4 core/3 GB, `0.8×` su ≤6 core/4 GB e `0.85×` su touch, scende di 0.1× se gli FPS restano sotto 42 per 2 s e risale di 0.1× se restano sopra 56 per 5 s (minimo 0.6×). Le auto uniscono le parti statiche per materiale e i cerchi in un'unica mesh, mantenendo separati solo pannelli deformabili, parti staccabili e vetri; su touch HUD e pulsanti evitano il blur di sfondo e l'HUD si aggiorna a 20 Hz.
- I contatti vengono letti da `EventQueue` di Rapier e i punti d'impatto dai manifold; il punto viene congelato nello spazio locale dell'auto al momento dell'urto, così il danno resta coerente anche se il telaio si muove prima della fine della raffica.
- I detriti hanno un tetto massimo (88 schegge di vetro, 132 corpi totali) e scadenze automatiche per evitare accumuli di memoria.
- Il meteo è puramente visivo (la fisica non cambia): `weather.ts` definisce le configurazioni di cielo, luci e materiali; `Environment.setWeather()` aggiorna cielo, nebbia, luci e mappe d'ambiente in cache; `Track.setWet()` regola asfalto/terra, cordoli, guardrail e pozze; `Car.setHeadlights()`/`setRain()`/`setDirt()` gestiscono fari, spruzzi e polvere. Le mappe d'ambiente PMREM vengono generate una sola volta per condizione e riutilizzate.
- I suoni non usano file esterni (tutto è sintetizzato in Web Audio); i font sono inclusi in `public/fonts`.
- Il gioco supporta tastiera su desktop e comandi touch multi-dito su smartphone Android in orizzontale. L'interfaccia touch usa Pointer Events, `env(safe-area-inset-*)` e viewport dinamica, con HUD compatta e pulsanti separati per non coprire la guida. L'indicatore unico contagiri/velocità/marcia è in alto al centro su touch e in basso a sinistra su desktop; i pulsanti sterzo, GAS e FRENO sono più larghi per essere comodi con i pollici.
- La PWA usa `public/manifest.webmanifest` (`display: fullscreen`, `orientation: landscape`, icone 192/512 e maskable) e `public/sw.js`. Il service worker viene registrato solo nella build di produzione: precarica `index.html`, `fonts.css`, bundle con hash, font e icone; poi serve le navigazioni con rete-first e gli asset con cache-first. Le risposte ricostruite da testo rimuovono gli header di compressione originali per evitare pagine vuote offline.
- **Aggiornamento automatico**: `vite.config.ts` assegna a ogni build un `BUILD_ID` e lo scrive in `sw.js` (e nella cache con lo stesso id). `sw.js` viene registrato con `?v=<build>` e `updateViaCache: "none"`; `src/pwa.ts` ricontrolla l'aggiornamento ogni 60 s, al ritorno visibile, al ripristino dalla cache e al ritorno online. Il nuovo worker attiva subito (`skipWaiting` + `clients.claim`) e la pagina già controllata si ricarica una sola volta su `controllerchange`, mentre al primo install non ricarica.
- Lo schermo intero usa la Fullscreen API (con fallback webkit); se il gioco è già avviato come PWA installata in modalità fullscreen/standalone il pulsante viene nascosto e non serve richiederlo. Il tasto `F` e i pulsanti in menu/pausa funzionano anche per uscire.

## API di collaudo

In console è disponibile `window.__otto`:

```js
__otto.state()                               // stato completo, incluso rivals[] (u, velocità, danni, recuperi)
__otto.crash(110, 1, 25, -2.2, 0.968)        // lancia l'auto verso il muretto destro
__otto.input({ throttle: 1, brake: 0, steer: 0, handbrake: false })
__otto.pause(); __otto.resume(); __otto.recover()
__otto.setWeather("night")                   // "sun" | "night" | "rain"
__otto.setCarModel("panda")                  // "originale" | "gt3" | "lambo" | "ferrari" | "m3" | "panda" | "porsche" | "gclass"
__otto.skipCountdown()                       // salta il 3-2-1 e dà subito il via
__otto.setSlowMo(false)                      // disattiva/riattiva il rallentatore
__otto.setTouchControls(true)                // forza/disattiva l'interfaccia touch
```

`__otto.crash(kmh, lato, angolo, posizioneLaterale, uPartenza)` è utile per provare rapidamente la regia e i detriti senza percorrere mezzo giro; durante il test le rivali vengono parcheggiate lontano dalla zona dell'urto.
