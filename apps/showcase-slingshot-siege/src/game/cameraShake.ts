/**
 * Camera shake for hits and collapses. It used to jump to a new random place every frame, on top of a 10 Hz wobble: a flicker
 * that swung bright walls against the sea up to nine times a second (WCAG 2.3.1) and switched the motion smear on and off.
 * This one is a slow, heavy sway: the same push, one direction at a time, the same at any frame rate.
 */
export const SHAKE = { metres: 0.11, hz: [1.15, 0.9, 0.7] as const, attackSeconds: 0.07 } as const;

export interface CameraShake {
  /** Offset of the camera this frame, metres; the returned array is reused. `trauma` runs from 0 to 1.6. */
  step(dt: number, trauma: number): readonly [number, number, number];
}

export function createSiegeShake(): CameraShake {
  const out: [number, number, number] = [0, 0, 0];
  let seconds = 0, size = 0;
  return {
    step(dt, trauma) {
      const want = Math.min(1.6, Math.max(0, trauma)) ** 2 * SHAKE.metres;
      // From rest every shake starts at the middle and grows, so a hit never makes the picture jump.
      if (size < 1e-4) { size = 0; seconds = 0; }
      if (dt > 0) {
        seconds += dt;
        size = want > size ? size + (want - size) * (1 - Math.exp(-dt / SHAKE.attackSeconds)) : want;
      }
      for (let i = 0; i < 3; i++) out[i] = size * Math.sin(2 * Math.PI * SHAKE.hz[i]! * seconds);
      return out;
    }
  };
}
