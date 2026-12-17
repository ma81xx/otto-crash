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
  fullscreen.ts             Fullscreen API, stato schermo intero/PWA standalone
  track.ts                  circuito a otto, ribbon, barriere, ponte, gantry, collider statici
  environment.ts            cielo shader, luci, prato, colline, alberi, tribuna, torri
  car.ts                    fisica auto, telemetria, danni, dettaglio pannelli, frattura vetri
  car-model.ts              geometria procedurale auto, pannelli, materiali, ruote, roll-bar
  deformation.ts            funzione pura di ammaccatura plastica (testata)
  fracture.ts               frammentazione griglie in schegge (testata)
  debris.ts                 corpi rigidi di detriti: spawn, limiti, scadenze, pulizia
  effects.ts                particelle, lampi, segni di gomma
  audio.ts                  sintesi Web Audio
  camera.ts                 inseguimento, menu, regia slow-motion
  slowmo.ts                 curva temporale del rallentatore (testata)
  input.ts                  tastiera e stato touch con assi smorzati
  touch.ts                  comandi touch multi-dito e rilevamento dispositivo
  ui.ts                     aggiornamento DOM/HUD e pulsanti
  textures.ts               texture procedurali canvas
  math.ts                   helper numerici e formattazione
tests/deformation.test.ts   test unitari su deformazione, frattura, tempo
tests/input.test.ts         test unitari su input touch e smorzamento assi
docs/screenshots/           screenshot usati nel README (versionati)
```

## Flusso di gioco

1. `main.ts` inizializza Rapier e i font, poi crea `Game` e avvia il loop.
2. `Game.frame()` accumula tempo reale × `director.timeScale` e chiama
   `fixedUpdate()` a passi fissi di `1/120` s (massimo 8 passi per frame).
3. `fixedUpdate()` esegue in ordine:
   - `car.preStep()` → controlli, forze, `vehicle.updateVehicle()`
   - `world.step(eventQueue)`
   - `car.postStep()` → sync grafico, ruote, telemetria, effetti continui
   - `processContactEvents()` → legge gli eventi di forza e accumula `ContactBurst`
   - `finalizeContactBursts()` → applica danni, punteggio, audio, slow-motion
   - `updateProgress()` → giri, checkpoint, settori
   - `updateRecoveryCheck()` → recupero automatico se ribaltata o caduta
4. `director.update()` lavora in tempo reale: gestisce camera, shake e `timeScale`.
5. `Game.frame()` aggiorna effetti, detriti, HUD, audio e ambiente, poi renderizza
   (composer con bloom in qualità alta, render diretto in qualità prestazioni).

## Regole importanti

### Fisica e collisioni

- Non cambiare il passo fisso (`PHYSICS_STEP = 1/120`) senza rivedere tuning e test.
- Le ruote usano `QueryFilterFlags.EXCLUDE_SENSORS` e gruppi di collisione che
  colpiscono solo il mondo (`RAY_GROUPS`); non far interagire i ray-cast con detriti o vetri.
- I contatti dell'auto sono letti da `EventQueue.drainContactForceEvents`; solo i
  collider statici mappati in `Track.staticSurfaces` (`wall`, `pillar`) generano danni.
  I contatti con `road`, detriti o vetri vanno ignorati.
- **Punto d'impatto:** va congelato nello spazio locale dell'auto *al momento
  dell'urto* (vedi `processContactEvents` → `burst.lx/ly/lz`). Non riconvertire un
  punto world usando la posa dell'auto dopo che si è mossa: il pannello verrebbe
  scelto male e le ammaccature non colpirebbero i vertici giusti.
- La direzione dell'ammaccatura è "verso l'interno" dell'auto, cioè dal punto di
  contatto verso il centro del telaio (`localInward`).
- La gravità `severity` è un delta-v equivalente: `totalDv * COLLISION_GAIN`
  (`COLLISION_GAIN = 0.5` in `game.ts`). Le soglie di distacco sono in
  `car-model.ts`. Ritoccare insieme soglie, gain, HUD e test se si cambia il bilanciamento.
- La forza aerodinamica usa `body.resetForces(true)` prima di `addForce`: le forze
  Rapier persistono tra i passi se non vengono azzerate.
- I corpi dell'auto hanno `setCanSleep(false)` e CCD attivo; i detriti hanno limiti
  di conteggio e TTL in `DebrisSystem`.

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
- Le schegge di vetro sono geometrie temporanee (`disposeGeometry: true`); i
  pannelli e le parti originali **non** vanno mai eliminati con `dispose()`.
- I vetri si frantumano per vicinanza diretta o per propagazione dell'urto
  (soglie in `car.applyLocalImpact`).

### Camera e slow-motion

- Il rallentatore rallenta solo la simulazione: la telecamera e il suo orologio
  restano in secondi reali. Non moltiplicare `realDt` della camera per `timeScale`.
- La regia sceglie tra `orbit`, `low`, `crane`, `close` in `CameraDirector.trigger()`.
  Per gli urti laterali la camera deve stare dal lato dell'impatto (la parte lesa
  deve essere visibile); non reintrodurre `low` per gli urti laterali senza verifica.
- Il cooldown evita rallentatori continui. Un urto lieve non deve attivare la regia
  se non ci sono detriti, vetri rotti o danno critico.
- La camera non deve mai scendere sotto il piano stradale: usare
  `track.groundHeightNear(pos, referenceGroundY)` per gestire il cavalcavia.
- `director.debugNextShot` serve solo ai collaudi automatici; non usarlo nel gameplay.

### Grafica, materiali, UI

- La geometria dell'auto, le texture e l'ambiente sono **procedurali**. Non
  introdurre modelli GLTF o texture remote senza una richiesta esplicita.
- I pannelli verniciati usano `MeshPhysicalMaterial` con attributi `color` e
  `aDamage` e shader injection in `car-model.ts`; se si cambia il nome degli
  attributi, aggiornare `buildGridGeometry`, `deformPanel` e `repair`.
- Le ruote sono figlie di `carGroup`; gli indicatori di direzione/sterzo sono
  aggiornati in `car.updateWheelVisuals()`.
- Il menu, l'HUD e la pausa sono in `index.html` + `styles.css` + `ui.ts`. Le
  classi `.is-hidden`, `.cinema-active`, `.is-active`, `.is-touch` sono usate da
  `ui.ts` e `game.ts`: non rinominarle senza aggiornare entrambi i lati. I testi
  alternativi desktop/touch usano `.desktop-only` e `.touch-only`.
- Il cluster `.drive-hud` contiene la velocità **solo digitale** (`#speed-value`) e
  il contagiri circolare (`#rpm-value` / `#rpm-arc`, scala 800–8000 giri/min, zona
  rossa oltre 6800). Non rimettere l'arco sulla velocità. Su touch il cluster sta
  in alto al centro per non coprire l'auto; su desktop in basso a sinistra.
