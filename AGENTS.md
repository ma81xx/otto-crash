# AGENTS.md — Istruzioni per agenti di coding

Questo file descrive come lavorare nel progetto **OTTO — Crash Circuit**.
Leggilo prima di modificare codice, asset o configurazione.

## Panoramica

Gioco di guida 3D da browser, per desktop con tastiera e smartphone Android in orizzontale con comandi touch multi-dito:

- **Rendering:** Three.js `0.187`
- **Fisica:** Rapier3D (`@dimforge/rapier3d-compat`, WASM inline) a 120 Hz
- **Build:** Vite 8 + TypeScript 7 (strict, `noUnusedLocals`, `noUnusedParameters`)
- **Test:** Vitest
- **Audio:** Web Audio API, interamente sintetizzato
- **PWA:** manifest installabile, service worker offline, Fullscreen API
- **Lingua:** UI, commenti, README e messaggi di commit in italiano

Nessun backend, nessuna chiamata di rete a runtime. Font, icone PWA e screenshot sono gli unici asset statici versionati.

## Comandi

Il progetto usa Yarn 1 (`yarn.lock`). Non cambiare package manager senza motivo.

```bash
yarn dev          # server di sviluppo, http://localhost:5173
yarn build        # tsc --noEmit && vite build
yarn preview      # anteprima build, http://localhost:4173
yarn test         # Vitest, esecuzione singola
yarn test:watch   # Vitest in watch
```

Se `yarn` non è nel PATH ma `corepack` sì, usa `corepack yarn ...`.

Prima di consegnare: `yarn test` e `yarn build` devono passare entrambi.

## Mappa del codice

```text
index.html                  struttura DOM: canvas, menu, HUD, pausa, caricamento
src/main.ts                 bootstrap: init Rapier, font, creazione Game, registrazione PWA
src/pwa.ts                  service worker, prompt di installazione, stato installabilità
src/styles.css              UI e HUD, palette, responsive, stati cinema/pausa
public/                     font locali, fonts.css, favicon, manifest.webmanifest, sw.js, icons/

src/game/
  game.ts                   loop, passi fissi, contatti, punteggio, giri, regia UI
  ai.ts                     griglia di partenza e pilota automatico delle rivali
  ai-racecraft.ts           livelli AI, boost dietro, pressione e contatti mirati (puro, testato)
  race.ts                   giri di gara, progresso continuo e classifica (testata)
  countdown.ts              fasi e tempi del countdown di partenza (testata)
  fullscreen.ts             Fullscreen API, stato schermo intero/PWA standalone
  track.ts                  costruzione pista da profilo: asfalto/sterrato, cordoli, barriere, gantry, terrapieno, pozze
  track-defs.ts             catalogo tracciati (otto, GP Vallata, Rally Alta Valle), dimensioni, griglia, checkpoint, giri (puro)
  track-shape.ts            centrolinea, quota, curvatura e validazioni geometriche dei tracciati (puro)
  environment.ts            cielo shader, luci, prato, colline, alberi, tribuna, torri, lampioni
  weather.ts                tipi/configurazioni meteo e budget pioggia/spruzzi (testata)
  car.ts                    fisica auto, telemetria, danni, dettaglio pannelli, frattura vetri, spruzzi
  brake-balance.ts          ripartizione freni e modulazione in sterzata (puro, testato)
  car-models.ts             catalogo modelli auto, nomi, categorie, vernici e parsing scelta (puro, testato)
  car-model.ts              materiali, helper geometrici, modello originale e dispatcher delle carrozzerie
  car-variants.ts           specifiche e geometria procedurale delle sette carrozzerie aggiuntive
  car-geometry.ts           helper geometrici puri riusati da motore, interni e sottoscocca
  deformation.ts            funzione pura di ammaccatura plastica (testata)
  fracture.ts               frammentazione griglie in schegge (testata)
  debris.ts                 corpi rigidi di detriti: spawn, limiti, scadenze, pulizia
  effects.ts                particelle (scintille/fumo/spruzzi/polvere), pioggia GPU, lampi, segni di gomma
  wall-scrape.ts            urti radenti contro i muretti: strisciamento e rallentamento (testato)
  audio.ts                  sintesi Web Audio
  camera.ts                 inseguimento, orbita touch, menu, regia slow-motion
  slowmo.ts                 curva temporale del rallentatore (testata)
  input.ts                  tastiera e stato touch con assi smorzati
  performance.ts            scala iniziale e risoluzione adattiva (testata)
  touch.ts                  comandi touch multi-dito e rilevamento dispositivo
  ui.ts                     aggiornamento DOM/HUD, minimappa e pulsanti
  minimap.ts                proiezione, inquadratura e orientamento della minimappa (puro, testato)
  textures.ts               texture procedurali canvas
  math.ts                   helper numerici e formattazione
tests/deformation.test.ts   test unitari su deformazione, frattura, tempo
tests/input.test.ts         test unitari su input touch e smorzamento assi
tests/brake-balance.test.ts test unitari su ripartizione freni e stabilità in sterzata
tests/ai.test.ts            test unitari su griglia di partenza e sterzo IA
tests/ai-racecraft.test.ts  test unitari su livelli AI, boost, tentativi e contatti
tests/slowmo.test.ts        test unitari su soglie di attivazione rallentatore
tests/performance.test.ts   test unitari su risoluzione adattiva e device modesti
tests/race.test.ts          test unitari su giri, progresso e posizioni di gara
tests/car-performance.test.ts test unitari su prestazioni in base all'integrità
tests/wall-scrape.test.ts   test unitari su strisciamento contro i muretti
tests/weather.test.ts       test unitari su meteo, budget pioggia e spruzzi
tests/countdown.test.ts     test unitari su fasi e tempi del countdown di partenza
tests/camera-look.test.ts   test unitari su orbita touch e ritorno della telecamera
tests/car-models.test.ts    test unitari su catalogo, validazione e scorrimento dei modelli auto
tests/tracks.test.ts        test unitari su catalogo, geometria, pendenze e giri dei tracciati
tests/minimap.test.ts       test unitari su proiezione, inquadratura e orientamento della minimappa
tests/pwa.test.ts           test unitari su URL versionato e reload del service worker
docs/screenshots/           screenshot usati nel README (versionati)
```

## Flusso di gioco

1. `main.ts` inizializza Rapier e i font, poi crea `Game` e avvia il loop.
2. `Game.frame()` accumula tempo reale × `director.timeScale` e chiama
   `fixedUpdate()` a passi fissi di `1/120` s (massimo 8 passi per frame). Il delta
   reale è limitato a `MAX_REAL_DT = 8 / 120 s`, così la simulazione resta in tempo
   reale fino a ~15 fps. Durante il countdown di partenza (`countdown.ts`, 3-2-1-VIA)
   la fisica non avanza e `raceClock`/`simTime` restano a zero finché non compare il verde.
