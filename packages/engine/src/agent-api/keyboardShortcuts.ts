/** The game input capture listener runs before focused overlay handlers. */
const shortcuts = new WeakMap<EventTarget, (event: KeyboardEvent) => boolean>();

export function registerOverlayKeys(target: EventTarget, accepts: (event: KeyboardEvent) => boolean): () => void {
  shortcuts.set(target, accepts);
  return () => { shortcuts.delete(target); };
}

export function isOverlayKey(event: KeyboardEvent): boolean {
  const target = event.composedPath?.()[0] ?? event.target;
  return target ? shortcuts.get(target)?.(event) === true : false;
}
