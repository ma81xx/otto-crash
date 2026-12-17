type VendorDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type VendorElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export interface FullscreenState {
  supported: boolean;
  active: boolean;
  standalone: boolean;
}

export function isFullscreenSupported(): boolean {
  const doc = document as VendorDocument;
  return Boolean(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? false);
}

export function isFullscreenActive(): boolean {
  const doc = document as VendorDocument;
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null);
}

/** True quando il gioco gira come PWA installata (fullscreen/standalone) o su iOS in modalità app. */
export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const matches = (query: string): boolean =>
    typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  // Con la Fullscreen API attiva alcuni browser segnalano anche
  // `(display-mode: fullscreen)`: in quel caso non è una PWA installata e
  // il pulsante e la scorciatoia devono poter uscire dallo schermo intero.
  const appFullscreen = matches("(display-mode: fullscreen)") && !isFullscreenActive();
  return appFullscreen || matches("(display-mode: standalone)") || iosStandalone;
}

export function readFullscreenState(): FullscreenState {
  return {
    supported: isFullscreenSupported(),
    active: isFullscreenActive(),
    standalone: isStandaloneDisplay(),
  };
}

/**
 * Gestisce la Fullscreen API (con fallback webkit) e notifica i cambi di stato,
 * compresi quelli causati dal tasto Indietro o dalle gesture di sistema Android.
 */
export class FullscreenController {
  private attached = false;
  private readonly mediaQueries: MediaQueryList[] = [];
  private readonly onChange: (state: FullscreenState) => void;

  constructor(onChange: (state: FullscreenState) => void) {
    this.onChange = onChange;
  }

  get state(): FullscreenState {
    return readFullscreenState();
  }

  get canToggle(): boolean {
    const state = this.state;
    return state.supported && !state.standalone;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    document.addEventListener("fullscreenchange", this.handleChange);
    document.addEventListener("webkitfullscreenchange", this.handleChange);
    if (typeof window.matchMedia === "function") {
      for (const query of ["(display-mode: fullscreen)", "(display-mode: standalone)"]) {
        const media = window.matchMedia(query);
        media.addEventListener?.("change", this.handleChange);
        this.mediaQueries.push(media);
      }
    }
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    document.removeEventListener("fullscreenchange", this.handleChange);
    document.removeEventListener("webkitfullscreenchange", this.handleChange);
    for (const media of this.mediaQueries) media.removeEventListener?.("change", this.handleChange);
    this.mediaQueries.length = 0;
  }

  sync(): void {
    this.handleChange();
  }

  async toggle(): Promise<boolean> {
    if (!this.canToggle) return false;
    const doc = document as VendorDocument;
    try {
      if (isFullscreenActive()) {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } else {
        const root = document.documentElement as VendorElement;
        if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: "hide" });
        else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
      }
      return isFullscreenActive();
    } catch {
      return false;
    } finally {
      this.handleChange();
    }
  }

  private readonly handleChange = (): void => {
    this.onChange(readFullscreenState());
  };
}
