# OTTO — Crash Circuit

Un gioco di guida 3D da browser: una supercar, un circuito a otto con cavalcavia sospeso nel tramonto e incidenti spettacolari con **carrozzeria deformabile in tempo reale**, **pannelli e vetri che si staccano** e una **regia slow-motion dinamica**.

![Stack](https://img.shields.io/badge/Three.js-0.187-black) ![Fisica](https://img.shields.io/badge/Rapier3D-0.21-orange) ![Build](https://img.shields.io/badge/Vite-8-blue)

![Menu principale](docs/screenshots/menu.png)

| Incidente con regia orbitale | Circuito: cavalcavia e sottopasso |
| --- | --- |
| ![Crash orbitale](docs/screenshots/crash-orbit.png) | ![Ponte](docs/screenshots/bridge.png) |

## Avvio

Requisiti: Node.js 22+ e Yarn (o npm/pnpm).

```bash
yarn install
yarn dev          # http://localhost:5173
yarn build        # build di produzione in dist/
yarn preview      # anteprima della build
yarn test         # test unitari (Vitest)
```

Apri il gioco su desktop (Chrome, Edge, Firefox o Safari recenti) con tastiera, oppure su smartphone Android in orizzontale con i comandi touch. La prima volta scegli **Alta** o **Prestazioni** nel menu; la scelta viene ricordata. Su smartphone **Prestazioni** è consigliata per privilegiare la fluidità.

## Comandi

| Azione | Tastiera | Touch (Android) |
| --- | --- | --- |
| Accelerare | `W` o freccia su | tieni premuto `GAS` |
| Frenare / retromarcia | `S` o freccia giù | tieni premuto `FRENO` |
| Sterzare | `A` / `D` oppure frecce sinistra / destra | `SINISTRA` / `DESTRA` |
| Freno a mano | `Spazio` | `FRENO A MANO` |
| Cambiare telecamera | `C` (Inseguimento → Ravvicinata → Panoramica) | `CAMERA` |
| Recuperare l'auto in pista | `R` | `RECUPERA` |
| Pausa / riprendi | `P` o `Esc` | `PAUSA` / `RIPRENDI` |
| Audio on/off | `M` o pulsante nel menu | pulsante nel menu o in pausa |
| Avviare / riprendere | `Invio` | tocca il pulsante |

I comandi touch sono **multi-dito**: puoi tenere premuti gas e sterzo insieme. Su Android il gioco è pensato per l'orizzontale: in verticale compare l'invito a ruotare il telefono e la sessione va in pausa. Per collaudare l'interfaccia touch da desktop aggiungi `?touch=1` all'URL (oppure `?touch=0` per disattivarla).

## Cosa c'è nel gioco

- **Circuito ad otto** generato proceduralmente: anello a lemniscata con incrocio sopraelevato, rampe, soletta, pile, cordoli, vie di fuga, guardrail, gantry di partenza, tribuna con pubblico, torri faro, alberi e colline.
- **Auto sportiva procedurale** (nessun modello esterno): carrozzeria in pannelli separati, abitacolo, motore, roll-bar, cerchi a cinque razze, fari e fanali emissivi, vernice clearcoat con riflessi generati dal cielo.
- **Guida**: fisica Rapier a 120 Hz, trazione integrale a prevalenza posteriore, sospensioni a ray-cast, freno a mano che riduce l'aderenza posteriore, deportanza e resistenza aerodinamica, limitatore di velocità, danni al motore che riducono la potenza e fumano.
- **Cronometraggio**: quattro checkpoint in ordine, giri cronometrati, miglior giro salvato in `localStorage`, settori, punteggio danni e integrità dell'auto.
- **Incidenti**:
  - gli urti contro muri e piloni vengono accumulati in "raffiche" di contatto e trasformati in delta-v equivalenti;
  - la lamiera si ammacca in modo **permanente**: campo di spostamento locale con profilo `(1 - (d/R)²)²`, limite di schiacciamento per vertice, ricalcolo delle normali e graffi procedurali nello shader;
  - paraurti, cofano, parafanghi, portiere, fiancate, copertura motore, fari, fanali, specchietti e alettone possono staccarsi e diventare **corpi rigidi autonomi** (collider convesso della geometria deformata);
  - parabrezza, lunotto e vetri laterali si frantumano in **schegge fisiche** con collider, scia di detriti e suono sintetizzato;
  - scintille, fumo, polvere, lampi di luce, shake, segni di gomma e fumo dal vano motore danneggiato.
- **Regia cinematografica**:
  - il rallentatore scatta solo per incidenti significativi, con cooldown per non essere invadente;
  - `timeScale` della fisica scende al 16% mentre la telecamera continua a muoversi in tempo reale;
  - quattro inquadrature procedurali — **Orbitale**, **Bordo pista**, **Carrellata**, **Dettaglio** — scelte in base a zona d'impatto e gravità, sempre dal lato del danno;
  - letterbox, didascalia con velocità dell'urto e nome della regia, aberrazione cromatica e vignettatura nel post-processing.
- **Audio interamente sintetizzato** con Web Audio: motore (armoniche + filtro + distorsione), vento, stridio pneumatici, impatti, vetri, detriti e transizioni del rallentatore.
- **Due profili grafici**: `Alta` (ombre, bloom, post-processing, DPR fino a 1.75 con budget di pixel) e `Prestazioni` (niente post-processing, risoluzione ridotta, ombre disattivate).

## Struttura del progetto

```text
index.html                 UI: menu, HUD, pausa, didascalie
src/main.ts                bootstrap: init Rapier, font, avvio Game
src/styles.css             interfaccia e HUD
public/                    font locali (Barlow Condensed, Inter), favicon
src/game/
  game.ts                  loop a passo fisso, contatti, punteggio, giri, regia UI
  track.ts                 circuito ad otto, collisioni, barriere, ponte, gantry
  environment.ts           cielo shader, luci, prato, colline, alberi, tribuna, torri
  car.ts                   fisica auto, telemetria, danni, distacco, frattura vetri
  car-model.ts             geometria procedurale auto, pannelli, materiali, ruote
  deformation.ts           funzione pura di ammaccatura plastica
  fracture.ts              frammentazione griglie in schegge
  debris.ts                pool di detriti rigidi con limiti e scadenze
  effects.ts               particelle (scintille/fumo), lampi, segni di gomma
  audio.ts                 sintesi Web Audio
  camera.ts                inseguimento, menu, regia slow-motion
  slowmo.ts                curva temporale del rallentatore
  input.ts                 tastiera e stato touch con assi smorzati
  touch.ts                 comandi touch multi-dito e rilevamento dispositivo
  ui.ts                    DOM/HUD
  textures.ts              texture procedurali (asfalto, erba, ghiaia, banner...)
tests/deformation.test.ts  test unitari su deformazione, frattura, tempo
tests/input.test.ts        test unitari su comandi touch e smorzamento assi
```

## Note tecniche

- La deformazione è un **modello ibrido**, non un soft-body FEM completo: il telaio resta un corpo rigido Rapier e la lamiera è una mesh ad alta densità deformata plasticamente dagli impulsi reali di collisione. Questo permette di mantenere stabilità e 60 fps con detriti e rallentatore attivi.
- La fisica gira a **120 Hz** con accumulatore e rendering interpolato dal vsync; il rallentatore rallenta solo il tempo simulato.
- I contatti vengono letti da `EventQueue` di Rapier e i punti d'impatto dai manifold; il punto viene congelato nello spazio locale dell'auto al momento dell'urto, così il danno resta coerente anche se il telaio si muove prima della fine della raffica.
- I detriti hanno un tetto massimo (88 schegge di vetro, 132 corpi totali) e scadenze automatiche per evitare accumuli di memoria.
- I suoni non usano file esterni (tutto è sintetizzato in Web Audio); i font sono inclusi in `public/fonts`.
- Il gioco supporta tastiera su desktop e comandi touch multi-dito su smartphone Android in orizzontale. L'interfaccia touch usa Pointer Events, `env(safe-area-inset-*)` e viewport dinamica, con HUD compatta e pulsanti separati per non coprire la guida.

## API di collaudo

In console è disponibile `window.__otto`:

```js
__otto.state()                               // stato completo (velocità, giri, danni, fps...)
__otto.crash(110, 1, 25, -2.2, 0.968)        // lancia l'auto verso il muretto destro
__otto.input({ throttle: 1, brake: 0, steer: 0, handbrake: false })
__otto.pause(); __otto.resume(); __otto.recover()
__otto.setTouchControls(true)                // forza/disattiva l'interfaccia touch
```

`__otto.crash(kmh, lato, angolo, posizioneLaterale, uPartenza)` è utile per provare rapidamente la regia e i detriti senza percorrere mezzo giro.
