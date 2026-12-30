/** Scale a hidden marker is parked at. */
export const HIDDEN_SCALE = 0.0001;

interface MarkerHandle {
  readonly visible?: boolean;
  setScale(scale: number): MarkerHandle;
  setVisible(visible: boolean): MarkerHandle;
}

/** Hides a marker once. The trail dots and putt arrows are hidden for most of a round, and every write to a node costs the engine work. */
export function hideMarker(handle: MarkerHandle | null | undefined): void {
  if (handle && handle.visible !== false) handle.setScale(HIDDEN_SCALE).setVisible(false);
}
