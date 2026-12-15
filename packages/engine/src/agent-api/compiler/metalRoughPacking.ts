import type { AuraTextureRef, AuraTextureTransform } from "../nodes/types.js";

interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

function index(value: number, size: number, wrap: AuraTextureRef["wrapS"] = "repeat"): number {
  const i = Math.floor(value * size);
  if (wrap === "clamp") return Math.min(size - 1, Math.max(0, i));
  const period = wrap === "mirror" ? size * 2 : size;
  const wrapped = ((i % period) + period) % period;
  return wrapped >= size ? period - 1 - wrapped : wrapped;
}

// Bake only when the slot transforms disagree. Otherwise keep the exact
// continuous transform on the sampler, including outside the unit square.
export function packMetalRough(
  rough: Pixels | undefined, metal: Pixels | undefined,
  roughTransform?: AuraTextureTransform, metalTransform?: AuraTextureTransform,
  roughHandle?: AuraTextureRef, metalHandle?: AuraTextureRef
) {
  if (!rough && !metal) throw new Error("metallicRoughness needs at least one map");
  const width = Math.max(rough?.width ?? 0, metal?.width ?? 0);
  const height = Math.max(rough?.height ?? 0, metal?.height ?? 0);
  const data = new Uint8Array(width * height * 4).fill(255);
  const parameters = (t?: AuraTextureTransform) => [...(t?.offset ?? [0, 0]), ...(t?.scale ?? [1, 1]), t?.rotation ?? 0];
  const m = parameters(metalTransform);
  const independent = rough && metal && parameters(roughTransform).some((value, i) => value !== m[i]);
  function write(input: Pixels | undefined, channel: 1 | 2, transform?: AuraTextureTransform, handle?: AuraTextureRef) {
    if (!input) return;
    if (!independent && input.width === width && input.height === height) {
      for (let i = channel; i < data.length; i += 4) data[i] = input.data[i]!;
      return;
    }
    const t = independent ? transform : undefined;
    const cos = Math.cos(t?.rotation ?? 0);
    const sin = Math.sin(t?.rotation ?? 0);
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height * (t?.scale?.[1] ?? 1);
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width * (t?.scale?.[0] ?? 1);
        const sx = index(cos * u - sin * v + (t?.offset?.[0] ?? 0), input.width, handle?.wrapS);
        const sy = index(sin * u + cos * v + (t?.offset?.[1] ?? 0), input.height, handle?.wrapT);
        data[(y * width + x) * 4 + channel] = input.data[(sy * input.width + sx) * 4 + channel]!;
      }
    }
  }
  write(rough, 1, roughTransform, roughHandle);
  write(metal, 2, metalTransform, metalHandle);
  return { width, height, data, transform: independent ? undefined : rough ? roughTransform : metalTransform };
}
