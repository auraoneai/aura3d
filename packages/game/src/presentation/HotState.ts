/**
 * Hot-Reload State Preservation (`createHotState`, `preserveHotState`) and live
 * AI-activity event dispatch (`emitAiActivity`) for Vite HMR sessions.
 */

import { PRESENTATION_ACTIVITY_EVENT, type PresentationActivityInput } from "./PresentationMode.js";

/** Process-global Symbol key backing cross-reload state preservation. */
export const HOT_STATE_STORE_SYMBOL = Symbol.for("aura3d.hotState.v1");

/** Structural subset of Vite's `import.meta.hot` context (no `vite/client` type dependency). */
export interface ViteHotContext {
  readonly data?: Record<string, unknown>;
  dispose?(cb: (data: Record<string, unknown>) => void): void;
  accept?(...args: unknown[]): void;
}

export interface HotStateHandle<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): T;
  patch(partial: Partial<T>): T;
  reset(): T;
  clear(): void;
  /** Hydration count: `0` on cold load, increments by `1` on each HMR reload hydration. */
  readonly version: number;
}

export interface PreserveHotStateHandle<T> {
  readonly restored: boolean;
  readonly state?: T;
  clear(): void;
}

interface StoredHotEntry<T> {
  value: T;
  version: number;
}

function getGlobalHotStore(): Map<string, StoredHotEntry<unknown>> {
  const root = globalThis as Record<PropertyKey, unknown>;
  let store = root[HOT_STATE_STORE_SYMBOL] as Map<string, StoredHotEntry<unknown>> | undefined;
  if (!(store instanceof Map)) {
    store = new Map<string, StoredHotEntry<unknown>>();
    root[HOT_STATE_STORE_SYMBOL] = store;
  }
  return store;
}

function isStoredEntry<T>(value: unknown): value is StoredHotEntry<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "value" in value &&
    typeof (value as StoredHotEntry<unknown>).version === "number"
  );
}

function cloneInitial<T>(value: T): T {
  if (Array.isArray(value)) return [...value] as unknown as T;
  if (typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype) {
    return { ...(value as Record<string, unknown>) } as T;
  }
  return value;
}

/**
 * Creates a typed state handle that survives Vite HMR module reloads via both `hot.data`
 * (when `import.meta.hot` is passed) and a process-global `Symbol.for("aura3d.hotState.v1")` store.
 *
 * `version` starts at `0` on cold load and increments on each HMR reload hydration.
 */
export function createHotState<T>(
  id: string,
  initialState: T,
  hot?: ViteHotContext
): HotStateHandle<T> {
  const store = getGlobalHotStore();
  const dataKey = `aura3d:hotState:${id}`;
  const hotDataEntry = hot?.data ? hot.data[dataKey] : undefined;
  const globalEntry = store.get(id);

  let currentValue: T;
  let version: number;
  let cleared = false;

  if (isStoredEntry<T>(hotDataEntry)) {
    currentValue = hotDataEntry.value;
    version = hotDataEntry.version + 1;
  } else if (globalEntry !== undefined) {
    currentValue = globalEntry.value as T;
    version = globalEntry.version + 1;
  } else {
    currentValue = cloneInitial(initialState);
    version = 0;
  }

  const persist = (): void => {
    const entry: StoredHotEntry<T> = { value: currentValue, version };
    store.set(id, entry);
    if (hot?.data !== undefined) {
      hot.data[dataKey] = entry;
    }
  };

  persist();

  if (typeof hot?.dispose === "function") {
    hot.dispose((data) => {
      if (cleared) {
        delete data[dataKey];
        store.delete(id);
        return;
      }
      const entry: StoredHotEntry<T> = { value: currentValue, version };
      data[dataKey] = entry;
      store.set(id, entry);
    });
  }

  return {
    get(): T {
      return currentValue;
    },
    set(next: T | ((prev: T) => T)): T {
      cleared = false;
      currentValue = typeof next === "function" ? (next as (prev: T) => T)(currentValue) : next;
      persist();
      return currentValue;
    },
    patch(partial: Partial<T>): T {
      cleared = false;
      if (typeof currentValue === "object" && currentValue !== null && !Array.isArray(currentValue)) {
        currentValue = { ...(currentValue as Record<string, unknown>), ...(partial as Record<string, unknown>) } as T;
      } else {
        currentValue = partial as unknown as T;
      }
      persist();
      return currentValue;
    },
    reset(): T {
      cleared = false;
      currentValue = cloneInitial(initialState);
      persist();
      return currentValue;
    },
    clear(): void {
      cleared = true;
      store.delete(id);
      if (hot?.data !== undefined) {
        delete hot.data[dataKey];
      }
    },
    get version(): number {
      return version;
    }
  };
}

/**
 * One-line Vite HMR drop-in: restores state captured during the previous module's `hot.dispose`
 * and registers a fresh `hot.dispose` capture hook for the next reload.
 */
export function preserveHotState<T>(
  hot: ViteHotContext | undefined,
  key: string,
  capture: () => T,
  restore: (state: T) => void
): PreserveHotStateHandle<T> {
  const store = getGlobalHotStore();
  const globalKey = `preserve:${key}`;
  const dataKey = `aura3d:preserve:${key}`;
  const hotDataEntry = hot?.data ? hot.data[dataKey] : undefined;
  const globalEntry = store.get(globalKey);

  let restored = false;
  let restoredState: T | undefined;
  let prevVersion = 0;
  let cleared = false;

  if (isStoredEntry<T>(hotDataEntry)) {
    restored = true;
    restoredState = hotDataEntry.value;
    prevVersion = hotDataEntry.version;
    restore(restoredState);
  } else if (globalEntry !== undefined) {
    restored = true;
    restoredState = globalEntry.value as T;
    prevVersion = globalEntry.version;
    restore(restoredState);
  }

  if (typeof hot?.dispose === "function") {
    hot.dispose((data) => {
      if (cleared) {
        delete data[dataKey];
        store.delete(globalKey);
        return;
      }
      const snapshot = capture();
      const entry: StoredHotEntry<T> = { value: snapshot, version: prevVersion + 1 };
      data[dataKey] = entry;
      store.set(globalKey, entry);
    });
  }

  const clear = (): void => {
    cleared = true;
    store.delete(globalKey);
    if (hot?.data !== undefined) {
      delete hot.data[dataKey];
    }
  };

  return {
    get restored() {
      return restored;
    },
    get state() {
      return restoredState;
    },
    clear
  };
}

/**
 * Dispatches an `"aura3d:ai-activity"` CustomEvent on `window` so any mounted
 * Presentation Mode HUD displays the live AI tool update. Safe no-op outside browser contexts.
 */
export function emitAiActivity(detail: PresentationActivityInput): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    if (typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent<PresentationActivityInput>(PRESENTATION_ACTIVITY_EVENT, { detail }));
    } else if (typeof Event === "function") {
      const ev = new Event(PRESENTATION_ACTIVITY_EVENT) as Event & { detail?: PresentationActivityInput };
      ev.detail = detail;
      window.dispatchEvent(ev);
    }
  } catch {
    /* ignore dispatch errors in non-standard environments */
  }
}