- La qualità grafica predefinita è `low` (**Prestazioni**) con chiave
  `otto.quality.v2`; i pulsanti `.seg-btn[data-quality]` aggiornano `.is-active` e
  `aria-pressed`. `Alta` attiva ombre, composer/bloom e DPR maggiore.
- Tutto il testo mostrato al giocatore è in italiano. Titoli e caption usano
  Barlow Condensed; testi e numeri secondari usano Inter (font locali in `public/fonts`).
- Il gioco è pensato per desktop con tastiera e smartphone Android in orizzontale.
  Non introdurre dipendenze mobile senza richiesta.

### Input e touch

- `InputController` fonde tastiera e stato touch (`setTouchState` /
  `clearTouchState`). Nel loop si campiona sempre `input.sample()`, senza leggere
  direttamente il DOM.
- Lo sterzo ha due filtri di reattività: input (`damp` 16 in ingresso, 20 al
  rilascio in `input.ts`) e angolo ruote (`18`/`20` in `car.ts`). Insieme danno
  circa metà sterzata in 100 ms: non riportarli ai vecchi valori lenti (5.6/6.2)
  senza una verifica esplicita della reattività.
- `TouchControls` traccia i pointer per `pointerId`: ogni pulsante di guida deve
  restare premuto insieme agli altri (multi-touch) e rilasciare su `pointerup`,
  `pointercancel`, `lostpointercapture`, blur e `visibilitychange`.
