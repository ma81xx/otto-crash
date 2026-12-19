/**
 * Catalogo dei modelli di auto selezionabili dal giocatore.
 * I nomi sono originali e descrivono lo stile della carrozzeria, senza marchi reali.
 */
export const CAR_MODEL_IDS = ["originale", "gt3", "lambo", "ferrari", "m3", "panda", "porsche", "gclass"] as const;

export type CarModelId = (typeof CAR_MODEL_IDS)[number];

export interface CarModelInfo {
  id: CarModelId;
  /** Nome breve mostrato nei pulsanti di scelta. */
  name: string;
  /** Categoria mostrata sotto il selettore. */
  category: string;
  /** Descrizione di una riga per menu e pausa. */
  tagline: string;
  /** Verniciatura predefinita del giocatore. */
  paint: number;
}

export const CAR_MODELS: Record<CarModelId, CarModelInfo> = {
  originale: {
    id: "originale",
    name: "STRADALE",
    category: "SUPERCAR V8",
    tagline: "La coupé originale: motore centrale, assetto da pista e carrozzeria scolpita.",
    paint: 0xd91f2c,
  },
  gt3: {
    id: "gt3",
    name: "GT3 CORSA",
    category: "GT DA CORSA",
    tagline: "Coupé da competizione con alettone maggiorato, roll-bar, splitter e livrea a strisce.",
    paint: 0xf2f1ec,
  },
  lambo: {
    id: "lambo",
    name: "TORO V12",
    category: "SUPERCAR V12",
    tagline: "Cuneo estremo, linee taglienti, prese d'aria enormi e coda alta in carbonio.",
    paint: 0x9bdc24,
  },
  ferrari: {
    id: "ferrari",
    name: "ROSSA GT",
    category: "SUPERCAR V8",
    tagline: "Rosso corsa, curve morbide, fiancate scavate e doppi fanali rotondi.",
    paint: 0xd4161e,
  },
  m3: {
    id: "m3",
    name: "M-SPORT",
    category: "BERLINA SPORTIVA",
    tagline: "Berlina a trazione posteriore con doppio rene, tetto carbonio e quattro scarichi.",
    paint: 0x3f78d4,
  },
  panda: {
    id: "panda",
    name: "PANDA 4X4",
    category: "UTILITARIA",
    tagline: "Piccola, alta e squadrata: paraurti in plastica, barre sul tetto e tanto vetro.",
    paint: 0xf3f0e7,
  },
  porsche: {
    id: "porsche",
    name: "TARGA GT",
    category: "SUPERCAR",
    tagline: "Silhouette a goccia, passaruota generosi, tettuccio scuro e coda larga.",
    paint: 0xc7cdd3,
  },
  gclass: {
    id: "gclass",
    name: "GELÄNDE",
    category: "SUV DI LUSSO",
    tagline: "Fuoristrada di lusso squadrato: tetto piatto, tre barre sul muso e ruota di scorta.",
    paint: 0x2f3b34,
  },
};

export const CAR_MODEL_LIST: readonly CarModelInfo[] = CAR_MODEL_IDS.map((id) => CAR_MODELS[id]);

export function isCarModelId(value: unknown): value is CarModelId {
  return typeof value === "string" && (CAR_MODEL_IDS as readonly string[]).includes(value);
}

/** Legge la scelta salvata; qualunque valore sconosciuto torna alla coupé originale. */
export function parseCarModel(value: string | null | undefined): CarModelId {
  return isCarModelId(value) ? value : "originale";
}

/** Passo successivo/precedente nel catalogo, con wrap-around. */
export function cycleCarModel(current: CarModelId, delta: 1 | -1): CarModelId {
  const index = CAR_MODEL_IDS.indexOf(current);
  const next = (index + delta + CAR_MODEL_IDS.length) % CAR_MODEL_IDS.length;
  return CAR_MODEL_IDS[next];
}