3. `fixedUpdate()` esegue in ordine:
   - `rival.ai.update(dt)` e `rival.car.preStep()` per ogni auto rivale
   - `car.preStep()` del giocatore → controlli, forze, `vehicle.updateVehicle()`
   - `world.step(eventQueue)`
   - `processContactEvents()` → legge gli eventi di forza di tutte le auto, accumula `ContactBurst`
     e segnala i contatti con i muretti per l'eventuale strisciamento
   - `applyWallScrapes()` → negli urti radenti riallinea la velocità al muro e la rallenta
   - `car.postStep()` del giocatore e di ogni rivale → sync grafico, ruote, telemetria
   - `finalizeContactBursts()` → applica danni, punteggio, audio, slow-motion
   - `updateProgress()` → giri, checkpoint, settori del giocatore
   - `updateRecoveryCheck()` → recupero automatico del giocatore se ribaltato o caduto
4. `director.update()` lavora in tempo reale: gestisce camera, shake e `timeScale`.
5. `Game.frame()` aggiorna effetti, detriti, HUD, audio e ambiente, poi renderizza
   (composer con bloom in qualità alta, render diretto in qualità prestazioni).

## Regole importanti

### Fisica e collisioni

- Non cambiare il passo fisso (`PHYSICS_STEP = 1/120`) senza rivedere tuning e test.
- Le ruote usano `QueryFilterFlags.EXCLUDE_SENSORS` e gruppi di collisione che
  colpiscono solo il mondo (`RAY_GROUPS`); non far interagire i ray-cast con detriti o vetri.
- I contatti delle auto sono letti da `EventQueue.drainContactForceEvents`. Generano
  danni i collider statici mappati in `Track.staticSurfaces` (`wall`, `pillar`) e gli
  urti tra auto diverse (`COLLISION.CAR` è incluso nel filtro dei collider auto).
  I contatti con `road`, detriti o vetri vanno ignorati.
- **Frenata e stabilità:** `brake-balance.ts` (`distributeBraking`,
  `wheelFrictionSlip`, puri e testati in `tests/brake-balance.test.ts`) gestisce la
  ripartizione. A ruote dritte resta 50/50 a forza storica; ad alta velocità
  (12–34 m/s) con sterzo oltre 0,005–0,05 la forza cala fino al 12% e si sposta al
  70% davanti, mentre il posteriore sale a `frictionSlip` 2,85 solo in frenata.
  Serve a evitare il testacoda in staccata: non riportare il freno a forza piena in
  sterzata. Freno a mano e auto distrutta restano sui valori storici (posteriore a 1,3
  col freno a mano per conservare la derapata).
- **Punto d'impatto:** va congelato nello spazio locale dell'auto *al momento
  dell'urto* (vedi `processContactEvents` → `burst.lx/ly/lz`). Non riconvertire un
  punto world usando la posa dell'auto dopo che si è mossa: il pannello verrebbe
  scelto male e le ammaccature non colpirebbero i vertici giusti.
- **Muretti e urti radenti:** `wall-scrape.ts` (`evaluateWallScrape`, `dampScrapeAngular`,
  puri e testati in `tests/wall-scrape.test.ts`) gestisce gli urti contro i muretti sotto
  ~15°. `Game` registra velocità/angoli pre-step di tutte le auto, `processContactEvents()`
  segnala i contatti `wall` e `applyWallScrapes()` riporta la velocità lungo il muro con
  rallentamento progressivo (`BASE_DECEL + SPEED_DECEL·v`) e smorza la rotazione da spigolo,
  così l'auto striscia invece di inchiodarsi. Gli urti oltre l'angolo massimo restano
  fisica normale; non trasformare tutti gli urti in strisciamento. Le collisioni con
  muretti continuano a generare `ContactBurst`, danni, scintille e audio.
- La direzione dell'ammaccatura è "verso l'interno" dell'auto, cioè dal punto di
  contatto verso il centro del telaio (`localInward`).
- La gravità `severity` è un delta-v equivalente: `totalDv * COLLISION_GAIN`
  (`COLLISION_GAIN = 0.5` in `game.ts`). Le soglie di distacco sono in
  `car-model.ts`. Ritoccare insieme soglie, gain, HUD e test se si cambia il bilanciamento.
- La forza aerodinamica usa `body.resetForces(true)` prima di `addForce`: le forze
  Rapier persistono tra i passi se non vengono azzerate.
- I corpi dell'auto hanno `setCanSleep(false)` e CCD attivo; i detriti hanno limiti
  di conteggio e TTL in `DebrisSystem`.

### Crash derby, griglia e IA

- Ci sono tre tracciati in `track-defs.ts`: `otto` (piatto, 8 giri, incrocio a raso), `gp`
  (anello chiuso di ~1,2 km, 5 giri, salite/discese fino a ~5,8 m, pendenza max ~4,5%, niente
  incroci) e `rally` (sterrato di montagna di ~1,1 km, 4 giri, saliscendi fino a ~6,9 m,
  curve strette ma senza incroci). Griglia, checkpoint, giri, larghezze, `surface` ed
  `elevated` arrivano dal profilo: non riportare `Game`, `AI`, `Track` o `Environment` a
  costanti globali del solo otto. GP e rally devono restare senza auto-intersezioni, con
  raggio minimo ≥ 24 m, partenza/griglia in piano, pendenza ≤ 5% e curvatura verticale
  ≤ 0,0011 1/m (raccordi ampi: dossi stretti fanno toccare il fondo e sbandare), e spazio
  per il terrapieno; `tests/tracks.test.ts` verifica questi vincoli. Lo sterrato è solo
  visivo: `surface: "dirt"` sceglie terra battuta procedurale, niente cordoli/linee,
  barriere in legno e polvere dalle ruote (`Car.setDirt` → `Effects.emitDust`), ma fisica,
  aderenza e danni restano identici all'asfalto. I collider telaio dell'auto stanno ~18 cm sopra l'asfalto a riposo per
  evitare contatti fantasma con la strada in appoggio: non riabbassarli a -0,1 senza
  ricollaudare frenate e saliscendi. `Track` orienta
  muri, gantry e pozze sulla pendenza, costruisce il terrapieno erboso e `groundHeightNear`
  restituisce la quota reale. L'IA passa `track.grades` a `cornerEntrySpeedLimit` (in discesa
  stacca prima). La scelta pista è nel menu e nella pausa, salvata in `otto.track.v1`;
  `Game.setTrack()` ricrea mondo, pista, ambiente, auto e regia liberando le risorse
  precedenti. Dal menu aggiorna l'anteprima; dalla pausa chiude la pausa, riparte in
  `"playing"` e chiama `resetSession()` (countdown e griglia del nuovo tracciato). In gara
  il cambio è rifiutato. I migliori giri sono per pista (`otto.bestLap.v1` per l'otto,
  `otto.bestLap.<id>.v1` per le altre).