- I comandi touch compaiono con `.app.is-touch`; il rilevamento è in
  `prefersTouchControls()` (`?touch=1` / `?touch=0` forzano la scelta nel collaudo).
- In verticale su touch `#rotate-hint` copre il gioco e `Game.onResize` mette in
  pausa la sessione: non lasciare correre la fisica sotto l'overlay.
- Usare `env(safe-area-inset-*)` per comandi e overlay; non bloccare lo scroll di
  menu e pausa. In orizzontale l'HUD touch resta compatta e il cluster di guida
  (velocità digitale + contagiri) va in alto al centro, lontano dall'auto e dai
  comandi; non rimetterlo al centro in basso.

### PWA e fullscreen

- `public/manifest.webmanifest` usa percorsi relativi (`start_url`/`scope` `./`) per
  restare compatibile con `base: "./"` di Vite. `display: "fullscreen"`,
  `orientation: "landscape"`, icone 192/512 `any` e una 512 `maskable`.
- `public/sw.js` viene registrato solo in produzione da `src/pwa.ts`. Precarica
  `index.html`, `fonts.css`, i bundle con hash letti dall'HTML, i font e le icone.
  Se si aggiungono asset critici o font, aggiornare `CORE_FILES`/il parsing o il
  precache. Incrementare `CACHE_NAME` quando cambia la strategia di cache.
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
`pickShardsByProximity`), helper di tempo, curva slow-motion e input touch
(`tests/input.test.ts`). Aggiungete test per ogni nuova funzione pura; evitare
test che dipendono da WebGL o DOM.

### Collaudo rapido nel browser

In console è esposta `window.__otto`:

```js
__otto.state()                                  // stato completo, incluso lastImpact
__otto.crash(110, 1, 25, -2.2, 0.968)           // auto lanciata verso il muretto
__otto.input({ throttle: 1, brake: 0, steer: 0, handbrake: false })
__otto.pause(); __otto.resume(); __otto.recover()
__otto.setQuality("high"); __otto.setQuality("low")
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
   passaggio sul cavalcavia devono funzionare senza falsi urti.
2. Urto lieve (circa 25–30 km/h): solo ammaccature, nessun distacco, niente slow-motion.
3. Urto laterale a 100–120 km/h: pannello e vetro si staccano, la camera mostra il lato colpito.
4. Urto frontale ad alta velocità: cofano/paraurti si deformano e si staccano,
   parabrezza in schegge, detriti fisici coerenti, rallentatore con inizio e fine corretti.
5. Pausa, ripresa, riavvio sessione, recupero auto (`R`), cambio qualità e muting audio.
6. Su touch: gas e sterzo insieme, freno a mano, pausa/ripresa, rotazione in
   verticale con pausa automatica e nessun comando sotto l'overlay.
7. PWA: installazione disponibile, avvio offline dopo il primo caricamento,
   schermo intero da menu/pausa e uscita con `F` o gesture di sistema.

## Convenzioni di stile

- TypeScript strict, moduli ES, 2 spazi, punto e virgola, virgolette doppie.
- Import Three.js: `three` e `three/addons/...`; niente import CDN.
- Preferire helper puri e piccoli in `math.ts`, `deformation.ts`, `slowmo.ts`.
- Commenti brevi in italiano solo dove il perché non è ovvio (formule, vincoli fisici).
- Non lasciare console log nel codice di gioco; usare `__otto` o test per il debug.
- Non committare `node_modules/`, `dist/`, `.env*` (tranne `.env.example`) o file IDE/OS:
  sono già esclusi da `.gitignore`.
- `docs/screenshots/` è invece versionato e referenziato dal README.
