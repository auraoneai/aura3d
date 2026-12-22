/**
 * The app-owned asset event channel without its emitting side, for the app facade every startup chunk carries.
 * `assetEvents.ts` adds the redacting emitters when a loader or the core app takes the channel.
 */
import type { AuraAssetErrorEvent, AuraAssetProgressEvent } from "./nodes/types/runtime.js";

export interface AuraAppAssetEventHandlers {
  readonly onAssetProgress?: (event: AuraAssetProgressEvent) => void;
  readonly onAssetError?: (event: AuraAssetErrorEvent) => void;
}

export interface AuraAppAssetEventChannel {
  /** Aborted when this owner closes, independently of every other app. */
  readonly signal: AbortSignal;
  readonly handlers: Set<AuraAppAssetEventHandlers>;
  subscribe(handlers: AuraAppAssetEventHandlers): () => void;
  dispose(): void;
}

export function openAssetEventChannel(initial?: AuraAppAssetEventHandlers): AuraAppAssetEventChannel {
  const handlers = new Set<AuraAppAssetEventHandlers>();
  const controller = new AbortController();
  const { signal } = controller;
  const subscribe = (listener: AuraAppAssetEventHandlers): (() => void) => {
    if (signal.aborted || (!listener.onAssetProgress && !listener.onAssetError)) return () => {};
    handlers.add(listener);
    return () => { handlers.delete(listener); };
  };
  if (initial) subscribe(initial);
  return {
    signal,
    handlers,
    subscribe,
    dispose() {
      handlers.clear();
      controller.abort();
    }
  };
}

export const assetEventChannels = new WeakMap<object, AuraAppAssetEventChannel>();

/** Associates a unique app with its channel after the app object is created. */
export function bindAssetEventChannel(app: object, channel: AuraAppAssetEventChannel): void {
  const previous = assetEventChannels.get(app);
  if (previous !== channel) previous?.dispose();
  assetEventChannels.set(app, channel);
}

export function unbindAssetEventChannel(app: object): void {
  const channel = assetEventChannels.get(app);
  assetEventChannels.delete(app);
  channel?.dispose();
}
