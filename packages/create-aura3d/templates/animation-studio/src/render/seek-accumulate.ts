/**
 * seek-accumulate.ts — page side of ExplainerMotion Part II LR-WP-8 (`__auraSeekAccumulate__`).
 *
 * `createSeekAccumulate(hooks)` returns `(t, offsets) => Promise<SeekAccumulateResult>`:
 *  1. for each offset, seek deterministically to `t + offset` and read the unlabeled frame — linear HDR
 *     when the host supplies `captureLinear` and it succeeds, otherwise the display-referred frame;
 *  2. accumulate in float and divide (`accumulateLinear` → tone-map once, or `accumulateDisplay`);
 *  3. pose the frame's own time `t` for the seek proof and a label layer (see seek order below);
 *  4. composite the world labels over the accumulated image (labels are never motion-blurred).
 */
import { accumulateDisplay, accumulateLinear, toneMapLinearToDisplay } from "./temporal-shutter";

export interface RgbaFrame<T extends Uint8Array | Uint8ClampedArray | Float32Array> {
  readonly width: number;
  readonly height: number;
  readonly data: T;
}

export interface SeekAccumulateHooks<P> {
  /** Pose and render the frame at `time` (calls the virtual clock), returning the host's seek proof. */
  seek(time: number): Promise<P>;
  /** Display-referred RGBA8 pixels of the frame just rendered, without burned labels. */
  captureDisplay(): Promise<RgbaFrame<Uint8Array | Uint8ClampedArray>>;
  /** Linear HDR RGBA float pixels of the frame just rendered; omit or return null when unavailable. */
  captureLinear?(): Promise<RgbaFrame<Float32Array> | null>;
  /** Why linear capture is unavailable on this host (recorded in the manifest warning). */
  readonly linearUnavailableReason?: string;
  /** Burn the frame's world labels onto a PNG data URL (posed at `t`). */
  burnLabels(dataUrl: string): Promise<string>;
  /** True when seeking backwards resets a simulation clock (aura-app host): visit times in ascending order. */
  readonly statefulSeek?: boolean;
  /** Exposure applied before the single tone-map on the linear path (default 1). */
  readonly exposure?: number;
}

export interface SeekAccumulateResult<P> {
  readonly proof: P;
  readonly dataUrl: string;
  readonly subframes: number;
  readonly space: "linear-hdr" | "display";
  readonly warning?: string;
}

function encodePng(frame: RgbaFrame<Uint8ClampedArray>): string {
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("seek-accumulate: 2D canvas unavailable");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
  return canvas.toDataURL("image/png");
}

/** Decode a PNG data URL into RGBA8 pixels (hosts that capture via screenshots use this). */
export async function decodeDataUrlRgba(dataUrl: string): Promise<RgbaFrame<Uint8ClampedArray>> {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("seek-accumulate: 2D canvas unavailable");
    ctx.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
  } finally {
    bitmap.close();
  }
}

function transparentPng(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.toDataURL("image/png");
}

async function compositeOver(base: string, layer: string, width: number, height: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("seek-accumulate: 2D canvas unavailable");
  for (const src of [base, layer]) {
    const img = new Image();
    img.src = src;
    await img.decode();
    ctx.drawImage(img, 0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

/**
 * Seek order: when `statefulSeek` (the aura-app host steps a simulation clock and resets it on any
 * rewind) the centre time is visited in ascending order between the subframes, so a frame never
 * seeks backwards; the host is left posed at the last subframe. Otherwise (stateless pose) the
 * subframes run first and a final seek re-poses the frame's own time for rig and label sampling.
 */
export function createSeekAccumulate<P>(hooks: SeekAccumulateHooks<P>): (time: number, offsets: readonly number[]) => Promise<SeekAccumulateResult<P>> {
  let linearBroken: string | undefined = hooks.captureLinear ? undefined : hooks.linearUnavailableReason ?? "host exposes no linear HDR readback";
  return async (time, offsets) => {
    const list = [...(offsets.length > 0 ? offsets : [0])].sort((a, b) => a - b);
    let proof: P | undefined;
    let labelLayer: string | undefined;
    let size: { width: number; height: number } | undefined;

    const visitCentre = async (): Promise<void> => {
      proof = await hooks.seek(time);
      const probe = await hooks.captureDisplay();
      size = { width: probe.width, height: probe.height };
      const blank = transparentPng(probe.width, probe.height);
      const burned = await hooks.burnLabels(blank);
      labelLayer = burned === blank ? undefined : burned;
    };

    const run = async <T extends Uint8Array | Uint8ClampedArray | Float32Array>(capture: () => Promise<RgbaFrame<T> | null>): Promise<T[]> => {
      const frames: T[] = [];
      let centreDone = !hooks.statefulSeek;
      for (const o of list) {
        if (!centreDone && o >= 0) {
          await visitCentre();
          centreDone = true;
        }
        await hooks.seek(Math.max(0, time + o));
        const f = await capture();
        if (!f) throw new Error("capture returned no frame");
        size = { width: f.width, height: f.height };
        frames.push(f.data);
      }
      if (!centreDone || !hooks.statefulSeek) await visitCentre();
      return frames;
    };

    let space: "linear-hdr" | "display" = linearBroken ? "display" : "linear-hdr";
    let accumulated: Uint8ClampedArray | undefined;
    if (space === "linear-hdr") {
      try {
        const frames = await run<Float32Array>(() => hooks.captureLinear!());
        accumulated = toneMapLinearToDisplay(accumulateLinear(frames), { exposure: hooks.exposure });
      } catch (err) {
        linearBroken = `linear HDR capture failed (${err instanceof Error ? err.message : String(err)})`;
        space = "display";
      }
    }
    if (!accumulated) {
      const frames = await run<Uint8Array | Uint8ClampedArray>(() => hooks.captureDisplay());
      accumulated = accumulateDisplay(frames);
    }
    const { width, height } = size!;
    const base = encodePng({ width, height, data: accumulated });
    const dataUrl = labelLayer ? await compositeOver(base, labelLayer, width, height) : base;
    return {
      proof: proof!,
      dataUrl,
      subframes: list.length,
      space,
      ...(space === "display" ? { warning: `temporal shutter accumulated display-referred frames: ${linearBroken}` } : {})
    };
  };
}
