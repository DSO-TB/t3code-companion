import { create } from "zustand";

import { isElectron } from "../../env";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  stylesLoaded,
  trackWindowButtons,
} from "../../threadPopoutStore";

/**
 * The companion window: an empty desktop window this page draws the companion into, the way a
 * thread pop-out works. It shares this page's connections and state, so it is not a second client.
 * Desktop only, for the same reason pop-outs are: a browser freezes a covered page's frames.
 */
export interface CompanionWindow {
  readonly name: string;
  readonly window: Window;
  /** Where React draws the companion. */
  readonly root: HTMLElement;
  /** Where the companion's menus, popovers, tooltips and dialogs mount. */
  readonly popups: HTMLElement;
  readonly stopMirroringStyles: () => void;
}

export const useCompanionWindowStore = create<{ readonly current: CompanionWindow | null }>(() => ({
  current: null,
}));

export const companionWindowSupported = isElectron;

const AUTO_OPEN_STORAGE_KEY = "t3code.companion.openAtLaunch";

export function readCompanionAutoOpen(): boolean {
  try {
    return localStorage.getItem(AUTO_OPEN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeCompanionAutoOpen(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_OPEN_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Storage can be unavailable; the choice then lasts only for this session.
  }
}

// `window.open` reuses a window that has the same name, and a closing window keeps its name for a
// moment, so each open uses a fresh one.
let opened = 0;
let opening: Promise<boolean> | null = null;

/** Raises the companion window, and says whether there is one. */
export function revealCompanionWindow(): boolean {
  const current = useCompanionWindowStore.getState().current;
  if (current !== null) void window.desktopBridge?.revealThreadPopout(current.name);
  return current !== null;
}

/** Opens the companion window, or raises the one already open. False when no window was made. */
export function openCompanionWindow(): Promise<boolean> {
  if (!companionWindowSupported) return Promise.resolve(false);
  if (revealCompanionWindow()) return Promise.resolve(true);
  opening ??= openNewCompanionWindow().finally(() => {
    opening = null;
  });
  return opening;
}

async function openNewCompanionWindow(): Promise<boolean> {
  opened += 1;
  const name = `t3-companion:${opened}`;
  // The desktop app opens only the blank windows the page announces first.
  await window.desktopBridge?.allowThreadPopout(name);
  const child = window.open("about:blank", name, "popup");
  if (child === null) return false;
  makeNodesWithThisDocument(child.document);
  const stopDocument = mirrorDocumentStyles(child.document);
  const stopWindowButtons = trackWindowButtons(child.document, name);
  const stopMirroringStyles = () => {
    stopDocument();
    stopWindowButtons();
  };
  const closed = new Promise<"closed">((resolve) => {
    child.addEventListener("pagehide", () => resolve("closed"), { once: true });
  });
  const ready = await Promise.race([
    Promise.all([import("../../pierre-icons"), stylesLoaded(child.document)]),
    closed,
  ]);
  if (ready === "closed" || child.closed) {
    stopMirroringStyles();
    return false;
  }
  // File icons point at a sprite, which they find only in their own document.
  ready[0].ensurePierreIconSprite(child.document);
  const companion: CompanionWindow = {
    name,
    window: child,
    root: createPopoutContainer(child.document),
    popups: createPopoutContainer(child.document),
    stopMirroringStyles,
  };
  child.addEventListener("pagehide", () => {
    if (useCompanionWindowStore.getState().current === companion) closeCompanionWindow();
  });
  useCompanionWindowStore.setState({ current: companion });
  return true;
}

export function closeCompanionWindow(): void {
  const current = useCompanionWindowStore.getState().current;
  if (current === null) return;
  useCompanionWindowStore.setState({ current: null });
  current.stopMirroringStyles();
  current.window.close();
}