- I due rami dell'otto si incrociano a raso al centro
  (`TRACK.CROSSING_US` = 0.25 e 0.75). Non reintrodurre il cavalcavia: barriere,
  cordoli, linee, ghiaia e collider dei muri vanno aperti attorno a
  `TRACK.CROSSING_CLEAR_RADIUS`; le piastre d'asfalto coprono la sovrapposizione dei
  nastri senza z-fighting.
- La griglia è definita in `ai.ts` (`START_GRID`, `gridSlot`): 6 slot, due colonne
  sfalsate, giocatore nello slot 5 (ultima fila, `u = TRACK.SPAWN_U = 0.96`). Le
  rivali occupano gli slot 0–4. `Game.resetSession()` ripara e riposiziona tutte le
  auto nella stessa griglia e resetta gli assi; `Car.postStep(0, idle)` sincronizza
  subito la telemetria a zero.
- Ogni rivale è una vera `Car` (stessa fisica a ray-cast, stessi danni) con `id`,
  `paintColor` e `skidOffset` distinti. Il pilota automatico `AIDriver` segue la
  pista con offset/ritmo personali, usa `Track.curvature` e `Track.signedCurvature`
  per la velocità e la traiettoria, e recupera se ribaltato, bloccato o contro-mano.
  Il progresso usa `nearest` con hint per non saltare di ramo all'incrocio.
- Abilità rivali non uniforme: `RIVAL_PROFILES` in `game.ts` assegna a ogni pilota
  `lineSkill` (quanto taglia l'interno), `brakeDecel` (più alto = stacca più tardi),
  `maxLatAccel` (tenuta in curva), `steerResponse` e `pace`. Conservare le differenze
  di carattere (BLU equilibrata, GIALLA stacca tardi, VERDE prudente, VIOLA taglia
  molto, BIANCA pulita e decisa): non uniformarle e non riportare tutti i piloti a
  frenata/linea identiche. `cornerLineBias()` sceglie l'interno con il segno di
  `signedCurvature` e va limitata a `AI_DRIVING.MAX_LINE_OFFSET_M`; `cornerEntrySpeedLimit()`
  calcola `v = sqrt(v_curva² + 2·brakeDecel·distanza)` sull'orizzonte di frenata.
- `steerToPoint()`, `gridSlot()`, `cornerLineBias()` e `cornerEntrySpeedLimit()` sono
  funzioni pure testate in `tests/ai.test.ts`. Lo sterzo positivo è a destra; non
  invertire la convenzione.
- Livello avversari in `ai-racecraft.ts` (`BASE`, `MEDIO`, `AGGRESSIVO`, chiave
  `otto.ai.v1`): `BASE` resta la guida precedente senza boost né contatti mirati.
  Dal livello `MEDIO` le rivali dietro al giocatore ricevono un boost leggero e
  temporaneo sul solo limite di punta; i tentativi falliti accumulano frustrazione
  (con decadimento e azzeramento dopo un sorpasso riuscito). `AGGRESSIVO` usa lo
  stesso boost di `MEDIO`, ma insiste più a lungo e, dopo più fallimenti, può cercare
  sportellate e tocchi sul quarto posteriore. Il contatto passa sempre dalla fisica
  normale: nessuna forza extra, nessun danno aggiuntivo e annullamento con delta di
  velocità elevato o giocatore distrutto. Il livello non cambia `pace`, `maxSpeed`,
  aderenza o danni.
- I `ContactBurst` sono per auto (`carIndex`) e per sorgente (`wall`, `pillar`, `car`
  con `otherCarIndex`). I danni si applicano a tutte le auto; punteggio, shake,
  lampi e regia slow-motion solo al giocatore (`carIndex === 0`). L'audio degli urti
  tra rivali è ridotto e riprodotto una sola volta per collisione.
- `debugCrash()` parcheggia le rivali lontano dalla zona di prova con reazione alta,
  così i test di crash del giocatore restano deterministici; cancella anche il countdown
  di partenza per partire subito.
- Partenza: `countdown.ts` è puro e testato (`tests/countdown.test.ts`): 3 numeri da
  1 s con semaforo rosso e griglia bloccata, poi `VIA!` con semaforo verde per 1,2 s.
  `Game.updateCountdown()` aggiorna `#countdown`, `Track.setStartLights()` e i bip;
  `resetSession()` riavvia sempre il countdown, `cancelCountdown()` lo salta (usato da
  `debugCrash()` e `__otto.skipCountdown()`). Finché `countdownElapsed < COUNTDOWN_RELEASE_SECONDS`
  non chiamare `fixedUpdate()`: niente fisica, input ignorato, recupero manuale rifiutato,
  marker delle rivali nascosti fino a `countdownPhase === "done"`. Non spostare l'avvio
  del cronometro prima del verde.
- Gara: `race.ts` definisce `RACE_LAPS = 8` (default), `RaceTracker` con `targetLaps` per
  tracciato (`createRaceTracker(laps)`), `registerStartLineCrossing`,
  `raceProgress` e `computeRacePositions` (puri, testati in `tests/race.test.ts`).
  Il primo passaggio in avanti sulla linea (u 0.99→0.01) avvia il giro 1 senza
  completarlo; i successivi completano un giro. Servono quindi 9 passaggi per
  completare `track.raceLaps` giri. Sia il giocatore (`Game.playerRace`) sia ogni `AIDriver`
  (`raceTracker`) usano lo stesso schema. `Game.updateProgress()` registra il
  passaggio del giocatore, `AIDriver.update()` quello delle rivali.
- `Game.checkRaceFinish()` termina la gara al primo che completa i giri del tracciato:
  `Game.finishRace(winnerIndex)` passa allo stato `"finished"`, ferma fisica/audio,
  calcola le posizioni e mostra `#race-over` (`GameUI.showRaceOver`). Da lì
  `restartFromRace()` (pulsante `#race-restart-btn` o Invio) riavvia dalla griglia.
  Non lasciare che il loop fisico continui dopo `"finished"`.
- In gara `Game.updateRacePositions()` aggiorna `racePositions` (giocatore in
  `HudData.position`, mostrato come `POS x/6` nel timer) e `updateRaceMarkers()`
  proietta i marker DOM `.rival-marker` sopra ogni rivale con posizione e barra
  integrità (via `GameUI.updateRivalMarkers`). I marker si nascondono in menu,
  pausa, cinema e fuori schermo; evitare sovrapposizioni tra etichette vicine.
- Prestazioni e integrità: `integrityPerformanceFactor(integrity)` (0.55→1) e
  `integrityTopSpeed(integrity)` (46→72 m/s) in `car.ts`, pure e testate in
  `tests/car-performance.test.ts`. `Car.preStep()` moltiplica il fattore motore per
  quel valore e abbassa il limitatore di velocità; `AIDriver.update()` scala anche
  la velocità obiettivo (rette e curve) per lo stesso fattore. Non rimuovere questa
  penalizzazione: a metà integrità le prestazioni sono ~77,5%, a zero ~55% (prima
  del blocco totale).
- Integrità zero: `INTEGRITY_WRECKED = 0.005` in `car.ts` (0% arrotondato in HUD).
  `Car.isWrecked` fa sì che `preStep()` azzeri coppia/sterzo e applichi freno 260;
  `AIDriver.update()` esce prima di reazione/recupero e restituisce input nullo;
  `Game.recoverCar()` rifiuta il recupero. Un'auto distrutta può essere spostata
  solo dagli urti, non dalla propria guida.

### Deformazione e detriti

- La deformazione è **ibrida**, non FEM: telaio rigido + pannelli mesh deformati
  plasticamente. Non introdurre un soft-body completo.
- `applyDent()` in `deformation.ts` è pura e testata: mantenete la firma e
  aggiornate i test se cambia il profilo.
- Ogni pannello deformabile ha `restPositions`, `accum`, `damage`, `originalColors`,
  `health`, `bbox` e `centroid`. Il danneggiamento secondario non deve creare
  buchi o inversioni di faccia.
- Al distacco:
  - la geometria del pannello viene ricentrata sul baricentro (posizioni mutate);
  - il collider è un hull convesso della mesh deformata, con fallback a cuboide;
  - la geometria originale resta recoverable grazie a `restPositions`.
- `repair()` ripristina pannelli, parti, vetri, colori, maschera di danno e
  riaggancia le mesh al gruppo auto. Non dimenticare di rimuovere i detriti con
  `removeBySource` / `removeByMesh`.
- Gli id sorgente dei detriti sono prefissati con `Car.id` (`player:`, `rival-1:`…):
  non usare `panel.id`/`part.id` nudi, altrimenti il ripristino di un'auto
  cancellerebbe i detriti delle altre.
- Le schegge di vetro sono geometrie temporanee (`disposeGeometry: true`); i
  pannelli e le parti originali **non** vanno mai eliminati con `dispose()`.
- I vetri si frantumano per vicinanza diretta o per propagazione dell'urto
  (soglie in `car.applyLocalImpact`).

### Meteo (sole, notte, pioggia)

- `weather.ts` è la fonte unica di configurazione: `WeatherMode` (`"sun" | "night" | "rain"`),
  `WEATHER_LOOKS` (cielo, nebbia, luci, fari, lampioni, bagnato, pioggia) e i budget
  `weatherRainDrops` / `weatherSprayLimit` / `wheelSprayInterval` / `wheelSprayStrength`.
  Il default è `"sun"` e la scelta è salvata in `otto.weather.v1`.
- Il meteo è **solo visivo**: non cambiare fisica, aderenza o danni in base a sole/notte/pioggia.
  `Game.applyWeather()` orchestra `env.setWeather`, `track.setWet`, `effects.setRain`,
  `car.setHeadlights`, `car.setRain`, `audio.setRain` e `ui.setWeather`; non saltare
  nessuno di questi passaggi, altrimenti menu e sessione restano incoerenti.
- `Sole` deve restare identico al tramonto originale (stessi colori, luci, nebbia). In
  `PIOGGIA` sullo sterrato la terra si scurisce e lucida come fango; la polvere resta
  attiva anche con tempo asciutto, con lo stesso budget degli spruzzi.
- `Notte`: niente luci dinamiche extra. Di giorno i fari restano spenti (`headlightEmissive(0)`);
  con notte/pioggia si accendono e proiettano a terra due ventagli additivi che partono dal
  paraurti, si allargano e sfumano in lontananza (texture condivisa in `textures.ts`).
  La mesh della proiezione è aggiunta alla scena, non al gruppo auto: `Car.syncHeadlightProjection()`
  la tiene piatta sull'asfalto seguendo solo x/z e yaw, così frenate/beccheggio non la fanno
  sparire. Il trapezio è suddiviso in strisce lungo z per evitare che l'interpolazione delle uv
  pieghi il fascio da un lato.
  I lampioni fuori dal percorso e le torri usano geometrie istanziate, pozze additive e un
  unico `Points` di aloni. Il gruppo lampioni è visibile solo di notte, così di giorno non
  aggiunge draw call. Le mappe d'ambiente PMREM sono generate una volta per meteo e messe in cache.
- `Pioggia`: `Track.setWet()` scurisce e lucida asfalto/cordoli/guardrail e mostra le pozze
  (un'unica mesh con increspature); la pioggia è un unico `LineSegments` animato nel vertex
  shader; gli spruzzi delle ruote sono un unico `Points` con tetto 140 (Prestazioni) /
  220 (Alta) e partono solo sopra 4,5 m/s. La pioggia visibile è 480 gocce in `Prestazioni`,
  900 in `Alta`. Non alzare questi numeri senza verificare gli FPS su device modesti.
- Il velo bagnato sul display è `#weather-veil` (CSS, z-index sotto l'HUD): solo gocce
  sui bordi e lieve foschia, niente `backdrop-filter`, niente blur e centro libero.
  Deve restare leggero e non impedire la visione del gioco.
- `Environment.applyQuality` e `Game.applyQuality` devono continuare a funzionare in
  qualsiasi meteo: `effects.setRain` viene richiamato per aggiornare i limiti di qualità.
- `window.__otto.setWeather(mode)` e `DebugState.weather` servono al collaudo.

### Camera e slow-motion

- Il rallentatore rallenta solo la simulazione: la telecamera e il suo orologio
  restano in secondi reali. Non moltiplicare `realDt` della camera per `timeScale`.
- La regia sceglie tra `orbit`, `low`, `crane`, `close` in `CameraDirector.trigger()`.
  Per gli urti laterali la camera deve stare dal lato dell'impatto (la parte lesa
  deve essere visibile); non reintrodurre `low` per gli urti laterali senza verifica.
- Il cooldown evita rallentatori continui: dopo una regia resta
  `slowMoDuration + 3.2` s (`CINEMA_COOLDOWN_AFTER` in `camera.ts`).
- L'attivazione è decisa dalla funzione pura `shouldTriggerSlowMo()` in `slowmo.ts`
  (testata in `tests/slowmo.test.ts`): sotto 3.1 non scatta mai; tra 3.1 e 3.6 serve
  un distacco (`detachSeverity = 3.1`) o un vetro rotto (`glassSeverity = 3.4`);
  oltre 3.6 (`directSeverity`) scatta anche senza detriti. Non abbassare queste
  soglie senza rivedere test e bilanciamento.
- Il rallentatore è disattivabile da menu/pausa (`#menu-slowmo`, `#pause-slowmo`,
  chiave `otto.slowmo.v1`, default attivo) e via `__otto.setSlowMo(bool)`.
  Spegnendolo va chiamato `director.cancelCinema()` e pulita la didascalia cinema;
  con il flag off `resolveBurst()` non deve mai attivare la regia.
- La camera non deve mai scendere sotto il piano stradale: usare
  `track.groundHeightNear(pos, referenceGroundY)` per gestire eventuali dislivelli.
- Nel menu (`ctx.mode === "menu"`) la camera compie un'orbita completa attorno
  all'auto selezionata (~23 s per giro, con leggero respiro di raggio e altezza) e
  la inquadra nello spazio a destra, lasciando libera la colonna dei controlli:
  non tornare alla vecchia oscillazione corta.
- `director.debugNextShot` serve solo ai collaudi automatici; non usarlo nel gameplay.
- Orbita touch attorno all'auto: `CameraDirector.addLookDelta(dx, dy)` / `endLookDrag()`
  usano `dragLookOffset()` e `recenterLookOffset()` (pure, testate in
  `tests/camera-look.test.ts`). Il trascinamento modifica `lookYaw` (max ±π) e
  `lookPitch` (limitato tra `CAMERA_LOOK.MIN_PITCH` e `MAX_PITCH`; asse Y invertito:
  trascinare in basso alza la camera), ruota camera e punto osservato attorno a un
  perno sul telaio così l'auto resta inquadrata, e al rilascio torna in inseguimento
  con smorzamento lento (`RETURN_RATE = 4.0`) dopo un'attesa di 3 secondi
  (`RETURN_DELAY = 3.0`, smaltita da `advanceLookHold` in tempo reale). Non usarla durante cinema/menu:
  `trigger()`, `snapToChase()`, `cancelCinema()`, `resetForSession()` e la camera menu
  azzerano l'orbita. La camera non deve mai scendere sotto il piano stradale dopo
  l'orbita (`groundHeightNear` + margine).

### Grafica, materiali, UI

- La geometria dell'auto, le texture e l'ambiente sono **procedurali**. Non
  introdurre modelli GLTF o texture remote senza una richiesta esplicita.
- I pannelli verniciati usano `MeshPhysicalMaterial` con attributi `color` e
  `aDamage` e shader injection in `car-model.ts`; se si cambia il nome degli
  attributi, aggiornare `buildGridGeometry`, `deformPanel` e `repair`.
- Le ruote sono figlie di `carGroup`; gli indicatori di direzione/sterzo sono
  aggiornati in `car.updateWheelVisuals()`.
- Prestazioni auto: in `car-model.ts` le parti statiche sono accumulate per
  materiale (`staticBatches`) e unite in un'unica mesh, mentre cerchio+razze+mozzo
  formano una sola mesh per ruota. Non tornare a una mesh per ogni dettaglio: con 6
  auto le draw call triplicherebbero. Pannelli deformabili, parti staccabili e vetri
  restano mesh separate perché devono potersi deformare/staccare.
- Prestazioni dispositivo (`performance.ts`): l'MSAA del contesto WebGL si disattiva
  su touch o sotto 6 core/4 GB. La qualità `Prestazioni` parte a 0.65× (≤4 core o
  ≤3 GB), 0.8× (≤6 core o ≤4 GB) oppure 0.85× su touch; in gioco la risoluzione
  scende di 0.1× se gli FPS restano sotto 42 per 2 s e risale di 0.1× se restano
  sopra 56 per 5 s (min 0.6×, max 1×). Si applica solo alla qualità `Prestazioni`.
  Le funzioni pure sono testate in `tests/performance.test.ts`.
- Costo per frame su mobile: su touch non usare `backdrop-filter` su HUD, pulsanti,
  toast o utility del menu (il blur sopra il canvas WebGL è molto costoso e ritarda
  input e feedback); l'HUD si aggiorna a 20 Hz (`HUD_UPDATE_INTERVAL`). In qualità
  `Prestazioni` i detriti sono limitati a 54 schegge / 84 corpi (88/132 in `Alta`).
  I comandi touch stanno ad almeno 26 px dai bordi (`--edge-x`), fuori dalle zone
  delle gesture di sistema Android. Il ritardo percepito sul GAS dipende soprattutto
  dal tempo frame: prima di cambiare i filtri input, verificare FPS e costo render.
- Il menu, l'HUD e la pausa sono in `index.html` + `styles.css` + `ui.ts`. Le
  classi `.is-hidden`, `.cinema-active`, `.is-active`, `.is-touch` sono usate da
  `ui.ts` e `game.ts`: non rinominarle senza aggiornare entrambi i lati. I testi
  alternativi desktop/touch usano `.desktop-only` e `.touch-only`.
- Il menu iniziale **non scorre** (`overflow: hidden`): deve restare in una sola
  schermata anche a 568×320 touch. Il vecchio titolo "VELOCITÀ. IMPATTO. SPETTACOLO."
  è stato rimosso: restano brand, lede, feature row, selettori e pulsante Start.
  PISTA e METEO condividono una riga, AUTO e OPZIONI sono righe `.segmented` inline
  senza note descrittive, e il pulsante `#start-btn` sta sotto i selettori. Grafica,
  audio e rallentatore sono accorpati in `.options-selector` (`#menu-audio` e
  `#menu-slowmo` hanno classi `.seg-btn.option-toggle`). La pausa `#pause.pause-menu`
  è allineata allo stesso schema: colonna `.menu-content` a sinistra, heading
  `PAUSA` + statistiche, stessi selettori/opzioni inline e azioni sotto; l'HUD si
  nasconde con `.app.is-paused` e lo schermo intero resta in `.pause-utility` in
  alto a destra. Non reintrodurre lo scroll verticale né tornare alla card centrata
  per la pausa.
- L'HUD è volutamente minimale: `.drive-hud` è un **unico indicatore** `.tach` con
  arco contagiri (`#rpm-arc`, scala 800–8000 giri/min, rosso oltre 6800), velocità
  digitale (`#speed-value`), marcia (`#gear-value`) e piccolo valore `#rpm-value`.
  Non rimettere l'arco sulla velocità né separare la velocità in una card.
  In alto restano solo `.timing-card` (giro compatto + miglior giro) e
  `.status-card` (danni + integrità compatti). La **minimappa** `.minimap-card` è
  un canvas in sovraimpressione dentro l'HUD: sotto `.status-card` in alto a destra
  su desktop, sotto `.timing-card` in alto a sinistra su touch per non coprire
  sterzo e pedali. Disegna sagoma della pista, linea di partenza, rivali con il
  colore della carrozzeria e freccia del giocatore; si aggiorna con l'HUD a 20 Hz
  tramite `GameUI.setMinimapTrack()`/`updateMinimap()` e le funzioni pure in
  `minimap.ts`. Su touch eredita il background senza blur di `.hud-panel`; durante
  il cinema si nasconde con gli altri `.hud-panel`. `.telemetry-card`, `.damage-pips`,
  `.key-hints`, `.score-card`, `.integrity-card` e `.digital-speed` sono stati
  rimossi: non reintrodurli senza richiesta. Su touch l'indicatore sta in alto al
  centro; su desktop in basso a sinistra.
- La qualità grafica predefinita è `low` (**Prestazioni**) con chiave
  `otto.quality.v2`; i pulsanti `.seg-btn[data-quality]` aggiornano `.is-active` e
  `aria-pressed`. `Alta` attiva ombre, composer/bloom e DPR maggiore.
- Tutto il testo mostrato al giocatore è in italiano. Titoli e caption usano
  Barlow Condensed; testi e numeri secondari usano Inter (font locali in `public/fonts`).
- Il gioco è pensato per desktop con tastiera e smartphone Android in orizzontale.
  Non introdurre dipendenze mobile senza richiesta.

### Modelli auto

- Il catalogo è in `car-models.ts` (`CAR_MODEL_IDS`, `CAR_MODELS`, `parseCarModel`,
  `cycleCarModel`), puro e coperto da `tests/car-models.test.ts`. I modelli sono
  `originale` (STRADALE), `gt3` (GT3 CORSA), `lambo` (TORO V12), `ferrari` (ROSSA GT),
  `m3` (M-SPORT), `panda` (PANDA 4X4), `porsche` (TARGA GT) e `gclass` (GELÄNDE).
  Nomi e descrizioni sono originali, in italiano, senza marchi reali. La scelta del
  giocatore è salvata in `otto.car.v1`.
- Il selettore `AUTO` è sia in menu sia in pausa come riga inline `.segmented-car`
  (`GameUI.setCarModel`). In menu cambia subito l'anteprima 3D; in pausa o in gara
  `Game.setCarModel()` ricrea l'auto del giocatore con lo stesso telaio, preservando
  posizione e velocità, riparandola, rimuovendo i suoi detriti
  (`DebrisSystem.removeBySourcePrefix`) e aggiornando `carColliderZones` e `cars[0]`.
  `Car.dispose()` libera geometrie/materiali unici e rimuove il rigid body. Non
  ricreare l'auto senza questa pulizia: gli handle dei collider Rapier possono essere
  riutilizzati.
- Tutti i modelli condividono fisica, collider, masse, sospensioni e `WHEEL_SPECS`:
  non differenziare prestazioni o collisioni per modello senza richiesta esplicita.
  `WheelVisual.outset` è solo visivo (usato dalle carrozzerie larghe o rialzate) e
  viene sommato a `spec.connection.x` in `Car.updateWheelVisuals()`.
- Ogni carrozzeria (originale in `car-model.ts`, varianti in `car-variants.ts`) deve
  esporre gli stessi id di pannelli (`hood`, `frontBumper`, `fender-sx/dx`,
  `door-sx/dx`, `quarter-sx/dx`, `roof`, `rearDeck`, `rearBumper`), vetri
  (`windshield`, `rearGlass`, `sideGlass-sx/dx`) e parti con prefissi `headlight`,
  `taillight`, `mirror`, più un pezzo hero staccabile (alettone, spoiler o ruota di
  scorta). `Car.getDamagePips()`, `applyLocalImpact()` e `repair()` cercano questi id:
  non rinominarli per una sola variante.
- Le varianti usano `buildVariantCar()` con `VariantKit` (materiali, griglie,
  pannelli, primitive, merge) e specifiche in `VARIANTS`. Lo stile è parametrico:
  profili `Profile` lungo z per larghezze/altezze, pannelli a griglia continua,
  vetri ricavati dagli stessi profili, dettagli statici accumulati in `staticBatches`
  per materiale. Le ruote delle varianti vanno aggiunte al gruppo auto in
  `buildVariantCar()` (non basta costruirle). I vetri laterali usano
  `sideGlass` con `pillars` per i montanti intermedi; le utilitarie/SUV riempiono
  anche il vano posteriore dietro il lunotto (`cabinFill`).
- `Car.applyLocalImpact()` non deve più clampare l'altezza a 0,7: i modelli alti
  arrivano oltre 1,1 m. La scelta del tetto usa `panel.bbox.min.y` invece di una
  soglia fissa, altrimenti SUV e utilitarie non ricevono danni coerenti dall'alto.
- `Game` assegna alle rivali cinque carrozzerie diverse tramite `RivalProfile.model`
  (M-SPORT, TORO V12, PANDA 4X4, ROSSA GT, TARGA GT) mantenendo colori e profili di
  guida invariati. Tutte le auto condividono lo stesso `createCarVisual()` con
  verniciatura esplicita; non rimuovere la vernice delle rivali.
- Collaudo: `__otto.setCarModel(id)` e `__otto.state().carModel/carName` permettono
  di cambiare e verificare il modello anche in gara. Controllare almeno: anteprima in
  menu, cambio da pausa senza teletrasporto, urto laterale con deformazione/stacco
  su una variante, luci notturne (`headlightBeams`), nessun NaN nelle geometrie e
  nessun errore console passando per tutti gli otto modelli. In menu e pausa tutte
  le carrozzerie restano inline anche su touch; non reintrodurre blur sui pulsanti.

### Input e touch

- `InputController` fonde tastiera e stato touch (`setTouchState` /
  `clearTouchState`). Nel loop si campiona sempre `input.sample()`, senza leggere
  direttamente il DOM.
- Lo sterzo ha due filtri di reattività: input (`damp` 16 in ingresso, 20 al
  rilascio in `input.ts`) e angolo ruote (`18`/`20` in `car.ts`). Insieme danno
  circa metà sterzata in 100 ms: non riportarli ai vecchi valori lenti (5.6/6.2)
  senza una verifica esplicita della reattività.
- L'acceleratore in `input.ts` usa `damp` 36 in pressione e 20 al rilascio (~97% in
  100 ms, ~45% già al primo frame a 60 fps): non riportarlo ai vecchi valori lenti
  (7/11 o 18/16), che rendevano l'acceleratore touch poco pronto.
- `TouchControls` traccia i pointer per `pointerId`: ogni pulsante di guida deve
  restare premuto insieme agli altri (multi-touch) e rilasciare su `pointerup`,
  `pointercancel`, `lostpointercapture`, blur e `visibilitychange`.
- Il freno a mano non ha pulsante touch (rimosso su richiesta): resta solo da tastiera
  (`Spazio`) in `InputController.sample()`. Non reintrodurre `.touch-handbrake` né
  `handbrake` in `TouchDriveState`/`touch.ts` senza richiesta.
- Look touch: `TouchControls` ascolta `pointerdown/move/up/cancel/lostpointercapture`
  sul canvas `#game` (solo quando `enabled`). Un pointer iniziato in un'area libera
  dal canvas (non su un pulsante) diventa `lookPointer` e invia `onLookDrag(dx, dy)`
  al direttore; `releaseAll()` e la fine del pointer chiamano `onLookEnd()`. Non deve
  interferire con i pointer dei pulsanti di guida (multi-touch: gas + sguardo insieme).
- I comandi touch compaiono con `.app.is-touch`; il rilevamento è in
  `prefersTouchControls()` (`?touch=1` / `?touch=0` forzano la scelta nel collaudo).
- In verticale su touch `#rotate-hint` copre il gioco e `Game.onResize` mette in
  pausa la sessione: non lasciare correre la fisica sotto l'overlay.
- Usare `env(safe-area-inset-*)` per comandi e overlay; non bloccare lo scroll di
  menu e pausa. In orizzontale l'HUD touch resta compatta e l'indicatore unico
  (contagiri + velocità + marcia) va in alto al centro, lontano dall'auto e dai
  comandi; non rimetterlo al centro in basso. I pulsanti grandi touch usano le
  variabili `--steer-w`, `--gas-w` e `--brake-w` (più larghi di `--steer-h`/`--gas-h`);
  mantenere almeno 26 px dai bordi laterali per le gesture Android.

### PWA e fullscreen

- `public/manifest.webmanifest` usa percorsi relativi (`start_url`/`scope` `./`) per
  restare compatibile con `base: "./"` di Vite. `display: "fullscreen"`,
  `orientation: "landscape"`, icone 192/512 `any` e una 512 `maskable`.
- Deploy e anteprime: `.github/workflows/deploy.yml` pubblica la produzione solo da `master`
  (e da `workflow_run` di `preview.yml`, quindi sempre con ref `master` per rispettare la
  protezione dell'environment `github-pages`). `.github/workflows/preview.yml` pubblica ogni
  branch diversa da `master` in `preview/<slug>/` salvando le build nella branch tecnica
  `preview-assets`. Non spostare il deploy Pages su workflow lanciati direttamente da branch:
  l'environment lo rifiuta. Le anteprime condividono il dominio con la produzione, quindi
  `CACHE_PREFIX` in `sw.js` deve restare derivato da `BASE.pathname`; non tornare a un
  prefisso globale o le anteprime cancellerebbero la cache della produzione.
- `public/sw.js` viene registrato solo in produzione da `src/pwa.ts`. Precarica
  `index.html`, `fonts.css`, i bundle con hash letti dall'HTML, i font e le icone.
  Se si aggiungono asset critici o font, aggiornare `CORE_FILES`/il parsing o il
  precache. `CACHE_NAME` usa il `BUILD_ID` della build, così ogni rilascio crea
  una cache nuova e `activate` elimina le precedenti.
- Aggiornamento automatico: `vite.config.ts` genera un `BUILD_ID` per build, lo
  sostituisce al marcatore `__OTTO_BUILD_ID__` in `sw.js` e lo passa all'app come
  `__BUILD_ID__`. `src/pwa.ts` registra `sw.js?v=<build>` con
  `updateViaCache: "none"` e ricontrolla al ritorno visibile, su `pageshow`
  ripristinato, su `online` e ogni 60 s. Quando `skipWaiting()` +
  `clients.claim()` del nuovo worker fanno scattare `controllerchange`, la pagina
  si ricarica da sola; al primo install non ricarica. Non rimuovere skipWaiting,
  clients.claim, il reload automatico o il versionamento di `sw.js`: senza, una
  PWA aperta (o tornata in primo piano) resta sulla build precedente.
- Le risposte ricostruite da testo nel service worker devono rimuovere
  `content-encoding`, `content-length` e `transfer-encoding`: il corpo è già
  decodificato e lasciarli produce pagine vuote o bloccate offline.
- Navigazione: rete-first con `cache: "no-store"` e fallback a `index.html`
  precachetto; asset: cache-first. Non intercettare richieste non-GET, cross-origin,
  fuori dallo scope o `sw.js`. Il service worker non va mai registrato in sviluppo.
- `beforeinstallprompt` è ascoltato a livello di modulo in `src/pwa.ts` (prima
  dell'avvio del gioco) e il pulsante `#install-btn` compare solo se disponibile.
- `FullscreenController` gestisce Fullscreen API e fallback webkit; `F` e i pulsanti
  in menu/pausa chiamano `toggle()`. `isStandaloneDisplay()` non deve considerare
  `(display-mode: fullscreen)` quando la Fullscreen API è attiva, altrimenti il
  pulsante si nasconde e non si riesce più a uscire dallo schermo intero.
- Le funzioni PWA richiedono HTTPS o `localhost`; su HTTP semplice il gioco deve
  restare utilizzabile online senza errori.

### Audio

- Nessun file audio: tutti i suoni sono sintetizzati in `GameAudio`.
- `audio.init()` va chiamato solo dopo un gesto utente (click su Start o Invio).
- In pausa il contesto audio viene sospeso; in ripresa va riattivato.
- I suoni d'impatto usano `sfxBus` (bypassano il filtro slow-motion), mentre
  motore, vento e pneumatici passano da `toneFilter`.

## Test e collaudo

### Test unitari

```bash
yarn test
```

I test coprono deformazione plastica (`applyDent`), frattura (`generateShards`,
`pickShardsByProximity`), helper di tempo, curva e soglie slow-motion
(`tests/slowmo.test.ts`), input touch (`tests/input.test.ts`), griglia/sterzo e abilità IA
(`tests/ai.test.ts`), risoluzione adattiva (`tests/performance.test.ts`), giri,
progresso e classifica di gara (`tests/race.test.ts`), prestazioni per integrità
(`tests/car-performance.test.ts`), meteo/budget pioggia e spruzzi (`tests/weather.test.ts`),
countdown di partenza (`tests/countdown.test.ts`), orbita touch della telecamera
(`tests/camera-look.test.ts`), strisciamento sui muretti (`tests/wall-scrape.test.ts`),
catalogo dei modelli auto (`tests/car-models.test.ts`), proiezione e orientamento
della minimappa (`tests/minimap.test.ts`) e aggiornamento PWA (`tests/pwa.test.ts`).
Aggiungete test per ogni nuova funzione pura; evitare test che dipendono da WebGL o DOM.

### Collaudo rapido nel browser

In console è esposta `window.__otto`:

```js
__otto.state()                                  // stato completo, incluso lastImpact
__otto.crash(110, 1, 25, -2.2, 0.968)           // auto lanciata verso il muretto
__otto.input({ throttle: 1, brake: 0, steer: 0, handbrake: false })
__otto.pause(); __otto.resume(); __otto.recover()
__otto.setQuality("high"); __otto.setQuality("low")
__otto.setWeather("night")                      // "sun" | "night" | "rain"
__otto.setCarModel("gt3")                       // "originale" | "gt3" | "lambo" | "ferrari" | "m3" | "panda" | "porsche" | "gclass"
__otto.skipCountdown()                          // salta il 3-2-1 e dà subito il via
__otto.setSlowMo(false)                         // disattiva/riattiva il rallentatore
__otto.setTouchControls(true)                   // forza/disattiva l'interfaccia touch
```

Per collaudare da desktop i comandi touch: aprire `/?touch=1` (o chiamare
`__otto.setTouchControls(true)`), verificare multi-touch, pausa, recupero,
camera e rotazione in verticale (overlay + pausa automatica).

Per PWA e fullscreen usare la build di produzione (`yarn build && yarn preview`,
non il server di sviluppo): verificare manifest senza errori, service worker
attivo, cache popolata, ricarica offline, ingresso/uscita da schermo intero con
pulsante e `F`, e layout di menu/pausa con i nuovi pulsanti anche a 568×320.

`crash(kmh, lato, angolo, posizioneLaterale, uPartenza)` è pensato per provare
regia, detriti e deformazioni senza percorrere mezzo giro. Per testare la fisica
senza rendering si può sospendere il loop (`cancelAnimationFrame(game.raf)`) e
chiamare `game.fixedUpdate(1/120, input)`; per il collaudo completo vanno però
simulati anche `director.update`, `effects.update` e `debris.update`.

Casi di regressione da controllare dopo modifiche a fisica/danni/camera:

1. Due giri puliti con guida automatizzata prudente: checkpoint, cronometro e
   passaggio sull'incrocio centrale devono funzionare senza falsi urti.
2. Urto lieve (circa 25–30 km/h): solo ammaccature, nessun distacco, niente slow-motion.
3. Urto laterale a 100–120 km/h: pannello e vetro si staccano, la camera mostra il lato colpito.
4. Urto frontale ad alta velocità: cofano/paraurti si deformano e si staccano,
   parabrezza in schegge, detriti fisici coerenti, rallentatore con inizio e fine corretti.
5. Pausa, ripresa, riavvio sessione, recupero auto (`R`), cambio qualità e muting audio.
6. Su touch: gas, freno e sterzo insieme (senza pulsante freno a mano), pausa/ripresa,
   rotazione in verticale con pausa automatica e nessun comando sotto l'overlay.
   Trascinando in un'area libera la visuale orbita attorno all'auto (anche con un dito
   su GAS/FRENO), resta sopra il piano stradale e al rilascio torna in inseguimento;
   un trascinamento iniziato su un pulsante non deve muovere la camera.
7. PWA: installazione disponibile, avvio offline dopo il primo caricamento,
   schermo intero da menu/pausa e uscita con `F` o gesture di sistema.
8. Crash derby: tutte le rivali partono dalla griglia, completano giri senza
   bloccarsi, si scontrano fisicamente tra loro e col giocatore, danneggiano e
   vengono riparate/riposizionate al reset; `__otto.state().rivals` le riepiloga.
9. Rallentatore: toggle in menu/pausa persistente; da spento nessun crash attiva
   cinema o timeScale < 1; da acceso le soglie ridotte evitano regie sui urti lievi.
10. Gara: marker con posizione e barra integrità sopra ogni rivale, `POS x/6` nel
    timer, prima auto sui giri previsti (8 otto, 5 GP) che chiude la gara con overlay e `NUOVA GARA`.
    Auto con integrità ridotta vanno più lentamente (giocatore e rivali); con
    integrità 0% non accelerano più e non recuperano.
11. Meteo: `SOLE` identico a prima; `NOTTE` con fari accesi su tutte le auto, lampioni
    fuori dal percorso illuminati e gioco leggibile; `PIOGGIA` con asfalto bagnato,
    pozze, pioggia visibile, spruzzi dalle ruote in movimento e velo bagnato dietro
    l'HUD che lascia libero il centro. Il cambio meteo funziona da menu, pausa e in
    gara, è persistente, non tocca fisica/punteggio e non fa crollare gli FPS né in
    `Prestazioni` né in `Alta`; su touch il layout di menu/pausa resta utilizzabile
    anche a 568×320.
12. Partenza: al via da menu, dopo `RIPARA E RICOMINCIA` o `NUOVA GARA` compaiono
    overlay 3-2-1-VIA! e semaforo sul gantry (rosso → verde). Con gas premuto durante
    il countdown l'auto resta ferma in griglia, cronometro e giri restano a zero e le
    rivali non partono; al verde parte la fisica, il verde resta ~1,2 s e poi overlay e
    semaforo si spengono. Pausa/ripresa durante il countdown riprende dal punto giusto;
    `__otto.crash()` e `__otto.skipCountdown()` saltano il countdown.
13. Avversari: in una gara simulata senza giocatore le rivali completano giri puliti
    senza recuperi ripetuti, con tempi diversi tra i profili (VIOLA/BIANCA più veloci,
    GIALLA costante ma con frenata più tardiva, VERDE più lenta); nessuna deve finire
    contro i muri a ogni curva o restare bloccata. Il test puro in `tests/ai.test.ts`
    verifica taglio curva e frenata cinematica.
14. Muretti: un urto a 4–12° a ~110 km/h non deve inchiodare l'auto: deve restare
    incollata al muro, slittare lungo esso con yaw stabile e perdere velocità in modo
    graduale (ancora ~60 km/h dopo 2,5 s), continuando a generare danno/scintille.
    Oltre ~15° l'assist non interviene e l'urto resta gestito dalla fisica normale.
15. Modelli auto: selettore `AUTO` in menu e pausa con tutte le otto carrozzerie
    visibili (su touch la striscia scorre in orizzontale), anteprima 3D aggiornata
    subito in menu, scelta persistente dopo il ricaricamento e descrizione coerente.
    Le rivali in griglia mostrano cinque carrozzerie diverse. Cambiando auto da pausa
    l'auto resta nella stessa posizione e velocità, viene riparata e non compaiono
    errori o detriti della carrozzeria precedente. Su tutte le varianti fari, luci
    posteriori, notte/pioggia, urti laterali/frontali, distacchi e riparazione
    funzionano; su PANDA 4X4 e GELÄNDE il tetto e i vetri alti vengono colpiti in modo
    coerente.

## Convenzioni di stile

- TypeScript strict, moduli ES, 2 spazi, punto e virgola, virgolette doppie.
- Import Three.js: `three` e `three/addons/...`; niente import CDN.
- Preferire helper puri e piccoli in `math.ts`, `deformation.ts`, `slowmo.ts`.
- Commenti brevi in italiano solo dove il perché non è ovvio (formule, vincoli fisici).
- Non lasciare console log nel codice di gioco; usare `__otto` o test per il debug.
- Non committare `node_modules/`, `dist/`, `.env*` (tranne `.env.example`) o file IDE/OS:
  sono già esclusi da `.gitignore`.
- `docs/screenshots/` è invece versionato e referenziato dal README.
