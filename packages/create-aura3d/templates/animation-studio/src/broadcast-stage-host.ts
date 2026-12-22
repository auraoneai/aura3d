/**
 * broadcast-stage-host.ts — True `createAuraApp` Broadcast Stage Host for Aura3D 6.4.1.
 *
 * Mounts genuine `@aura3d/engine` 6.4.1 declarative stages (`world.blackHole`, `world.planet`,
 * `sky.nebula`, `sky.aurora`, `effects.warpLines`, `world.floatingOrigin`, `world.terrainDem`,
 * `world.erodeHeightfield`, `world.osmCity`, `world.water`, `effects.fire`, `world.tree`,
 * `lights.area`, `model(...)`) and real dual-backend GPU post-passes (`effects.filmStock`,
 * `looks.npr`, `looks.stylized`) via `app.post.addPostPass(...)`.
 *
 * Frame-0 Barrier: awaits `app.ready()`, awaits `app.post?.whenReady?.()`, and executes
 * 2 deterministic warm-up `app.stepAsync(0)` frames BEFORE publishing
 * `window.__AURA_LIVE_ROUTE_READY__` — guaranteeing 0 `WGSL_TRANSLATION_PENDING` frames
 * on WebGPU.
 */

import {
  camera,
  createAuraApp,
  effects,
  environments,
  geometry,
  lights,
  material,
  model,
  primitives,
  scene,
  sky,
  texture,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraSceneBuilder,
  type AuraSceneNode,
  type AuraTextureRef
} from "@aura3d/engine";
import {
  sampleCaption,
  sampleWorldStateGlow,
  type CosmicStagePreset,
  type DemAutoBiome,
  type DioramaArchetype,
  type EpisodeDocument,
  type SetTemplate641Id,
  type Vec3,
  type Vec4
} from "./episode-document";
import {
  createSceneDirectorRuntime,
  type AspectRatioId
} from "./scene-director-runtime";
import {
  bindExplainer3DPlan,
  planExplainer3DBeats,
  labelBurnInstruction,
  projectedLabelBox,
  type Explainer3DRig,
  type Label3DBox
} from "./explainer3d/index";
import { pieceSurface, tunedSurface } from "./stage-materials";
import { createSeekAccumulate, decodeDataUrlRgba, type SeekAccumulateResult } from "./render/seek-accumulate";

export interface BroadcastStageHostOptions {
  readonly aspect?: AspectRatioId;
  readonly alphaMode?: "opaque" | "premultiplied";
  readonly backend?: "auto" | "webgpu" | "webgl2";
  readonly width?: number;
  readonly height?: number;
  readonly quality?: "preview" | "final";
}

export interface BroadcastStageReadyProof {
  readonly ready: true;
  readonly backend: "webgpu" | "webgl2" | string;
  readonly glRenderer: string;
  readonly aspect: AspectRatioId;
  readonly alphaMode: "opaque" | "premultiplied";
  readonly renderHost: "aura-app";
  readonly lookPostPass: string;
  readonly engineWarnings: readonly string[];
  readonly characters: readonly {
    readonly id: string;
    readonly url: string;
    readonly clip: string;
    readonly clips: readonly string[];
    readonly skinningBindingCount: number;
    readonly skinnedRenderItemCount: number;
  }[];
}

export interface BroadcastStageSeekProof {
  readonly time: number;
  readonly drawCalls: number;
  readonly skinnedRenderItems: number;
  readonly gardenGlow: number;
  readonly shot: {
    readonly shotId: string;
    readonly presetId: string;
    readonly episodeTime: number;
    readonly cameraPosition: Vec3;
    readonly fov: number;
    readonly isHardCut?: boolean;
    readonly cameraSource?: string;
  };
  readonly caption: { readonly text: string; readonly speakerId: string; readonly captionId: string };
  readonly debugOverlay: readonly string[];
  readonly characters: readonly never[];
}

type BroadcastStageWindow = Window & {
  __AURA_LIVE_ROUTE_READY__?: BroadcastStageReadyProof;
  __auraSeek__?: (time: number, options?: { readonly mouthOverride?: number }) => Promise<BroadcastStageSeekProof>;
  __auraCapturePng__?: () => Promise<string>;
  __AURA_LIVE_ROUTE_HEADLESS__?: boolean;
  __AURA_LIVE_ROUTE_ERROR__?: string;
  __auraCollectLabelBoxes__?: (time: number) => Promise<readonly Label3DBox[]>;
  __auraDisposeStage__?: () => void;
  /** LR-WP-8 temporal shutter: average the frames at `time + offsets[i]`, then burn labels once. */
  __auraSeekAccumulate__?: (time: number, offsets: readonly number[]) => Promise<SeekAccumulateResult<BroadcastStageSeekProof>>;
  /** P3-WP-6 determinism shim installed by render-live (`src/render/virtual-clock.ts`). */
  __auraVirtualClock__?: { set(t: number, frameIndex?: number): void };
};

/** The mounted stage the readcheck label export reads from (one host per page). */
let activeLabelStage:
  | {
      readonly app: AuraApp;
      readonly canvas: HTMLCanvasElement;
      readonly lastRenderedTime: () => number;
      readonly seek: (time: number) => Promise<unknown>;
    }
  | undefined;

/**
 * Screen-space boxes (plate pixels) for every world label the engine projected at episode time `t`
 * — explainer rig `labelNodes()` and any other scene `labels.*` node — in the readcheck
 * `ReadcheckBox` shape (`role/source: "label3d"`). Reads the engine's own per-frame projection
 * (`app.diagnostics().labels`, the data `collectLabelTelemetry` consumes); seeks first only when
 * `t` is not the frame just rendered. Returns `[]` before a stage is mounted.
 */
export async function collectProjectedLabelBoxes(t: number): Promise<Label3DBox[]> {
  const stage = activeLabelStage;
  if (!stage) return [];
  if (Math.abs(stage.lastRenderedTime() - t) > 1e-6) await stage.seek(t);
  const { labels: shown, sx, sy } = visibleStageLabels(stage.app, stage.canvas);
  return shown.map((label) => projectedLabelBox(label, sx, sy));
}

type StageProjectedLabel = NonNullable<ReturnType<AuraApp["diagnostics"]>["labels"]>[number];

/**
 * Engine-projected world labels that are actually on screen, plus the CSS→plate pixel scale.
 * A label whose runtime node is hidden (`setVisible(false)`, e.g. an explainer rig outside its
 * beat window) is dropped even when the projection still reports it: the engine projects hidden
 * labels at the world origin rather than marking them invisible.
 */
function visibleStageLabels(
  app: AuraApp,
  canvas: HTMLCanvasElement
): { readonly labels: readonly StageProjectedLabel[]; readonly sx: number; readonly sy: number } {
  const projected = app.diagnostics().labels ?? [];
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  const nodes = (app as unknown as { nodes?: { get(id: string): { readonly visible?: boolean } | undefined } }).nodes;
  const labels = projected.filter((label) => label.visible && nodes?.get(label.id)?.visible !== false);
  return { labels, sx: canvas.width / Math.max(1, cssW), sy: canvas.height / Math.max(1, cssH) };
}

/**
 * Paint the on-screen world labels onto a captured plate frame. Engine `labels.*` render as DOM
 * overlays, so a canvas pixel capture never contains them; without this, every explainer callout
 * (label leaders, globe pins, chart ticks, exploded-view parts) would be missing from the video.
 * Geometry comes from `labelBurnInstruction`, the same box readcheck measures.
 */
async function burnWorldLabels(app: AuraApp, canvas: HTMLCanvasElement, dataUrl: string): Promise<string> {
  const { labels: shown, sx, sy } = visibleStageLabels(app, canvas);
  const instructions = shown
    .map((label) => labelBurnInstruction(label, sx, sy))
    .filter((i): i is NonNullable<typeof i> => i !== null);
  if (instructions.length === 0) return dataUrl;
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const out = document.createElement("canvas");
  out.width = img.naturalWidth || canvas.width;
  out.height = img.naturalHeight || canvas.height;
  const ctx = out.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0);
  for (const ins of instructions) {
    const { x0, y0, x1, y1 } = ins.box;
    ctx.globalAlpha = ins.alpha;
    if (ins.leader) {
      ctx.strokeStyle = ins.color;
      ctx.lineWidth = Math.max(1.5, ins.fontPx * 0.09);
      ctx.beginPath();
      ctx.moveTo(ins.leader.x0, ins.leader.y0);
      ctx.lineTo(ins.leader.x1, ins.leader.y1);
      ctx.stroke();
    }
    const r = Math.min(10, (y1 - y0) / 2);
    ctx.fillStyle = ins.background;
    ctx.beginPath();
    ctx.roundRect(x0, y0, x1 - x0, y1 - y0, r);
    ctx.fill();
    ctx.fillStyle = ins.color;
    ctx.font = `700 ${ins.fontPx.toFixed(1)}px Inter, "SF Pro Display", system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Geeza Pro", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ins.text, (x0 + x1) / 2, (y0 + y1) / 2, Math.max(1, x1 - x0 - 8));
  }
  ctx.globalAlpha = 1;
  return out.toDataURL("image/png");
}

const BANNED_WARNING_RE =
  /WGSL_TRANSLATION_PENDING|WEBGPU_DOF_COMBINATION_UNSUPPORTED|VFX_[A-Z0-9_]*WGSL_MISSING|CUSTOM_SHADER_WGSL_MISSING|OPTION_IGNORED/;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function rgbaToHex(rgba: Vec4 | Vec3): string {
  const ch = (c: number): string =>
    Math.round(clamp(c, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${ch(rgba[0])}${ch(rgba[1])}${ch(rgba[2])}`;
}

function hashStringSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function valueNoise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const hash = (a: number, b: number): number => {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed | 0, 1442695041);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise2(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Probe the actual GPU adapter / GL renderer string (`UNMASKED_RENDERER_WEBGL` on WebGL2
 * or `GPUAdapter.info` on WebGPU) so `render-live.ts` and `qc-broadcast.ts` can verify real GPU.
 */
export async function detectGpuRendererLabel(
  canvas: HTMLCanvasElement,
  backend: string
): Promise<string> {
  if (backend === "webgpu") {
    try {
      const navGpu = (
        navigator as unknown as {
          gpu?: {
            requestAdapter(opts?: { powerPreference?: string }): Promise<{
              info?: { description?: string; vendor?: string; architecture?: string; device?: string };
              requestAdapterInfo?: () => Promise<{ description?: string; vendor?: string; architecture?: string; device?: string }>;
            } | null>;
          };
        }
      ).gpu;
      if (navGpu) {
        const adapter = await navGpu.requestAdapter({ powerPreference: "high-performance" });
        if (adapter) {
          const info = adapter.info ?? (await adapter.requestAdapterInfo?.().catch(() => undefined));
          const parts = [info?.description, info?.vendor, info?.architecture, info?.device]
            .filter((p): p is string => typeof p === "string" && p.trim().length > 0);
          if (parts.length > 0) {
            return `WebGPU (${[...new Set(parts)].join(" / ")})`;
          }
          return "WebGPU (Hardware Adapter)";
        }
      }
    } catch {
      // Fall through to WebGL2 probe below.
    }
  }

  // Probe via the live WebGL2 context or a tiny ephemeral offscreen probe canvas (safe when main canvas is WebGPU).
  try {
    const probeCanvas =
      backend === "webgl2" ? canvas : document.createElement("canvas");
    const gl = probeCanvas.getContext("webgl2");
    if (gl) {
      const ext = gl.getExtension("WEBGL_debug_renderer_info") as {
        readonly UNMASKED_RENDERER_WEBGL: number;
        readonly UNMASKED_VENDOR_WEBGL: number;
      } | null;
      const unmasked = ext ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string | null) : null;
      const fallback = (gl.getParameter(gl.RENDERER) as string | null) ?? "";
      const label = (unmasked && unmasked.trim()) || fallback.trim();
      if (label) {
        return backend === "webgpu" ? `WebGPU / ${label}` : label;
      }
    }
  } catch {
    // Ignore probe errors.
  }

  return backend === "webgpu" ? "WebGPU (Unknown Adapter)" : "WebGL2 (Unknown Renderer)";
}

/** Normalize extended episode DEM biome IDs onto `world.terrainDem`'s supported set. */
function normalizeDemBiomeForEngine(
  biome?: DemAutoBiome
): "temperate" | "alpine" | "coastal" | "desert" | "none" {
  switch (biome) {
    case "alpine":
      return "alpine";
    case "desert":
    case "volcanic":
    case "mars":
    case "lunar":
      return "desert";
    case "temperate":
    default:
      return "temperate";
  }
}

function isFetchableUrl(source: string): boolean {
  return /^(?:https?:\/\/|\/|\.\/|\.\.\/|blob:|data:)/i.test(source.trim());
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace(/^#/, "");
  const n = Number.parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  opts?: { readonly repeat?: readonly [number, number]; readonly wrap?: "repeat" | "clamp" }
): AuraTextureRef | undefined {
  if (typeof document === "undefined") return undefined;
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  if (!ctx) return undefined;
  draw(ctx, width, height);
  const handle = texture.canvas({ canvas: c, colorSpace: "srgb" });
  const wrap = opts?.wrap ?? "repeat";
  handle.wrapS = wrap;
  handle.wrapT = wrap;
  if (opts?.repeat) handle.repeat = opts.repeat;
  return handle;
}

/** Deterministic procedural timber wood-grain texture (walnut / mahogany / warm architectural oak). */
function createWoodGrainTexture(opts: {
  readonly baseHex: string;
  readonly grainHex: string;
  readonly highlightHex: string;
  readonly seed: number;
  readonly planks?: number;
  readonly vertical?: boolean;
  readonly repeat?: readonly [number, number];
}): AuraTextureRef | undefined {
  const [br, bg, bb] = parseHexRgb(opts.baseHex);
  const [gr, gg, gb] = parseHexRgb(opts.grainHex);
  const [hr, hg, hb] = parseHexRgb(opts.highlightHex);
  const planks = Math.max(1, opts.planks ?? 6);
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y += 1) {
        const ny = y / h;
        for (let x = 0; x < w; x += 1) {
          const nx = x / w;
          const u = opts.vertical ? ny : nx;
          const v = opts.vertical ? nx : ny;
          const plankIdx = Math.floor(v * planks);
          const plankFrac = (v * planks) % 1;
          const plankOffset = valueNoise2(plankIdx * 3.7, 1.3, opts.seed + 19) * 10;
          const plankShade = 0.88 + valueNoise2(plankIdx * 1.9, 5.1, opts.seed + 41) * 0.24;
          const warp = fbm2(u * 2.4 + plankOffset, v * 8.0, opts.seed + 7, 3) * 0.9;
          const rings = Math.sin((v * 26 + warp * 5.2 + plankOffset) * Math.PI) * 0.5 + 0.5;
          const fineFibers = fbm2(u * 28 + plankOffset, v * 120, opts.seed + 91, 2);
          const grainT = clamp(rings * 0.55 + fineFibers * 0.45, 0, 1);
          const seam = plankFrac < 0.025 || plankFrac > 0.975 ? 0.62 : 1.0;
          const hi = smoothstepRange(0.68, 0.96, grainT) * 0.35;
          const r = ((gr + (br - gr) * grainT) * (1 - hi) + hr * hi) * plankShade * seam;
          const g = ((gg + (bg - gg) * grainT) * (1 - hi) + hg * hi) * plankShade * seam;
          const b = ((gb + (bb - gb) * grainT) * (1 - hi) + hb * hi) * plankShade * seam;
          const o = (y * w + x) * 4;
          data[o] = clamp(Math.round(r), 0, 255);
          data[o + 1] = clamp(Math.round(g), 0, 255);
          data[o + 2] = clamp(Math.round(b), 0, 255);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { repeat: opts.repeat ?? [2, 2], wrap: "repeat" }
  );
}

/** Deterministic honed architectural dark-slate floor tile texture. */
function createSlateFloorTexture(seed: number): AuraTextureRef | undefined {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y += 1) {
        const v = y / h;
        for (let x = 0; x < w; x += 1) {
          const u = x / w;
          const tx = Math.floor(u * 2);
          const ty = Math.floor(v * 2);
          const fu = (u * 2) % 1;
          const fv = (v * 2) % 1;
          const tileTone = 0.9 + valueNoise2(tx * 4.3, ty * 6.7, seed + 13) * 0.2;
          const cloud = fbm2(u * 6.5 + tx * 2.1, v * 6.5 + ty * 3.7, seed + 37, 4);
          const speck = valueNoise2(u * 48, v * 48, seed + 83);
          const grout = fu < 0.018 || fu > 0.982 || fv < 0.018 || fv > 0.982 ? 0.56 : 1.0;
          const base = (0.095 + cloud * 0.055 + speck * 0.016) * tileTone * grout;
          const o = (y * w + x) * 4;
          data[o] = clamp(Math.round(base * 220), 0, 255);
          data[o + 1] = clamp(Math.round(base * 250), 0, 255);
          data[o + 2] = clamp(Math.round(base * 305), 0, 255);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { repeat: [14, 14], wrap: "repeat" }
  );
}

/** Deterministic woven dark slate-navy architectural acoustic wall panel texture. */
function createAcousticPanelTexture(seed: number): AuraTextureRef | undefined {
  return makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y += 1) {
        const v = y / h;
        for (let x = 0; x < w; x += 1) {
          const u = x / w;
          const rib = 0.88 + 0.12 * Math.sin(u * Math.PI * 28);
          const weave = 0.94 + 0.06 * Math.sin(v * Math.PI * 56 + (x & 1) * 1.5);
          const seam = x < 2 || y < 2 ? 0.58 : 1.0;
          const cloud = 0.9 + fbm2(u * 4, v * 4, seed + 5, 3) * 0.18;
          const k = rib * weave * cloud * seam;
          const o = (y * w + x) * 4;
          data[o] = clamp(Math.round(18 * k), 0, 255);
          data[o + 1] = clamp(Math.round(25 * k), 0, 255);
          data[o + 2] = clamp(Math.round(39 * k), 0, 255);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { repeat: [8, 4], wrap: "repeat" }
  );
}

/** Sleek 16:9 dark obsidian-navy broadcast studio monitor glass gradient (ready for Remotion 2D overlays). */
function createStudioMonitorGlassTexture(): AuraTextureRef | undefined {
  return makeCanvasTexture(
    512,
    288,
    (ctx, w, h) => {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, "#091529");
      bg.addColorStop(0.5, "#050c19");
      bg.addColorStop(1, "#081224");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle diagonal anti-reflective studio softbox sheen across upper-left glass.
      const sheen = ctx.createLinearGradient(w * 0.0, 0, w * 0.52, h * 0.65);
      sheen.addColorStop(0, "rgba(155, 198, 245, 0.075)");
      sheen.addColorStop(0.38, "rgba(110, 165, 230, 0.03)");
      sheen.addColorStop(0.65, "rgba(80, 130, 200, 0.0)");
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);

      // Subtle warm desk bounce along lower glass edge.
      const lower = ctx.createLinearGradient(0, h * 0.72, 0, h);
      lower.addColorStop(0, "rgba(245, 178, 92, 0)");
      lower.addColorStop(1, "rgba(245, 178, 92, 0.055)");
      ctx.fillStyle = lower;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);

      // Hairline architectural calibration grid & corner brackets.
      ctx.strokeStyle = "rgba(115, 172, 238, 0.055)";
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 8; gx += 1) {
        ctx.beginPath();
        ctx.moveTo((w * gx) / 8, 18);
        ctx.lineTo((w * gx) / 8, h - 18);
        ctx.stroke();
      }
      for (let gy = 1; gy < 4; gy += 1) {
        ctx.beginPath();
        ctx.moveTo(18, (h * gy) / 4);
        ctx.lineTo(w - 18, (h * gy) / 4);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(148, 210, 255, 0.22)";
      ctx.lineWidth = 1.5;
      const m = 16;
      const arm = 16;
      const corners: readonly [number, number, number, number][] = [
        [m, m, 1, 1],
        [w - m, m, -1, 1],
        [m, h - m, 1, -1],
        [w - m, h - m, -1, -1]
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * arm);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + dx * arm, cy);
        ctx.stroke();
      }
    },
    { wrap: "clamp" }
  );
}

/** Subtly glowing dark-mode broadcast telemetry UI for the anchor's aluminum laptop. */
function createLaptopTelemetryTexture(): AuraTextureRef | undefined {
  return makeCanvasTexture(
    256,
    160,
    (ctx, w, h) => {
      ctx.fillStyle = "#08111f";
      ctx.fillRect(0, 0, w, h);
      // Top header strip
      ctx.fillStyle = "#101e33";
      ctx.fillRect(0, 0, w, 20);
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(14, 10, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(190, 220, 255, 0.55)";
      ctx.fillRect(26, 7, 54, 5);
      ctx.fillStyle = "rgba(56, 189, 248, 0.55)";
      ctx.fillRect(w - 52, 7, 40, 5);

      // Left rundown script lines
      for (let i = 0; i < 6; i += 1) {
        ctx.fillStyle = i === 1 ? "rgba(56, 189, 248, 0.25)" : "rgba(255, 255, 255, 0.05)";
        ctx.fillRect(10, 28 + i * 19, 128, 14);
        ctx.fillStyle = i === 1 ? "rgba(186, 230, 253, 0.85)" : "rgba(148, 163, 184, 0.45)";
        ctx.fillRect(16, 33 + i * 19, 68 + ((i * 23) % 44), 4);
      }

      // Right waveform & audio telemetry bars
      ctx.fillStyle = "#0c192d";
      ctx.fillRect(148, 28, 98, 62);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= 90; x += 6) {
        const y = 59 + Math.sin(x * 0.14) * 14 + Math.cos(x * 0.31) * 7;
        if (x === 0) ctx.moveTo(152 + x, y);
        else ctx.lineTo(152 + x, y);
      }
      ctx.stroke();

      for (let b = 0; b < 8; b += 1) {
        const bh = 12 + ((b * 17 + 11) % 32);
        ctx.fillStyle = b > 5 ? "#f59e0b" : "#38bdf8";
        ctx.fillRect(150 + b * 12, 144 - bh, 8, bh);
      }
    },
    { wrap: "clamp" }
  );
}

/** Stratified dark obsidian / sedimentary basalt geological cross-section skirt texture. */
function createGeologicalStrataTexture(seed: number): AuraTextureRef | undefined {
  return makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y += 1) {
        // v = 0 at top of canvas (y=0), v = 1 at bottom; match flipY=true where v=1 is top of skirt!
        const t = 1 - y / (h - 1);
        for (let x = 0; x < w; x += 1) {
          const u = x / (w - 1);
          const wave = (fbm2(u * 6.5, t * 2.5, seed + 71, 3) - 0.5) * 0.09;
          const st = clamp(t + wave, 0, 1);
          const grain = (fbm2(u * 36, t * 22, seed + 137, 2) - 0.5) * 0.06;
          let r = 0.09;
          let g = 0.085;
          let b = 0.082;
          if (st < 0.34) {
            // Deep volcanic obsidian basalt base
            r = 0.075;
            g = 0.072;
            b = 0.074;
          } else if (st < 0.62) {
            // Dark compressed slate & umber shale
            r = 0.135;
            g = 0.11;
            b = 0.092;
          } else if (st < 0.86) {
            // Weathered limestone sedimentary band
            r = 0.195;
            g = 0.16;
            b = 0.125;
          } else {
            // Rich dark topsoil loam just beneath terrain top
            r = 0.14;
            g = 0.115;
            b = 0.085;
          }
          const strataLine = Math.abs(Math.sin(st * Math.PI * 10)) < 0.08 ? 0.78 : 1.0;
          const o = (y * w + x) * 4;
          data[o] = clamp(Math.round((r + grain) * strataLine * 255), 0, 255);
          data[o + 1] = clamp(Math.round((g + grain * 0.9) * strataLine * 255), 0, 255);
          data[o + 2] = clamp(Math.round((b + grain * 0.8) * strataLine * 255), 0, 255);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { repeat: [2, 1], wrap: "repeat" }
  );
}

interface DioramaTerrainBuildResult {
  readonly geometry: AuraCustomGeometrySpec;
  readonly skirtGeometry: AuraCustomGeometrySpec;
  readonly terrainTexture?: AuraTextureRef;
  readonly width: number;
  readonly depth: number;
  readonly centerZ: number;
  readonly baseY: number;
  readonly waterLevelY: number;
  readonly waterPolygon: readonly (readonly [number, number])[];
  readonly sampleWorldHeight: (worldX: number, worldZ: number) => number;
}

/**
 * Build a high-density 128x128 sculpted eroded relief heightfield `AuraCustomGeometrySpec`
 * via real `world.erodeHeightfield(...)` (or decoded USGS DEM heights when local/HTTP tile
 * bytes load), paired with:
 *  - a crisp 1024x1024 baked cartographic elevation contour + realistic Normandy palette texture,
 *  - a separate watertight 4-sided geological cross-section skirt mesh flush to the walnut tabletop,
 *  - a wide, open, recessed coastal bay strictly inset inside a low breakwater rim so ZERO water
 *    ever clips through a wall or overhangs the tabletop while the deep navy harbor gleams in full view.
 */
async function buildDioramaTerrainGeometry(opts: {
  readonly seed: number;
  readonly archetype: DioramaArchetype;
  readonly verticalExaggeration: number;
  readonly autoBiome?: DemAutoBiome;
  readonly demSource?: string;
  readonly boundsMeters?: readonly [number, number];
}): Promise<DioramaTerrainBuildResult> {
  const n = 128;
  const width = 4.72;
  const depth = 3.02;
  const centerZ = -0.6;
  const baseY = 0.84;
  const waterLocalH = 0.195;
  const waterLevelY = baseY + waterLocalH;
  const vExag = clamp(opts.verticalExaggeration, 0.25, 4.0);
  const effectiveSeed = opts.demSource ? opts.seed + (hashStringSeed(opts.demSource) % 10000) : opts.seed;

  // Strictly inset coastal cove bounds in world coordinates (every water edge stays well inside solid perimeter walls).
  const isNaval = opts.archetype === "naval-coast";
  const waterMinX = isNaval ? -2.02 : 0.08;
  const waterMaxX = 2.06;
  const waterMinZ = isNaval ? -0.44 : -0.26;
  const waterMaxZ = 0.66;
  const waterPolygon: readonly (readonly [number, number])[] = [
    [waterMinX, waterMinZ],
    [waterMaxX, waterMinZ],
    [waterMaxX, waterMaxZ],
    [waterMinX, waterMaxZ]
  ];

  // Level museum display pad for the brass armillary relic block.
  const pedX = opts.archetype === "artifact-pedestal" ? 0 : -1.84;
  const pedZ = opts.archetype === "artifact-pedestal" ? -0.6 : -1.46;

  let heightGrid: Float32Array | null = null;
  let gridW = n;
  let gridD = n;

  // Attempt genuine USGS DEM decode via `world.terrainDem` when `demSource` is specified.
  if (opts.demSource) {
    try {
      const demSpec = world.terrainDem({
        dem: opts.demSource,
        boundsMeters: opts.boundsMeters,
        verticalExaggeration: vExag,
        autoBiome: normalizeDemBiomeForEngine(opts.autoBiome),
        targetResolution: [n, n]
      });
      if (isFetchableUrl(opts.demSource)) {
        const res = await fetch(opts.demSource);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          const loaded = await demSpec.loadFromBytes(buf);
          const elevations = (loaded as { readonly tile?: { readonly elevations?: Float32Array; readonly width?: number; readonly height?: number } }).tile?.elevations;
          const tw = (loaded as { readonly tile?: { readonly width?: number } }).tile?.width;
          const th = (loaded as { readonly tile?: { readonly height?: number } }).tile?.height;
          if (elevations && tw && th && tw >= 3 && th >= 3) {
            let minH = Infinity;
            let maxH = -Infinity;
            for (let i = 0; i < elevations.length; i += 1) {
              const v = elevations[i]!;
              if (v < minH) minH = v;
              if (v > maxH) maxH = v;
            }
            const range = Math.max(1e-4, maxH - minH);
            heightGrid = new Float32Array(elevations.length);
            for (let i = 0; i < elevations.length; i += 1) {
              heightGrid[i] = 0.21 + ((elevations[i]! - minH) / range) * 0.48 * vExag;
            }
            gridW = tw;
            gridD = th;
          }
        }
      }
    } catch {
      // Deterministic eroded fallback below when DEM bytes are logical URI or offline.
    }
  }

  // Organic recessed coastal harbor mask strictly inside [waterMinX..waterMaxX] x [waterMinZ..waterMaxZ],
  // bordered on the outer East & South slab rim by a low stone coastal sill (2.5cm above water) so the
  // entire sapphire harbor gleams openly from camera angle with ZERO clipping or overhang.
  const evaluateBasinMask = (wx: number, wz: number): number => {
    const cx = isNaval ? 0.0 : 1.14;
    const cz = isNaval ? 0.16 : 0.24;
    const rx = isNaval ? 1.94 : 0.94;
    const rz = isNaval ? 0.5 : 0.42;
    const dx = (wx - cx) / rx;
    const dz = (wz - cz) / rz;
    const coastNoise = (fbm2(wx * 1.55 + 3.8, wz * 1.55 - 1.9, effectiveSeed + 131, 3) - 0.5) * 0.24;
    const radial = Math.hypot(dx, dz) + coastNoise;
    const rawBay = 1 - smoothstepRange(0.56, 0.98, radial);
    // Strict inset perimeter guard keeping water well inside all 4 diorama slab edges.
    const eastWallGuard = 1 - smoothstepRange(1.94, 2.08, wx);
    const westWallGuard = isNaval ? smoothstepRange(-2.08, -1.92, wx) : smoothstepRange(0.06, 0.34, wx);
    const southWallGuard = 1 - smoothstepRange(0.54, 0.67, wz);
    const northWallGuard = smoothstepRange(waterMinZ - 0.04, waterMinZ + 0.18, wz);
    return clamp(rawBay * eastWallGuard * westWallGuard * southWallGuard * northWallGuard, 0, 1);
  };

  // Low coastal apron zone immediately south/east of the cove so the camera sees unobstructed into the sapphire bay!
  const evaluateLowBreakwaterMask = (wx: number, wz: number): number => {
    const xM = isNaval ? 1.0 : smoothstepRange(-0.18, 0.32, wx);
    const zM = smoothstepRange(-0.08, 0.42, wz);
    return xM * zM;
  };

  if (!heightGrid) {
    const raw = new Float32Array(gridW * gridD);
    for (let z = 0; z < gridD; z += 1) {
      const v = z / (gridD - 1);
      const wz = (v - 0.5) * depth + centerZ;
      for (let x = 0; x < gridW; x += 1) {
        const u = x / (gridW - 1);
        const wx = (u - 0.5) * width;

        const macro = fbm2(u * 3.1 + 0.7, v * 2.5 + 0.3, effectiveSeed + 17, 5);
        const ridgeA = 1 - Math.abs(fbm2(u * 5.0 + 2.1, v * 4.2 - 1.2, effectiveSeed + 53, 4) * 2 - 1);
        const ridgeB = 1 - Math.abs(fbm2(u * 9.2 - 0.8, v * 7.8 + 3.4, effectiveSeed + 89, 3) * 2 - 1);
        const detail = fbm2(u * 13.5, v * 11.5, effectiveSeed + 157, 3) * 0.038;

        // Dramatic coastal ridge massif sweeping behind the tactical route & harbor cove
        const spineDist = Math.abs(v - (0.34 - (u - 0.5) * 0.22));
        const spineBoost = Math.exp(-spineDist * spineDist * 13) * 0.24;

        // Clean architectural bevel along outer 8% perimeter so cross-section skirt top edge is smooth & stately
        const borderSoft = smoothstepRange(0.0, 0.1, Math.min(u, 1 - u, v, 1 - v));
        let relief = (macro * 0.22 + ridgeA * ridgeA * 0.25 + ridgeB * ridgeB * 0.08 + spineBoost + detail) * (0.28 + 0.72 * borderSoft);

        // Subtle stepped cartographic valley terracing
        const terrace = Math.floor(relief * 11) / 11;
        relief = relief * 0.84 + terrace * 0.16;

        if (opts.archetype === "naval-coast") {
          relief *= 0.35 + 0.82 * smoothstepRange(0.32, 0.78, 1 - v);
        } else if (opts.archetype === "artifact-pedestal") {
          const d = Math.hypot(u - 0.5, v - 0.5);
          relief = d < 0.2 ? 0.24 : relief * 0.54;
        } else if (opts.archetype === "architectural-relief") {
          relief = Math.round(relief * 7) / 7;
        } else if (opts.archetype === "timeline-zoom") {
          relief = relief * 0.82 + Math.sin(u * Math.PI * 3) * 0.05 * borderSoft;
        }

        // Gently slope down toward the front-right harbor sill so the bay opens cleanly toward the camera
        const breakwater = evaluateLowBreakwaterMask(wx, wz);
        relief *= 1 - breakwater * 0.86;

        const slabBase = 0.222;
        let h = slabBase + relief * 0.66 * vExag;

        const basin = evaluateBasinMask(wx, wz);
        if (basin > 0) {
          const seabedH = 0.068 + detail * 0.3;
          h = h * (1 - basin) + seabedH * basin;
        }

        raw[z * gridW + x] = Math.max(0.055, h);
      }
    }

    const eroded = world.erodeHeightfield(raw, gridW, gridD, {
      seed: effectiveSeed,
      droplets: 9500,
      erodeSpeed: 0.2,
      depositSpeed: 0.22,
      brushRadius: 2
    });
    heightGrid = eroded.height;

    // Post-erosion sculpting:
    // 1) Keep recessed coastal bay smoothly below waterLocalH (0.195)
    // 2) Keep outer East/South coastal sill neatly at 0.22..0.24 (just above water -> unobstructed view, 0 clipping!)
    // 3) Flatten a crisp level seating pad for the museum brass armillary obsidian block
    // 4) Smooth the outermost 3-cell border so the cross-section skirt top has ZERO sawtooth spikes!
    for (let z = 0; z < gridD; z += 1) {
      const v = z / (gridD - 1);
      const wz = (v - 0.5) * depth + centerZ;
      for (let x = 0; x < gridW; x += 1) {
        const u = x / (gridW - 1);
        const wx = (u - 0.5) * width;
        const idx = z * gridW + x;
        let h = heightGrid[idx]!;

        const basin = evaluateBasinMask(wx, wz);
        const breakwater = evaluateLowBreakwaterMask(wx, wz);
        if (basin > 0.02) {
          const targetBed = 0.065 + (1 - basin) * 0.115;
          h = Math.min(h, h * (1 - basin) + targetBed * basin);
        } else {
          const minDryH = waterLocalH + 0.024;
          if (h < minDryH) h = minDryH;
          // Cap the thin front-right breakwater sill so it stays sleek and never hides the water behind a tall cliff!
          if (breakwater > 0.5 && (wx > 1.98 || wz > 0.58)) {
            const sillCap = waterLocalH + 0.032 + (1 - breakwater) * 0.08;
            if (h > sillCap) h = h * 0.35 + sillCap * 0.65;
          }
        }

        // Level museum display pad around the armillary pedestal
        const dxP = Math.abs(wx - pedX);
        const dzP = Math.abs(wz - pedZ);
        const dBox = Math.max(dxP, dzP);
        if (dBox < 0.54) {
          const padBlend = 1 - smoothstepRange(0.36, 0.54, dBox);
          h = h * (1 - padBlend) + 0.255 * padBlend;
        }

        heightGrid[idx] = h;
      }
    }

    // Gentle 2-pass smoothing strictly along the outer 4 border cells for a clean museum architectural edge cut.
    const tmp = new Float32Array(heightGrid);
    for (let pass = 0; pass < 2; pass += 1) {
      for (let z = 0; z < gridD; z += 1) {
        for (let x = 0; x < gridW; x += 1) {
          const edgeDist = Math.min(x, gridW - 1 - x, z, gridD - 1 - z);
          if (edgeDist > 4) continue;
          const idx = z * gridW + x;
          const xL = Math.max(0, x - 1), xR = Math.min(gridW - 1, x + 1);
          const zD = Math.max(0, z - 1), zU = Math.min(gridD - 1, z + 1);
          const avg =
            (heightGrid[z * gridW + xL]! +
              heightGrid[z * gridW + xR]! +
              heightGrid[zD * gridW + x]! +
              heightGrid[zU * gridW + x]! +
              heightGrid[idx]! * 2) /
            6;
          const wBlend = 1 - edgeDist / 5;
          tmp[idx] = heightGrid[idx]! * (1 - wBlend) + avg * wBlend;
        }
      }
      heightGrid.set(tmp);
    }
  }

  const gridRef = heightGrid;
  const sampleLocalHeight = (uNorm: number, vNorm: number): number => {
    const u = clamp(uNorm, 0, 1);
    const v = clamp(vNorm, 0, 1);
    const fx = u * (gridW - 1);
    const fz = v * (gridD - 1);
    const x0 = Math.min(gridW - 2, Math.floor(fx));
    const z0 = Math.min(gridD - 2, Math.floor(fz));
    const tx = fx - x0;
    const tz = fz - z0;
    const h00 = gridRef[z0 * gridW + x0]!;
    const h10 = gridRef[z0 * gridW + x0 + 1]!;
    const h01 = gridRef[(z0 + 1) * gridW + x0]!;
    const h11 = gridRef[(z0 + 1) * gridW + x0 + 1]!;
    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    return hx0 + (hx1 - hx0) * tz;
  };
  const sampleWorldHeight = (worldX: number, worldZ: number): number =>
    baseY + sampleLocalHeight(worldX / width + 0.5, (worldZ - centerZ) / depth + 0.5);

  let maxHeight = 0.25;
  for (let i = 0; i < gridRef.length; i += 1) {
    if (gridRef[i]! > maxHeight) maxHeight = gridRef[i]!;
  }
  const elevSpan = Math.max(0.12, maxHeight - waterLocalH);

  // Shared cartographic shading evaluator used for both the 1024x1024 crisp relief texture & vertex colors.
  const evaluateCartographicRgb = (
    u: number,
    v: number,
    h: number,
    dhdx: number,
    dhdz: number,
    curvature: number
  ): readonly [number, number, number] => {
    const nLen = Math.hypot(-dhdx, 1, -dhdz) || 1;
    const slope = clamp(1 - 1 / nLen, 0, 1);
    const aboveSea = h - waterLocalH;
    const hNorm = clamp(aboveSea / elevSpan, 0, 1);
    const micro = (fbm2(u * 22, v * 16, effectiveSeed + 211, 3) - 0.5) * 0.055;
    const fineGrain = (valueNoise2(u * 96, v * 72, effectiveSeed + 313) - 0.5) * 0.03;

    let r = 0.2;
    let g = 0.27;
    let b = 0.16;
    if (opts.autoBiome === "mars" || opts.autoBiome === "desert") {
      r = 0.5 + hNorm * 0.24;
      g = 0.31 + hNorm * 0.14;
      b = 0.18 + hNorm * 0.1;
    } else if (opts.autoBiome === "lunar") {
      const l = 0.28 + hNorm * 0.36;
      r = l;
      g = l;
      b = l * 1.03;
    } else if (opts.autoBiome === "volcanic") {
      r = 0.17 + slope * 0.18 + (hNorm > 0.8 ? 0.42 : 0);
      g = 0.14 + slope * 0.09 + (hNorm > 0.8 ? 0.1 : 0);
      b = 0.13 + slope * 0.07;
    } else if (aboveSea < 0) {
      // Deep dark coastal seabed under sapphire water
      const bedT = clamp((h - 0.05) / Math.max(0.01, waterLocalH - 0.05), 0, 1);
      r = 0.055 + bedT * 0.14;
      g = 0.11 + bedT * 0.15;
      b = 0.145 + bedT * 0.11;
    } else if (aboveSea < 0.032) {
      // Rich dark damp coastal sand / Normandy shingle beach (#5c503c)
      const bt = aboveSea / 0.032;
      r = 0.32 + bt * 0.07 + micro * 0.5;
      g = 0.28 + bt * 0.05 + micro * 0.5;
      b = 0.2 + bt * 0.03 + micro * 0.4;
    } else {
      // Realistic war-room relief palette: deep forest moss -> warm upland ochre -> weathered slate ridges -> alpine stone
      const tUpland = smoothstepRange(0.22, 0.52, hNorm);
      const tRock = smoothstepRange(0.48, 0.76, hNorm);
      const tPeak = smoothstepRange(0.76, 0.96, hNorm);
      const rockSlope = smoothstepRange(0.16, 0.42, slope);

      // Deep heritage forest moss green (#22331c .. #2e4124)
      let cr = 0.145 + micro * 0.55;
      let cg = 0.225 + micro * 0.65;
      let cb = 0.12 + micro * 0.35;

      // Warm upland ochre & weathered bracken (#4f442e)
      cr = cr + (0.34 - cr) * tUpland;
      cg = cg + (0.29 - cg) * tUpland;
      cb = cb + (0.19 - cb) * tUpland;

      // Weathered Normandy limestone & cool slate cliffs (#45423d)
      const slateW = Math.max(tRock, rockSlope * 0.88);
      cr = cr + (0.31 - cr) * slateW;
      cg = cg + (0.295 - cg) * slateW;
      cb = cb + (0.27 - cb) * slateW;

      // Soft warm alpine limestone summits (#756e64)
      cr = cr + (0.52 - cr) * tPeak;
      cg = cg + (0.49 - cg) * tPeak;
      cb = cb + (0.45 - cb) * tPeak;

      r = cr + fineGrain;
      g = cg + fineGrain;
      b = cb + fineGrain * 0.9;
    }

    // Gully/ridge micro-AO so hydraulic erosion channels pop dramatically
    const ao = 1 + curvature;
    r *= ao;
    g *= ao;
    b *= ao;

    // Razor-sharp baked topographic elevation contour lines (minor & major index intervals)
    if (aboveSea > 0.012) {
      const slopeMag = Math.hypot(dhdx, dhdz);
      const minorStep = 0.036;
      const majorStep = minorStep * 4;
      const minorFrac = (((aboveSea / minorStep) % 1) + 1) % 1;
      const minorDist = Math.min(minorFrac, 1 - minorFrac) * minorStep;
      const majorFrac = (((aboveSea / majorStep) % 1) + 1) % 1;
      const majorDist = Math.min(majorFrac, 1 - majorFrac) * majorStep;
      const bandW = Math.max(0.0014, slopeMag * 0.0068);
      const minorLine = 1 - smoothstepRange(bandW * 0.4, bandW * 1.25, minorDist);
      const majorLine = 1 - smoothstepRange(bandW * 0.65, bandW * 1.65, majorDist);
      const inkStrength = Math.max(minorLine * 0.36, majorLine * 0.62);
      // Warm dark cartographic umber-sepia contour ink (#1f150c)
      r = r * (1 - inkStrength) + 0.11 * inkStrength;
      g = g * (1 - inkStrength) + 0.075 * inkStrength;
      b = b * (1 - inkStrength) + 0.048 * inkStrength;
    }

    return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
  };

  // Bake high-resolution 768x512 cartographic relief + razor-sharp contour line texture (flipY=true -> canvas y=0 maps to v=1).
  const terrainTexture = makeCanvasTexture(
    768,
    512,
    (ctx, tw, th) => {
      const img = ctx.createImageData(tw, th);
      const data = img.data;
      const du = 1 / (tw - 1);
      const dv = 1 / (th - 1);
      const stepX = width * du;
      const stepZ = depth * dv;
      for (let py = 0; py < th; py += 1) {
        const v = 1 - py / (th - 1);
        for (let px = 0; px < tw; px += 1) {
          const u = px / (tw - 1);
          const h = sampleLocalHeight(u, v);
          const hl = sampleLocalHeight(u - du, v);
          const hr = sampleLocalHeight(u + du, v);
          const hd = sampleLocalHeight(u, v - dv);
          const hu = sampleLocalHeight(u, v + dv);
          const dhdx = (hr - hl) / (2 * stepX);
          const dhdz = (hu - hd) / (2 * stepZ);
          const avgN = 0.25 * (hl + hr + hd + hu);
          const curv = clamp((h - avgN) * 65, -0.22, 0.12);
          const [r, g, b] = evaluateCartographicRgb(u, v, h, dhdx, dhdz, curv);
          // Subtle faint cartographic lat/lon graticule lines every 1/8th map sector
          const gridU = Math.min((u * 8) % 1, 1 - ((u * 8) % 1));
          const gridV = Math.min((v * 5) % 1, 1 - ((v * 5) % 1));
          const grat = gridU < 0.004 || gridV < 0.005 ? 0.92 : 1.0;
          const o = (py * tw + px) * 4;
          data[o] = clamp(Math.round(r * grat * 255), 0, 255);
          data[o + 1] = clamp(Math.round(g * grat * 255), 0, 255);
          data[o + 2] = clamp(Math.round(b * grat * 255), 0, 255);
          data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { wrap: "clamp" }
  );

  // Build 128x128 top relief terrain geometry.
  const topVertCount = gridW * gridD;
  const positions = new Float32Array(topVertCount * 3);
  const normals = new Float32Array(topVertCount * 3);
  const uvs = new Float32Array(topVertCount * 2);
  const indices: number[] = [];

  const cellX = width / (gridW - 1);
  const cellZ = depth / (gridD - 1);

  for (let z = 0; z < gridD; z += 1) {
    const v = z / (gridD - 1);
    for (let x = 0; x < gridW; x += 1) {
      const u = x / (gridW - 1);
      const idx = z * gridW + x;
      const h = gridRef[idx]!;
      const hl = gridRef[z * gridW + Math.max(0, x - 1)]!;
      const hr = gridRef[z * gridW + Math.min(gridW - 1, x + 1)]!;
      const hd = gridRef[Math.max(0, z - 1) * gridW + x]!;
      const hu = gridRef[Math.min(gridD - 1, z + 1) * gridW + x]!;

      const dhdx = (hr - hl) / (2 * cellX);
      const dhdz = (hu - hd) / (2 * cellZ);
      const nx = -dhdx;
      const nz = -dhdz;
      const nLen = Math.hypot(nx, 1, nz) || 1;

      positions[idx * 3] = (u - 0.5) * width;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = (v - 0.5) * depth;

      normals[idx * 3] = nx / nLen;
      normals[idx * 3 + 1] = 1 / nLen;
      normals[idx * 3 + 2] = nz / nLen;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let z = 0; z < gridD - 1; z += 1) {
    for (let x = 0; x < gridW - 1; x += 1) {
      const a = z * gridW + x;
      indices.push(a, a + gridW, a + 1, a + 1, a + gridW, a + gridW + 1);
    }
  }

  // Separate solid 4-sided geological cross-section skirt mesh flush down to y = 0 (walnut tabletop).
  const skirtRows = 4;
  const skirtVertCount = (gridW * 2 + gridD * 2) * skirtRows;
  const sPositions = new Float32Array(skirtVertCount * 3);
  const sNormals = new Float32Array(skirtVertCount * 3);
  const sUvs = new Float32Array(skirtVertCount * 2);
  const sIndices: number[] = [];

  let vCursor = 0;
  const appendSkirtWall = (
    count: number,
    sampleEdge: (i: number) => { readonly x: number; readonly z: number; readonly h: number; readonly u: number },
    normal: readonly [number, number, number],
    flipWinding: boolean
  ): void => {
    const startVert = vCursor;
    for (let i = 0; i < count; i += 1) {
      const e = sampleEdge(i);
      for (let r = 0; r < skirtRows; r += 1) {
        const t = r / (skirtRows - 1);
        sPositions[vCursor * 3] = e.x;
        sPositions[vCursor * 3 + 1] = e.h * t;
        sPositions[vCursor * 3 + 2] = e.z;
        sNormals[vCursor * 3] = normal[0];
        sNormals[vCursor * 3 + 1] = normal[1];
        sNormals[vCursor * 3 + 2] = normal[2];
        sUvs[vCursor * 2] = e.u;
        sUvs[vCursor * 2 + 1] = t;
        vCursor += 1;
      }
    }
    for (let i = 0; i < count - 1; i += 1) {
      for (let r = 0; r < skirtRows - 1; r += 1) {
        const b0 = startVert + i * skirtRows + r;
        const t0 = b0 + 1;
        const b1 = startVert + (i + 1) * skirtRows + r;
        const t1 = b1 + 1;
        if (!flipWinding) {
          sIndices.push(b0, b1, t1, b0, t1, t0);
        } else {
          sIndices.push(b0, t1, b1, b0, t0, t1);
        }
      }
    }
  };

  appendSkirtWall(
    gridW,
    (i) => ({ x: (i / (gridW - 1) - 0.5) * width, z: depth * 0.5, h: gridRef[(gridD - 1) * gridW + i]!, u: i / (gridW - 1) }),
    [0, 0, 1],
    false
  );
  appendSkirtWall(
    gridW,
    (i) => ({ x: (i / (gridW - 1) - 0.5) * width, z: -depth * 0.5, h: gridRef[i]!, u: i / (gridW - 1) }),
    [0, 0, -1],
    true
  );
  appendSkirtWall(
    gridD,
    (i) => ({ x: width * 0.5, z: (i / (gridD - 1) - 0.5) * depth, h: gridRef[i * gridW + (gridW - 1)]!, u: i / (gridD - 1) }),
    [1, 0, 0],
    true
  );
  appendSkirtWall(
    gridD,
    (i) => ({ x: -width * 0.5, z: (i / (gridD - 1) - 0.5) * depth, h: gridRef[i * gridW]!, u: i / (gridD - 1) }),
    [-1, 0, 0],
    false
  );

  return {
    geometry: geometry.define({
      positions,
      normals,
      uvs,
      indices: new Uint32Array(indices)
    }),
    skirtGeometry: geometry.define({
      positions: sPositions,
      normals: sNormals,
      uvs: sUvs,
      indices: new Uint32Array(sIndices)
    }),
    terrainTexture,
    width,
    depth,
    centerZ,
    baseY,
    waterLevelY,
    waterPolygon,
    sampleWorldHeight
  };
}

/**
 * Watertight curved architectural band with crisp split face normals & closed end cheeks,
 * used to build every flush layer of the curved Bloomberg/Vox broadcast anchor desk.
 */
function buildCurvedArcBandGeometry(opts: {
  readonly innerR: number;
  readonly outerR: number;
  readonly yBot: number;
  readonly yTop: number;
  readonly halfAngle?: number;
  readonly segs?: number;
  readonly centerZ?: number;
  readonly uvScaleU?: number;
}): AuraCustomGeometrySpec {
  const segs = opts.segs ?? 40;
  const halfAng = opts.halfAngle ?? 0.76;
  const centerZ = opts.centerZ ?? -1.92;
  const uvScaleU = opts.uvScaleU ?? 2.4;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushVert = (px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number): number => {
    const idx = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    return idx;
  };

  const pushQuad = (a: number, b: number, c: number, d: number): void => {
    indices.push(a, b, c, a, c, d);
  };

  // Outer curved face (+radial normal)
  for (let i = 0; i < segs; i += 1) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const a0 = -halfAng + u0 * halfAng * 2;
    const a1 = -halfAng + u1 * halfAng * 2;
    const s0 = Math.sin(a0), c0 = Math.cos(a0);
    const s1 = Math.sin(a1), c1 = Math.cos(a1);
    const v0 = pushVert(s0 * opts.outerR, opts.yBot, c0 * opts.outerR + centerZ, s0, 0, c0, u0 * uvScaleU, 0);
    const v1 = pushVert(s1 * opts.outerR, opts.yBot, c1 * opts.outerR + centerZ, s1, 0, c1, u1 * uvScaleU, 0);
    const v2 = pushVert(s1 * opts.outerR, opts.yTop, c1 * opts.outerR + centerZ, s1, 0, c1, u1 * uvScaleU, 1);
    const v3 = pushVert(s0 * opts.outerR, opts.yTop, c0 * opts.outerR + centerZ, s0, 0, c0, u0 * uvScaleU, 1);
    pushQuad(v0, v1, v2, v3);
  }

  // Inner curved face (-radial normal)
  for (let i = 0; i < segs; i += 1) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const a0 = -halfAng + u0 * halfAng * 2;
    const a1 = -halfAng + u1 * halfAng * 2;
    const s0 = Math.sin(a0), c0 = Math.cos(a0);
    const s1 = Math.sin(a1), c1 = Math.cos(a1);
    const v0 = pushVert(s1 * opts.innerR, opts.yBot, c1 * opts.innerR + centerZ, -s1, 0, -c1, u1 * uvScaleU, 0);
    const v1 = pushVert(s0 * opts.innerR, opts.yBot, c0 * opts.innerR + centerZ, -s0, 0, -c0, u0 * uvScaleU, 0);
    const v2 = pushVert(s0 * opts.innerR, opts.yTop, c0 * opts.innerR + centerZ, -s0, 0, -c0, u0 * uvScaleU, 1);
    const v3 = pushVert(s1 * opts.innerR, opts.yTop, c1 * opts.innerR + centerZ, -s1, 0, -c1, u1 * uvScaleU, 1);
    pushQuad(v0, v1, v2, v3);
  }

  // Top face (+Y normal)
  for (let i = 0; i < segs; i += 1) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const a0 = -halfAng + u0 * halfAng * 2;
    const a1 = -halfAng + u1 * halfAng * 2;
    const s0 = Math.sin(a0), c0 = Math.cos(a0);
    const s1 = Math.sin(a1), c1 = Math.cos(a1);
    const v0 = pushVert(s0 * opts.outerR, opts.yTop, c0 * opts.outerR + centerZ, 0, 1, 0, u0 * uvScaleU, 0);
    const v1 = pushVert(s1 * opts.outerR, opts.yTop, c1 * opts.outerR + centerZ, 0, 1, 0, u1 * uvScaleU, 0);
    const v2 = pushVert(s1 * opts.innerR, opts.yTop, c1 * opts.innerR + centerZ, 0, 1, 0, u1 * uvScaleU, 1);
    const v3 = pushVert(s0 * opts.innerR, opts.yTop, c0 * opts.innerR + centerZ, 0, 1, 0, u0 * uvScaleU, 1);
    pushQuad(v0, v1, v2, v3);
  }

  // Bottom face (-Y normal)
  for (let i = 0; i < segs; i += 1) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const a0 = -halfAng + u0 * halfAng * 2;
    const a1 = -halfAng + u1 * halfAng * 2;
    const s0 = Math.sin(a0), c0 = Math.cos(a0);
    const s1 = Math.sin(a1), c1 = Math.cos(a1);
    const v0 = pushVert(s0 * opts.innerR, opts.yBot, c0 * opts.innerR + centerZ, 0, -1, 0, u0 * uvScaleU, 0);
    const v1 = pushVert(s1 * opts.innerR, opts.yBot, c1 * opts.innerR + centerZ, 0, -1, 0, u1 * uvScaleU, 0);
    const v2 = pushVert(s1 * opts.outerR, opts.yBot, c1 * opts.outerR + centerZ, 0, -1, 0, u1 * uvScaleU, 1);
    const v3 = pushVert(s0 * opts.outerR, opts.yBot, c0 * opts.outerR + centerZ, 0, -1, 0, u0 * uvScaleU, 1);
    pushQuad(v0, v1, v2, v3);
  }

  // Left end cap (-tangent normal at -halfAng)
  {
    const sa = Math.sin(-halfAng), ca = Math.cos(-halfAng);
    const nx = -ca, nz = sa;
    const v0 = pushVert(sa * opts.innerR, opts.yBot, ca * opts.innerR + centerZ, nx, 0, nz, 0, 0);
    const v1 = pushVert(sa * opts.outerR, opts.yBot, ca * opts.outerR + centerZ, nx, 0, nz, 1, 0);
    const v2 = pushVert(sa * opts.outerR, opts.yTop, ca * opts.outerR + centerZ, nx, 0, nz, 1, 1);
    const v3 = pushVert(sa * opts.innerR, opts.yTop, ca * opts.innerR + centerZ, nx, 0, nz, 0, 1);
    pushQuad(v0, v1, v2, v3);
  }

  // Right end cap (+tangent normal at +halfAng)
  {
    const sa = Math.sin(halfAng), ca = Math.cos(halfAng);
    const nx = ca, nz = -sa;
    const v0 = pushVert(sa * opts.outerR, opts.yBot, ca * opts.outerR + centerZ, nx, 0, nz, 0, 0);
    const v1 = pushVert(sa * opts.innerR, opts.yBot, ca * opts.innerR + centerZ, nx, 0, nz, 1, 0);
    const v2 = pushVert(sa * opts.innerR, opts.yTop, ca * opts.innerR + centerZ, nx, 0, nz, 1, 1);
    const v3 = pushVert(sa * opts.outerR, opts.yTop, ca * opts.outerR + centerZ, nx, 0, nz, 0, 1);
    pushQuad(v0, v1, v2, v3);
  }

  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices)
  });
}

/** Sculpted swallowtail military pennant flag mesh (double-sided solid prism, angled out from flagstaff). */
function buildSwallowtailPennantGeometry(): AuraCustomGeometrySpec {
  const pts: readonly [number, number][] = [
    [0.0, 0.0],
    [0.195, 0.014],
    [0.138, 0.052],
    [0.195, 0.092],
    [0.0, 0.106]
  ];
  const halfT = 0.0045;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number => {
    const id = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    return id;
  };
  // Front (+Z) & Back (-Z) triangulated from staff center (0, 0.053) -> notch (0.138, 0.052)
  // Upper lobe: (0, 0.053), (0.138, 0.052), (0.195, 0.092), (0, 0.106)
  // Lower lobe: (0, 0.0), (0.195, 0.014), (0.138, 0.052), (0, 0.053)
  const addFace = (zSign: 1 | -1): void => {
    const z = zSign * halfT;
    const mid = pushV(0.0, 0.053, z, 0, 0, zSign, 0, 0.5);
    const notch = pushV(pts[2]![0], pts[2]![1], z, 0, 0, zSign, 0.72, 0.5);
    const botL = pushV(pts[0]![0], pts[0]![1], z, 0, 0, zSign, 0, 0);
    const botR = pushV(pts[1]![0], pts[1]![1], z, 0, 0, zSign, 1, 0.12);
    const topR = pushV(pts[3]![0], pts[3]![1], z, 0, 0, zSign, 1, 0.88);
    const topL = pushV(pts[4]![0], pts[4]![1], z, 0, 0, zSign, 0, 1);
    if (zSign === 1) {
      indices.push(botL, botR, notch, botL, notch, mid, mid, notch, topR, mid, topR, topL);
    } else {
      indices.push(botL, notch, botR, botL, mid, notch, mid, topR, notch, mid, topL, topR);
    }
  };
  addFace(1);
  addFace(-1);
  // Thin perimeter edge rim
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[(i + 1) % pts.length]!;
    const ex = x1 - x0;
    const ey = y1 - y0;
    const len = Math.hypot(ex, ey) || 1;
    const nx = ey / len;
    const ny = -ex / len;
    const a = pushV(x0, y0, -halfT, nx, ny, 0, 0, 0);
    const b = pushV(x1, y1, -halfT, nx, ny, 0, 1, 0);
    const c = pushV(x1, y1, halfT, nx, ny, 0, 1, 1);
    const d = pushV(x0, y0, halfT, nx, ny, 0, 0, 1);
    indices.push(a, b, c, a, c, d);
  }
  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices)
  });
}

interface StageAnimatedHooks {
  readonly updateAtTime: (app: AuraApp, time: number) => void;
}

async function buildBroadcastScene(
  doc: EpisodeDocument,
  aspect: AspectRatioId,
  alphaMode: "opaque" | "premultiplied",
  initialCam: { readonly position: Vec3; readonly target: Vec3; readonly fov: number }
): Promise<{ readonly builder: AuraSceneBuilder; readonly hooks: StageAnimatedHooks }> {
  const enh = doc.set.enhancement641;
  const templateId: SetTemplate641Id = enh?.templateId ?? "cosmic-stage";
  const seed = Number.isFinite(enh?.seed) ? (enh!.seed as number) : 64101;
  const dyn = enh?.dynamicInputs;
  const spreadX = aspect === "9:16" ? 0.78 : 1;

  const s = scene()
    .background(alphaMode === "premultiplied" ? "#000000" : rgbaToHex(doc.set.clearColor))
    .camera(
      camera.perspective({
        position: [...initialCam.position],
        target: [...initialCam.target],
        fov: initialCam.fov,
        near: 0.1,
        far: 1200
      })
    );

  const updaters: Array<(app: AuraApp, time: number) => void> = [];

  if (templateId === "cosmic-stage") {
    const cosmicPreset: CosmicStagePreset = enh?.cosmicPreset ?? "earth-saturn-rings";
    s.add(world.floatingOrigin({ name: "cosmic-origin", recenterDistance: 500 }));

    if (cosmicPreset === "kerr-black-hole") {
      const bh = dyn?.blackHoleParams;
      const spin = clamp(bh?.spin ?? 0.92, -0.998, 0.998);
      const tempK = Math.max(2400, Math.min(20000, bh?.diskTempK ?? 6200));
      if (alphaMode !== "premultiplied") {
        s.add(
          sky.nebula({
            name: "cosmic-nebula-bg",
            palette: "deep-violet",
            seed,
            milkyWay: 1.18,
            starDensity: 1.75,
            mode: "raymarched"
          })
        );
      }
      s.add(
        world.blackHole({
          name: "kerr-black-hole",
          position: [0, 1.4, -3.5],
          radius: 0.72,
          spin,
          mode: "kerr",
          accretionDisk: {
            tempK,
            doppler: true,
            inner: 1.25,
            outer: 9.2
          }
        })
      );
      if (bh?.warpLines !== false) {
        s.add(
          effects.warpLines({
            name: "kerr-warp-lines",
            speed: 1.2,
            density: 1.1,
            count: 1024,
            seed,
            tint: "#b8dcff"
          })
        );
      }
      s.add(lights.ambient({ name: "cosmic-ambient", color: "#28395e", intensity: 0.28 }));
      s.add(
        lights.directional({
          name: "cosmic-rim-key",
          position: [14, 10, 12],
          target: [0, 1.4, -3.5],
          color: "#ffdca8",
          intensity: 2.2,
          shadow: false
        })
      );
    } else if (cosmicPreset === "mars-orbit") {
      if (alphaMode !== "premultiplied") {
        s.add(sky.nebula({ name: "mars-nebula", palette: "orion", seed, milkyWay: 0.7, starDensity: 1.5 }));
      }
      s.add(
        world
          .planet({
            name: "cosmic-mars-planet",
            preset: "mars",
            position: [0, 1.3, -3.6],
            radius: 2.05,
            atmosphere: "bruneton",
            clouds: 0.08,
            cityLights: 0,
            rings: false,
            sunDirection: [0.78, 0.36, 0.51]
          })
          .runtime({ id: "cosmic-hero-planet" })
      );
      s.add(
        lights.directional({
          name: "mars-sun-key",
          position: [20, 10, 14],
          target: [0, 1.3, -3.6],
          color: "#ffecd6",
          intensity: 2.8,
          shadow: false
        })
      );
      s.add(lights.ambient({ color: "#2b1d1a", intensity: 0.22 }));
      updaters.push((app, t) => {
        app.nodes.get("cosmic-hero-planet")?.setRotation(0.12, t * 0.14, 0.44);
      });
    } else if (cosmicPreset === "nebula-deep") {
      if (alphaMode !== "premultiplied") {
        s.add(sky.nebula({ name: "deep-nebula-sky", palette: "crab", seed, milkyWay: 1.45, starDensity: 2.0, mode: "raymarched" }));
        s.add(
          sky.aurora({
            name: "deep-nebula-aurora",
            intensity: 1.25,
            speed: 0.85,
            mode: "raymarched",
            colors: ["#2dd4bf", "#6366f1", "#f472b6"]
          })
        );
      }
      s.add(
        primitives
          .sphere({
            name: "nebula-protostar",
            position: [0, 1.4, -4.2],
            size: 1.1,
            material: material.emissive({ color: "#fff4d6", emissive: "#ffd580", emissiveIntensity: 2.4, roughness: 0.2 })
          })
          .runtime({ id: "nebula-protostar" })
      );
      s.add(lights.ambient({ color: "#2a2048", intensity: 0.35 }));
    } else {
      // Default: "earth-saturn-rings"
      const p = dyn?.planetParams;
      const preset = p?.preset ?? "earth";
      const tiltRad = ((p?.axialTiltDeg ?? 23.4) * Math.PI) / 180;
      const ringsCfg =
        p?.rings === false
          ? false
          : {
              inner: 1.32,
              outer: 2.52,
              divisions: 3,
              tint: [0.96, 0.9, 0.78] as const,
              opacity: 0.88
            };
      if (alphaMode !== "premultiplied") {
        s.add(
          sky.nebula({
            name: "cosmic-earth-nebula",
            palette: "carina",
            seed,
            milkyWay: 0.72,
            starDensity: 1.65,
            mode: "raymarched"
          })
        );
      }
      s.add(
        world
          .planet({
            name: "cosmic-earth-saturn",
            preset,
            position: [0, 1.35, -3.5],
            radius: 2.05,
            atmosphere: "bruneton",
            clouds: p?.cloudCoverage ?? 0.42,
            cityLights: p?.nightLights === false ? 0 : 1.15,
            rings: ringsCfg,
            sunDirection: [0.76, 0.42, 0.49]
          })
          .rotate(0.14, 0, tiltRad)
          .runtime({ id: "cosmic-hero-planet" })
      );
      s.add(
        lights.directional({
          name: "solar-key",
          position: [22, 12, 14],
          target: [0, 1.35, -3.5],
          color: "#fff5e4",
          intensity: 3.0,
          shadow: false
        })
      );
      s.add(lights.ambient({ color: "#1c2b48", intensity: 0.2 }));
      updaters.push((app, t) => {
        app.nodes.get("cosmic-hero-planet")?.setRotation(0.14, t * 0.08, tiltRad);
      });
    }
  } else if (templateId === "history-diorama") {
    const archetype: DioramaArchetype = enh?.dioramaArchetype ?? "tactical-map";
    const demTile = dyn?.demTile;
    const vExag = demTile?.verticalExaggeration ?? 1.25;

    // Subtle warm indoor museum IBL (keeps war-room shadows rich & dramatic while making brass & obsidian gleam).
    s.add(environments.preset("indoor", { name: "diorama-museum-ibl", background: false, intensity: 0.3 }));

    const walnutTex = createWoodGrainTexture({
      baseHex: "#442a17",
      grainHex: "#24140a",
      highlightHex: "#623f24",
      seed: seed + 11,
      planks: 6,
      repeat: [2.2, 1.6]
    });
    const mahoganyWallTex = createWoodGrainTexture({
      baseHex: "#20140e",
      grainHex: "#120a06",
      highlightHex: "#301e14",
      seed: seed + 29,
      planks: 8,
      vertical: true,
      repeat: [3.5, 1.4]
    });
    const strataTex = createGeologicalStrataTexture(seed + 59);

    const walnutMat = material.pbr({
      color: walnutTex ? "#ffffff" : "#422916",
      ...(walnutTex ? { texture: walnutTex } : {}),
      roughness: 0.38,
      metallic: 0.04,
      clearcoat: 0.16,
      clearcoatRoughness: 0.24
    });
    const darkWalnutMat = material.pbr({
      color: "#22150d",
      roughness: 0.48,
      metallic: 0.05
    });
    const brassMat = material.pbr({
      color: "#d4ab53",
      roughness: 0.24,
      metallic: 0.92
    });
    const agedBronzeMat = material.pbr({
      color: "#7a5d34",
      roughness: 0.34,
      metallic: 0.86
    });
    const obsidianMat = material.pbr({
      color: "#15161c",
      roughness: 0.22,
      metallic: 0.24
    });
    const strataSkirtMat = material.pbr({
      color: strataTex ? "#ffffff" : "#221d19",
      ...(strataTex ? { texture: strataTex } : {}),
      roughness: 0.84,
      metallic: 0.04
    });
    const castIronMat = material.pbr({
      color: "#252327",
      roughness: 0.48,
      metallic: 0.8
    });
    const crimsonVelvetMat = material.pbr({
      color: "#52101c",
      roughness: 0.92,
      metallic: 0.0,
      sheen: 0.65,
      sheenColor: "#9c2438",
      sheenRoughness: 0.52
    });
    const crimsonPennantMat = material.pbr({
      color: "#961c1c",
      roughness: 0.42,
      metallic: 0.08
    });
    const goldPennantMat = material.pbr({
      color: "#c99636",
      roughness: 0.32,
      metallic: 0.55
    });
    const sconceGlowMat = material.emissive({
      color: "#ffe4b5",
      emissive: "#ffb85c",
      emissiveIntensity: 1.35,
      roughness: 0.25
    });

    // Dark obsidian museum floor + moody paneled dark mahogany war-room walls wrapping left, back, and right.
    if (alphaMode !== "premultiplied") {
      s.add(
        primitives.plane({
          name: "diorama-floor",
          size: [40, 40],
          position: [0, 0, 0],
          material: material.pbr({ color: "#110e0c", roughness: 0.48, metallic: 0.06 })
        })
      );
      const galleryWallMat = material.pbr({
        color: mahoganyWallTex ? "#ffffff" : "#1c120d",
        ...(mahoganyWallTex ? { texture: mahoganyWallTex } : {}),
        roughness: 0.76,
        metallic: 0.04
      });
      const galleryPanelMat = material.pbr({ color: "#170f0b", roughness: 0.8, metallic: 0.04 });
      const galleryTrimMat = material.pbr({ color: "#2d1d13", roughness: 0.58, metallic: 0.06 });

      s.add(
        primitives.box({
          name: "diorama-gallery-backwall",
          size: [28, 10, 0.26],
          position: [0, 4.8, -4.65],
          material: galleryWallMat,
          castShadow: false
        })
      );
      s.add(
        primitives.box({
          name: "diorama-gallery-rightwall",
          size: [0.26, 10, 18],
          position: [7.6, 4.8, 0.4],
          material: galleryWallMat,
          castShadow: false
        })
      );
      s.add(
        primitives.box({
          name: "diorama-gallery-leftwall",
          size: [0.26, 10, 18],
          position: [-7.6, 4.8, 0.4],
          material: galleryWallMat,
          castShadow: false
        })
      );
      s.add(primitives.box({ name: "diorama-chair-rail-b", size: [26, 0.14, 0.16], position: [0, 1.55, -4.46], material: galleryTrimMat, castShadow: false }));
      s.add(primitives.box({ name: "diorama-crown-b", size: [26, 0.26, 0.22], position: [0, 5.15, -4.44], material: galleryTrimMat, castShadow: false }));
      s.add(primitives.box({ name: "diorama-chair-rail-r", size: [0.16, 0.14, 16], position: [7.42, 1.55, 0.4], material: galleryTrimMat, castShadow: false }));

      for (let p = -4; p <= 4; p += 1) {
        const px = p * 2.2;
        s.add(
          primitives.box({
            name: `diorama-gallery-pilaster-${p}`,
            size: [0.24, 6.2, 0.16],
            position: [px, 3.1, -4.46],
            material: galleryTrimMat,
            castShadow: false
          })
        );
        if (p < 4) {
          const bayX = px + 1.1;
          s.add(
            primitives.box({
              name: `diorama-wainscot-bay-${p}`,
              size: [1.68, 2.7, 0.08],
              position: [bayX, 3.2, -4.51],
              material: galleryPanelMat,
              castShadow: false
            })
          );
          if (Math.abs(bayX) <= 4.0) {
            s.add(primitives.box({ name: `diorama-sconce-bar-${p}`, size: [0.58, 0.055, 0.08], position: [bayX, 4.42, -4.34], material: brassMat, castShadow: false }));
            s.add(primitives.box({ name: `diorama-sconce-glow-${p}`, size: [0.46, 0.024, 0.04], position: [bayX, 4.39, -4.32], material: sconceGlowMat, castShadow: false }));
          }
        }
      }
      for (let rz = -3; rz <= 3; rz += 1) {
        s.add(
          primitives.box({
            name: `diorama-right-pilaster-${rz}`,
            size: [0.16, 6.2, 0.24],
            position: [7.42, 3.1, rz * 2.1],
            material: galleryTrimMat,
            castShadow: false
          })
        );
      }
    }

    // Carved satin-walnut museum display table (beveled tabletop slab + recessed pedestal base + brass trim).
    s.add(
      primitives.roundedBox({
        name: "diorama-walnut-base",
        size: [5.18, 0.72, 3.4],
        position: [0, 0.36, -0.6],
        params: { radius: 0.025, widthSegments: 2 },
        material: darkWalnutMat
      })
    );
    s.add(
      primitives.roundedBox({
        name: "diorama-walnut-plinth",
        size: [5.56, 0.14, 3.76],
        position: [0, 0.77, -0.6],
        params: { radius: 0.03, widthSegments: 3 },
        material: walnutMat
      })
    );
    s.add(primitives.box({ name: "diorama-brass-f", size: [5.62, 0.045, 0.055], position: [0, 0.855, 1.28], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-b", size: [5.62, 0.045, 0.055], position: [0, 0.855, -2.48], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-l", size: [0.055, 0.045, 3.8], position: [-2.78, 0.855, -0.6], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-r", size: [0.055, 0.045, 3.8], position: [2.78, 0.855, -0.6], material: brassMat }));

    // High-density 128x128 eroded relief / USGS DEM terrain mesh with baked 768x512 cartographic contour texture
    // + separate solid 4-sided geological cross-section skirt mesh flush to the walnut tabletop.
    const terrain = await buildDioramaTerrainGeometry({
      seed,
      archetype,
      verticalExaggeration: vExag,
      autoBiome: demTile?.autoBiome,
      demSource: demTile?.source,
      boundsMeters: demTile?.boundsMeters
    });
    s.add(
      geometry.custom(terrain.geometry, {
        name: "diorama-relief-terrain",
        position: [0, terrain.baseY, terrain.centerZ],
        material: material.pbr({
          color: "#ffffff",
          ...(terrain.terrainTexture ? { texture: terrain.terrainTexture } : {}),
          roughness: 0.88,
          metallic: 0.02
        })
      })
    );
    s.add(
      geometry.custom(terrain.skirtGeometry, {
        name: "diorama-terrain-skirt",
        position: [0, terrain.baseY, terrain.centerZ],
        material: strataSkirtMat
      })
    );

    // Clean mitered dark-obsidian / walnut museum frame collar & antique satin-brass corner brackets hugging the terrain skirt flush on tabletop.
    const halfW = terrain.width * 0.5;
    const halfD = terrain.depth * 0.5;
    const collarH = 0.115;
    const collarY = terrain.baseY + collarH * 0.5;
    const collarT = 0.06;
    s.add(primitives.box({ name: "diorama-skirt-trim-f", size: [terrain.width + collarT * 2, collarH, collarT], position: [0, collarY, terrain.centerZ + halfD + collarT * 0.42], material: obsidianMat }));
    s.add(primitives.box({ name: "diorama-skirt-trim-b", size: [terrain.width + collarT * 2, collarH, collarT], position: [0, collarY, terrain.centerZ - halfD - collarT * 0.42], material: obsidianMat }));
    s.add(primitives.box({ name: "diorama-skirt-trim-l", size: [collarT, collarH, terrain.depth + collarT * 2], position: [-halfW - collarT * 0.42, collarY, terrain.centerZ], material: obsidianMat }));
    s.add(primitives.box({ name: "diorama-skirt-trim-r", size: [collarT, collarH, terrain.depth + collarT * 2], position: [halfW + collarT * 0.42, collarY, terrain.centerZ], material: obsidianMat }));

    const brassStripY = terrain.baseY + collarH + 0.008;
    s.add(primitives.box({ name: "diorama-collar-brass-f", size: [terrain.width + collarT * 2.2, 0.018, 0.066], position: [0, brassStripY, terrain.centerZ + halfD + collarT * 0.42], material: brassMat }));
    s.add(primitives.box({ name: "diorama-collar-brass-b", size: [terrain.width + collarT * 2.2, 0.018, 0.066], position: [0, brassStripY, terrain.centerZ - halfD - collarT * 0.42], material: brassMat }));
    s.add(primitives.box({ name: "diorama-collar-brass-l", size: [0.066, 0.018, terrain.depth + collarT * 2.2], position: [-halfW - collarT * 0.42, brassStripY, terrain.centerZ], material: brassMat }));
    s.add(primitives.box({ name: "diorama-collar-brass-r", size: [0.066, 0.018, terrain.depth + collarT * 2.2], position: [halfW + collarT * 0.42, brassStripY, terrain.centerZ], material: brassMat }));

    const cornerSigns: readonly [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    cornerSigns.forEach(([sx, sz], cIdx) => {
      const cx = sx * (halfW + collarT * 0.65);
      const cz = terrain.centerZ + sz * (halfD + collarT * 0.65);
      s.add(primitives.box({ name: `diorama-bracket-x-${cIdx}`, size: [0.28, 0.135, 0.032], position: [cx - sx * 0.12, collarY + 0.006, cz + sz * 0.016], material: brassMat }));
      s.add(primitives.box({ name: `diorama-bracket-z-${cIdx}`, size: [0.032, 0.135, 0.28], position: [cx + sx * 0.016, collarY + 0.006, cz - sz * 0.12], material: brassMat }));
      s.add(primitives.sphere({ name: `diorama-rivet-${cIdx}`, size: 0.034, position: [cx + sx * 0.012, brassStripY + 0.012, cz + sz * 0.012], material: brassMat }));
    });

    // Optional real `world.osmCity` urban architectural block layer seated cleanly on terrain height.
    if (dyn?.osmCity) {
      const hScale = clamp(dyn.osmCity.buildingHeightScale ?? 1.0, 0.2, 4.0);
      try {
        const cityMat = material.pbr({ color: "#c2b6a4", roughness: 0.72, metallic: 0.08 });
        let mountedBlocks = 0;
        if (isFetchableUrl(dyn.osmCity.source)) {
          const res = await fetch(dyn.osmCity.source).catch(() => null);
          if (res?.ok) {
            const osmBuilder = world.osmCity(dyn.osmCity.source, { interiors: true, trees: false });
            const streamer = osmBuilder.handle.mountBinary(await res.arrayBuffer());
            const stats = streamer.getStats?.();
            mountedBlocks = (stats as { readonly totalBuildings?: number } | undefined)?.totalBuildings ?? 0;
          }
        }
        if (mountedBlocks === 0) {
          // Procedural skyline: a dense tower core that thins into low blocks, on land only.
          const osmSeed = seed + hashStringSeed(dyn.osmCity.source);
          const step = 0.17;
          let b = 0;
          for (let gx = -1.6; gx <= 1.6; gx += step) {
            for (let gz = -1.15; gz <= 0.75; gz += step) {
              const n1 = valueNoise2(gx * 7.3, gz * 5.1, osmSeed);
              const n2 = valueNoise2(gz * 9.7, gx * 6.1, osmSeed + 17);
              const core = Math.exp(-((gx - 0.1) ** 2 / 0.42 + (gz + 0.35) ** 2 / 0.22));
              if (n1 > 0.34 + core * 0.6) continue;
              const bx = gx + (n2 - 0.5) * 0.05;
              const bz = gz + (n1 - 0.5) * 0.05;
              const by = terrain.sampleWorldHeight(bx, bz);
              const slope = Math.abs(terrain.sampleWorldHeight(bx + 0.08, bz) - by) + Math.abs(terrain.sampleWorldHeight(bx, bz + 0.08) - by);
              if (by < terrain.waterLevelY + 0.02 || slope > 0.07) continue;
              const bh = (0.05 + n2 * 0.07 + core * (0.22 + n2 * 0.4)) * hScale;
              const w = 0.07 + n2 * 0.04;
              s.add(primitives.box({ name: `diorama-osm-block-${b}`, size: [w, bh, w * (0.8 + n1 * 0.5)], position: [bx, by + bh * 0.5 - 0.01, bz], material: cityMat }));
              b += 1;
            }
          }
        }
      } catch {
        // Non-fatal: continue with relief terrain.
      }
    }

    // Rich deep glossy ocean navy-sapphire Sierra coastal water strictly bounded inside the carved basin (ZERO clipping/overhang, ZERO milky foam).
    const waterEnv = world.environmentProfile({
      sky: [0.05, 0.11, 0.21],
      sunDirection: [0.55, 0.74, 0.39],
      sunColor: [1.0, 0.86, 0.62],
      sunIlluminanceLux: 11500
    });
    s.add(
      world.water({
        id: "diorama-coast-water",
        kind: "lake",
        shape: {
          kind: "polygon",
          points: terrain.waterPolygon.map((p) => [p[0], p[1]] as [number, number])
        },
        height: terrain.waterLevelY,
        optics: "sierra",
        deepColor: "#071e38",
        shallowColor: "#14486b",
        scatterColor: "#082440",
        absorption: [3.4, 1.45, 0.78],
        clarity: 0.42,
        turbidity: 0.05,
        refraction: false,
        reflection: "ibl",
        reflectionScale: 0.38,
        sunGlint: 1.45,
        normalScale: 1.15,
        detailSize: 0.52,
        windStrength: 0.75,
        foam: { shoreDepth: 0, crest: 2.0 },
        waves: [
          { directionDeg: 28, wavelength: 0.42, steepness: 0.02, speed: 0.52 },
          { directionDeg: 118, wavelength: 0.26, steepness: 0.016, speed: 0.64 },
          { directionDeg: 214, wavelength: 0.16, steepness: 0.012, speed: 0.74 }
        ],
        environment: waterEnv,
        wake: false
      })
    );

    // Terrain-hugging glowing animated tactical front-line corridor spline + sculpted satin-brass command markers.
    // A procedural city is the subject itself: no campaign route or command flags on top of it.
    const waypointXZ: readonly (readonly [number, number])[] = dyn?.osmCity?.source.startsWith("procedural:") ? [] : [
      [-1.72, 0.16],
      [-0.95, -0.22],
      [-0.12, -0.62],
      [0.82, -0.94],
      [1.66, -1.22]
    ];
    const denseRoutePts: [number, number, number][] = [];
    for (let seg = 0; seg < waypointXZ.length - 1; seg += 1) {
      const [x0, z0] = waypointXZ[seg]!;
      const [x1, z1] = waypointXZ[seg + 1]!;
      const steps = 7;
      for (let st = 0; st < (seg === waypointXZ.length - 2 ? steps + 1 : steps); st += 1) {
        const t = st / steps;
        const wx = x0 + (x1 - x0) * t;
        const wz = z0 + (z1 - z0) * t + Math.sin(t * Math.PI) * 0.045 * (seg % 2 === 0 ? 1 : -1);
        const wy = terrain.sampleWorldHeight(wx, wz) + 0.026;
        denseRoutePts.push([wx, wy, wz]);
      }
    }
    const splineMat = material.emissive({
      color: "#ffd166",
      emissive: "#f59e0b",
      emissiveIntensity: 1.55,
      roughness: 0.24
    });
    const ringGlowMat = material.emissive({
      color: "#f5b041",
      emissive: "#d97706",
      emissiveIntensity: 0.95,
      roughness: 0.28
    });
    if (denseRoutePts.length > 1) s.add(
      primitives.tube({
        name: "diorama-tactical-spline",
        params: { path: denseRoutePts, radius: 0.024, tubularSegments: 72, radialSegments: 10 },
        material: splineMat
      })
    );

    const pennantGeo = buildSwallowtailPennantGeometry();
    waypointXZ.forEach(([px, pz], idx) => {
      const py = terrain.sampleWorldHeight(px, pz);
      const headingYaw = -0.34 + idx * 0.08;
      // Subtle amber emissive base ring hugging terrain surface.
      s.add(
        primitives.torus({
          name: `diorama-marker-ring-${idx}`,
          size: 0.165,
          position: [px, py + 0.012, pz],
          rotation: [Math.PI / 2, 0, 0],
          params: { tube: 0.018, radialSegments: 24, tubularSegments: 10 },
          material: ringGlowMat
        })
      );
      // Lower octagonal aged-bronze plinth disc.
      s.add(
        primitives.cylinder({
          name: `diorama-marker-plinth-${idx}`,
          size: [0.115, 0.028, 0.115],
          position: [px, py + 0.018, pz],
          params: { radialSegments: 8 },
          material: agedBronzeMat
        })
      );
      // Faceted beveled hexagonal satin-brass obelisk base.
      s.add(
        primitives.cylinder({
          name: `diorama-marker-obelisk-${idx}`,
          size: [0.095, 0.095, 0.095],
          position: [px, py + 0.075, pz],
          params: { radialSegments: 6, radiusTop: 0.22, radiusBottom: 0.48 },
          material: brassMat
        })
      );
      // Slender turned satin-brass flagstaff + faceted spearhead finial.
      s.add(
        primitives.cylinder({
          name: `diorama-marker-staff-${idx}`,
          size: [0.017, 0.31, 0.017],
          position: [px, py + 0.26, pz],
          params: { radialSegments: 12 },
          material: brassMat
        })
      );
      s.add(
        primitives.cone({
          name: `diorama-marker-finial-${idx}`,
          size: [0.036, 0.052, 0.036],
          position: [px, py + 0.435, pz],
          params: { radialSegments: 6 },
          material: brassMat
        })
      );
      // Angled crimson / gold swallowtail military pennant flag.
      s.add(
        geometry
          .custom(pennantGeo, {
            name: `diorama-marker-pennant-${idx}`,
            position: [px, py + 0.295, pz],
            rotation: [0, headingYaw, -0.05],
            material: idx % 2 === 0 ? crimsonPennantMat : goldPennantMat
          })
          .runtime({ id: `diorama-pin-${idx}` })
      );
      // Brass collar sleeves fastening pennant to staff.
      s.add(primitives.cylinder({ name: `diorama-marker-collar-${idx}`, size: [0.028, 0.018, 0.028], position: [px, py + 0.395, pz], material: brassMat }));
    });

    // Multi-part museum brass armillary / compass astrolabe relic on stepped obsidian & deep crimson velvet display block.
    const pedX = archetype === "artifact-pedestal" ? 0 : -1.84;
    const pedZ = archetype === "artifact-pedestal" ? -0.6 : -1.46;
    const pedBaseY = terrain.sampleWorldHeight(pedX, pedZ);

    // Stepped obsidian display block + antique brass base collar + museum plaque + deep crimson velvet cushion.
    s.add(
      primitives.box({
        name: "diorama-relic-brass-foot",
        size: [0.68, 0.035, 0.68],
        position: [pedX, pedBaseY + 0.012, pedZ],
        material: brassMat
      })
    );
    s.add(
      primitives.roundedBox({
        name: "diorama-relic-pedestal",
        size: [0.62, 0.22, 0.62],
        position: [pedX, pedBaseY + 0.135, pedZ],
        params: { radius: 0.03, widthSegments: 3 },
        material: obsidianMat
      })
    );
    s.add(
      primitives.box({
        name: "diorama-relic-plaque",
        size: [0.24, 0.068, 0.016],
        position: [pedX, pedBaseY + 0.13, pedZ + 0.312],
        material: brassMat
      })
    );
    s.add(
      primitives.roundedBox({
        name: "diorama-relic-velvet",
        size: [0.54, 0.044, 0.54],
        position: [pedX, pedBaseY + 0.258, pedZ],
        params: { radius: 0.08, widthSegments: 3 },
        material: crimsonVelvetMat
      })
    );

    // Classical fluted bronze pedestal stand (turned lathe profile) cradling the armillary sphere.
    const armStandY = pedBaseY + 0.278;
    s.add(
      primitives.lathe({
        name: "diorama-armillary-stand",
        position: [pedX, armStandY, pedZ],
        params: {
          points: [
            [0.145, 0.0],
            [0.145, 0.024],
            [0.115, 0.036],
            [0.085, 0.055],
            [0.036, 0.085],
            [0.028, 0.145],
            [0.042, 0.175],
            [0.024, 0.205],
            [0.068, 0.235],
            [0.056, 0.245]
          ],
          radialSegments: 24
        },
        material: agedBronzeMat
      })
    );

    // Concentric tilted thin brass armillary rings + engraved equatorial band + polar axis + central dark obsidian celestial globe.
    const armCenterY = armStandY + 0.44;
    s.add(
      primitives
        .torus({
          name: "diorama-armillary-meridian-outer",
          size: 0.46,
          position: [pedX, armCenterY, pedZ],
          rotation: [0.06, 0.38, 0],
          params: { tube: 0.022, radialSegments: 40, tubularSegments: 14 },
          material: brassMat
        })
        .runtime({ id: "diorama-relic-artifact" })
    );
    s.add(
      primitives
        .torus({
          name: "diorama-armillary-equator-band",
          size: 0.4,
          position: [pedX, armCenterY, pedZ],
          rotation: [1.14, 0.38, 0.34],
          params: { tube: 0.026, radialSegments: 40, tubularSegments: 14 },
          material: agedBronzeMat
        })
        .runtime({ id: "diorama-armillary-equator" })
    );
    s.add(
      primitives
        .torus({
          name: "diorama-armillary-colure-inner",
          size: 0.33,
          position: [pedX, armCenterY, pedZ],
          rotation: [0.42, 1.52, -0.35],
          params: { tube: 0.018, radialSegments: 36, tubularSegments: 12 },
          material: brassMat
        })
        .runtime({ id: "diorama-armillary-inner" })
    );
    // Diagonal polar axis rod + North/South pole brass finials.
    s.add(
      primitives.cylinder({
        name: "diorama-armillary-axis",
        size: [0.012, 0.52, 0.012],
        position: [pedX, armCenterY, pedZ],
        rotation: [0.36, 0.25, -0.32],
        params: { radialSegments: 12 },
        material: brassMat
      })
    );
    // Central dark obsidian celestial globe + fine gold equatorial girdle.
    s.add(
      primitives.sphere({
        name: "diorama-armillary-globe",
        size: 0.145,
        position: [pedX, armCenterY, pedZ],
        material: obsidianMat
      })
    );
    s.add(
      primitives.torus({
        name: "diorama-armillary-globe-band",
        size: 0.165,
        position: [pedX, armCenterY, pedZ],
        rotation: [1.14, 0.38, 0.34],
        params: { tube: 0.015, radialSegments: 28, tubularSegments: 10 },
        material: brassMat
      })
    );
    updaters.push((app, t) => {
      app.nodes.get("diorama-relic-artifact")?.setRotation(0.06, 0.38 + t * 0.32, 0);
      app.nodes.get("diorama-armillary-equator")?.setRotation(1.14, 0.38 - t * 0.22, 0.34);
      app.nodes.get("diorama-armillary-inner")?.setRotation(0.42, 1.52 + t * 0.45, -0.35);
    });

    if (archetype === "architectural-relief") {
      const stoneMat = material.pbr({ color: "#d5cbb8", roughness: 0.72, metallic: 0.04 });
      for (let c = 0; c < 4; c += 1) {
        const cx = -0.9 + c * 0.6;
        const cz = -1.35;
        const cy = terrain.sampleWorldHeight(cx, cz);
        s.add(
          primitives.cylinder({
            name: `diorama-colonnade-${c}`,
            size: [0.11, 0.54, 0.11],
            position: [cx, cy + 0.26, cz],
            material: stoneMat
          })
        );
      }
    } else if (archetype === "timeline-zoom") {
      for (let r = 0; r < 3; r += 1) {
        const rx = -1.2 + r * 1.2;
        const ry = terrain.sampleWorldHeight(rx, -0.65) + 0.24;
        s.add(
          primitives
            .torus({
              name: `diorama-timeline-ring-${r}`,
              size: 0.44,
              position: [rx, ry, -0.65],
              rotation: [Math.PI / 2, 0, 0],
              material: brassMat
            })
            .runtime({ id: `diorama-timeline-ring-${r}` })
        );
      }
      updaters.push((app, t) => {
        for (let r = 0; r < 3; r += 1) {
          app.nodes.get(`diorama-timeline-ring-${r}`)?.setRotation(Math.PI / 2, 0, t * 0.35 + r);
        }
      });
    }

    // Crisp micro-flame beacons seated inside dark cast-iron fluted bowl braziers on exact terrain surface.
    const flameXZ: readonly (readonly [number, number])[] = [
      [-1.36, -0.34],
      [0.48, -0.78],
      [1.62, -1.16]
    ];
    const emberMat = material.emissive({
      color: "#ff6b1a",
      emissive: "#ff4500",
      emissiveIntensity: 1.85,
      roughness: 0.65
    });
    flameXZ.forEach(([fx, fz], idx) => {
      const fy = terrain.sampleWorldHeight(fx, fz);
      s.add(
        primitives.lathe({
          name: `diorama-brazier-${idx}`,
          position: [fx, fy - 0.006, fz],
          params: {
            points: [
              [0.058, 0.0],
              [0.064, 0.016],
              [0.036, 0.034],
              [0.044, 0.054],
              [0.088, 0.088],
              [0.098, 0.104],
              [0.082, 0.108],
              [0.064, 0.082]
            ],
            radialSegments: 16
          },
          material: castIronMat
        })
      );
      s.add(
        primitives.torus({
          name: `diorama-brazier-rim-${idx}`,
          size: 0.185,
          position: [fx, fy + 0.096, fz],
          rotation: [Math.PI / 2, 0, 0],
          params: { tube: 0.032, radialSegments: 16, tubularSegments: 8 },
          material: agedBronzeMat
        })
      );
      s.add(
        primitives.cylinder({
          name: `diorama-brazier-embers-${idx}`,
          size: [0.125, 0.016, 0.125],
          position: [fx, fy + 0.084, fz],
          material: emberMat
        })
      );
      s.add(
        effects.fire({
          name: `diorama-beacon-fire-${idx}`,
          kind: "torch",
          position: [fx, fy + 0.092, fz],
          scale: 0.25,
          intensity: 1.1,
          smoke: 0.25,
          light: true,
          lightIntensity: 2.2,
          lightDistance: 2.1,
          shadow: false
        })
      );
    });

    // Sculptural moody museum lighting: warm overhead raking key + subtle relic accent + cool slate fill (ZERO overexposure!).
    s.add(
      lights.key({
        name: "diorama-key",
        position: [3.6, 5.4, 3.8],
        target: [0, 1.05, -0.6],
        color: "#ffe1b5",
        intensity: 1.85,
        shadow: enh?.vsmShadows !== false
      })
    );
    s.add(
      lights.spot({
        name: "diorama-overhead-museum-spot",
        position: [-0.4, 4.9, 0.9],
        target: [0.1, 1.02, -0.5],
        color: "#ffdcab",
        intensity: 2.2,
        angle: Math.PI / 4.5,
        penumbra: 0.72,
        distance: 11
      })
    );
    s.add(
      lights.area({
        name: "diorama-cool-fill",
        shape: "rect",
        position: [-4.6, 3.6, 2.9],
        direction: [0.66, -0.48, -0.58],
        size: [3.2, 1.9],
        color: "#8ab0dc",
        intensity: 0.85
      })
    );
    s.add(
      lights.spot({
        name: "diorama-relic-spot",
        position: [pedX + 0.45, 4.2, pedZ + 1.1],
        target: [pedX, armCenterY, pedZ],
        color: "#ffe4b3",
        intensity: 2.6,
        angle: Math.PI / 8,
        penumbra: 0.65,
        distance: 8
      })
    );
    s.add(
      lights.area({
        name: "diorama-warm-rim",
        shape: "tube",
        position: [0, 3.6, -3.55],
        direction: [0, -0.35, -0.93],
        size: [7.2, 0.2],
        color: "#c88642",
        intensity: 1.55
      })
    );
    s.add(lights.point({ name: "diorama-wall-wash-r", position: [4.8, 3.1, -2.6], color: "#c47c38", intensity: 2.2, distance: 8.5 }));
    s.add(lights.hemisphere({ skyColor: "#a89882", groundColor: "#140e0a", intensity: 0.28 }));
  } else if (templateId === "broadcast-desk") {
    // Controlled softbox studio IBL so brushed aluminum, satin brass, honed slate floor, and monitor glass reflect cleanly.
    s.add(environments.studio({ name: "broadcast-studio-ibl", preset: "softbox", background: false, intensity: 0.52 }));

    const slateFloorTex = createSlateFloorTexture(seed + 101);
    const acousticWallTex = createAcousticPanelTexture(seed + 203);
    const deskWalnutTex = createWoodGrainTexture({
      baseHex: "#5b3a22",
      grainHex: "#341e10",
      highlightHex: "#785030",
      seed: seed + 307,
      planks: 8,
      repeat: [2.4, 1.4]
    });
    const oakSlatTex = createWoodGrainTexture({
      baseHex: "#8c6038",
      grainHex: "#5c3a1e",
      highlightHex: "#ab7b4c",
      seed: seed + 409,
      planks: 4,
      vertical: true,
      repeat: [1.0, 2.4]
    });
    const monitorGlassTex = createStudioMonitorGlassTexture();
    const laptopScreenTex = createLaptopTelemetryTexture();

    const familyRemap = doc.set.enhancement641?.materialFamilyRemap;
    const floorMat = material.pbr(tunedSurface("wetPavement", {
      color: slateFloorTex ? "#ffffff" : "#151c28",
      ...(slateFloorTex ? { texture: slateFloorTex } : {}),
      roughness: 0.24,
      metallic: 0.14,
      clearcoat: 0.28,
      clearcoatRoughness: 0.18
    }, familyRemap));
    const riserMat = material.pbr({
      color: slateFloorTex ? "#d0d8e6" : "#181f2c",
      ...(slateFloorTex ? { texture: slateFloorTex } : {}),
      roughness: 0.3,
      metallic: 0.18
    });
    const wallMat = material.pbr({
      color: acousticWallTex ? "#ffffff" : "#141c2b",
      ...(acousticWallTex ? { texture: acousticWallTex } : {}),
      roughness: 0.88,
      metallic: 0.03
    });
    const wallBayMat = material.pbr({ color: "#101622", roughness: 0.82, metallic: 0.06 });
    const acousticFeltMat = material.pbr({ color: "#0b0f17", roughness: 0.96, metallic: 0.0 });
    const mullionMat = material.pbr({ color: "#20293a", roughness: 0.44, metallic: 0.5 });
    const deskWalnutMat = material.pbr({
      color: deskWalnutTex ? "#ffffff" : "#5a3a22",
      ...(deskWalnutTex ? { texture: deskWalnutTex } : {}),
      roughness: 0.44,
      metallic: 0.03,
      clearcoat: 0.06,
      clearcoatRoughness: 0.26
    });
    const oakSlatMat = material.pbr({
      color: oakSlatTex ? "#ffffff" : "#8c6038",
      ...(oakSlatTex ? { texture: oakSlatTex } : {}),
      roughness: 0.54,
      metallic: 0.03
    });
    const obsidianFasciaMat = material.pbr({ color: "#141a24", roughness: 0.36, metallic: 0.44 });
    const darkAnodizedMat = material.pbr({ color: "#1a1f28", roughness: 0.36, metallic: 0.76 });
    const brushedAluminumMat = material.pbr(tunedSurface("brushedMetal", { color: "#b6c2d2", roughness: 0.24, metallic: 0.88 }, familyRemap));
    const monitorBezelMat = material.pbr({ color: "#6c7a8e", roughness: 0.24, metallic: 0.88 });
    const satinBrassMat = material.pbr({ color: "#cca450", roughness: 0.26, metallic: 0.9 });
    const leatherMat = material.pbr({ color: "#241914", roughness: 0.76, metallic: 0.02 });
    const ceramicMat = material.pbr({ color: "#dcd5c8", roughness: 0.26, metallic: 0.04, clearcoat: 0.3, clearcoatRoughness: 0.16 });
    const foamMat = material.pbr({ color: "#15171c", roughness: 0.96, metallic: 0.0 });
    const cyanEdgeMat = material.emissive({ color: "#5ce1ff", emissive: "#38bdf8", emissiveIntensity: 1.05, roughness: 0.2 });
    const amberCoveMat = material.emissive({ color: "#ffd596", emissive: "#f09c38", emissiveIntensity: 1.15, roughness: 0.25 });
    const screenHaloMat = material.emissive({ color: "#132642", emissive: "#163864", emissiveIntensity: 0.32, roughness: 0.42 });
    const screenGlassMat = material.pbr({
      color: monitorGlassTex ? "#ffffff" : "#081224",
      ...(monitorGlassTex ? { texture: monitorGlassTex, emissiveMap: monitorGlassTex } : {}),
      emissive: "#8bb8e8",
      emissiveIntensity: 0.32,
      roughness: 0.12,
      metallic: 0.16,
      clearcoat: 0.45,
      clearcoatRoughness: 0.12
    });
    const laptopScreenMat = material.pbr({
      color: laptopScreenTex ? "#ffffff" : "#0a1930",
      ...(laptopScreenTex ? { texture: laptopScreenTex, emissiveMap: laptopScreenTex } : {}),
      emissive: "#9ed0ff",
      emissiveIntensity: 0.58,
      roughness: 0.16,
      metallic: 0.1
    });

    // Full architectural studio floor, back acoustic wall, angled wing walls, soffit beam & baseboard (ZERO empty black void).
    if (alphaMode !== "premultiplied") {
      s.add(primitives.plane({ name: "broadcast-floor", size: [48, 48], position: [0, 0, 0], material: floorMat }));
      s.add(primitives.box({ name: "broadcast-wall", size: [22, 7.6, 0.24], position: [0, 3.8, -3.92], material: wallMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-wing-l", size: [9.5, 7.6, 0.24], position: [-7.4, 3.8, -1.6], rotation: [0, 0.48, 0], material: wallMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-wing-r", size: [9.5, 7.6, 0.24], position: [7.4, 3.8, -1.6], rotation: [0, -0.48, 0], material: wallMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-soffit-beam", size: [20, 0.48, 1.6], position: [0, 4.74, -3.22], material: wallBayMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-soffit-brass", size: [18, 0.032, 0.06], position: [0, 4.49, -2.44], material: satinBrassMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-baseboard-b", size: [20, 0.14, 0.14], position: [0, 0.07, -3.76], material: mullionMat, castShadow: false }));
      // Recessed center architectural monitor wall panel + subtle brass architectural datum trims.
      s.add(primitives.box({ name: "broadcast-wall-center-panel", size: [4.76, 4.45, 0.12], position: [0, 2.34, -3.74], material: wallBayMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-datum-top", size: [18, 0.036, 0.08], position: [0, 4.44, -3.7], material: satinBrassMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-screen-backlight", size: [3.9, 2.28, 0.04], position: [0, 2.12, -3.62], material: screenHaloMat, castShadow: false }));

      // Architectural vertical mullions, shadow-gap bays & recessed vertical warm-amber cove sconces on outer walls.
      for (const side of [-1, 1] as const) {
        const sx = side * 5.35 * spreadX;
        s.add(primitives.box({ name: `broadcast-pilaster-outer-${side}`, size: [0.22, 4.55, 0.22], position: [sx, 2.34, -3.66], material: mullionMat, castShadow: false }));
        s.add(primitives.box({ name: `broadcast-cove-outer-${side}`, size: [0.034, 4.18, 0.034], position: [sx - side * 0.14, 2.32, -3.64], material: amberCoveMat, castShadow: false }));
        // Subtle recessed architectural acoustic framing ribs on the outer flanking walls.
        s.add(primitives.box({ name: `broadcast-wall-rib-${side}`, size: [0.1, 4.55, 0.1], position: [side * 6.5 * spreadX, 2.34, -3.74], material: mullionMat, castShadow: false }));
        for (let ws = 0; ws < 6; ws += 1) {
          const along = -1.8 + ws * 0.36;
          const wx = side * (6.2 + along * 0.46);
          const wz = -2.0 + along * 0.88;
          s.add(
            primitives.box({
              name: `broadcast-wing-slat-${side}-${ws}`,
              size: [0.088, 4.35, 0.11],
              position: [wx, 2.32, wz],
              rotation: [0, -side * 0.48, 0],
              material: oakSlatMat,
              castShadow: false
            })
          );
        }
      }
    }

    // Full floor-to-ceiling left & right warm oak vertical acoustic slat bays mounted over dark acoustic felt backing.
    for (const side of [-1, 1] as const) {
      const bayCenter = side * 3.88 * spreadX;
      const bayWidth = 2.6 * spreadX;
      s.add(
        primitives.box({
          name: `broadcast-slat-backing-${side}`,
          size: [bayWidth, 4.36, 0.08],
          position: [bayCenter, 2.32, -3.76],
          material: acousticFeltMat,
          castShadow: false
        })
      );
      const slatCount = 15;
      const startX = bayCenter - bayWidth * 0.47;
      const stepX = (bayWidth * 0.94) / (slatCount - 1);
      for (let i = 0; i < slatCount; i += 1) {
        s.add(
          primitives.box({
            name: `broadcast-slat-${side}-${i}`,
            size: [0.082 * spreadX, 4.3, 0.11],
            position: [startX + i * stepX, 2.32, -3.66],
            material: oakSlatMat,
            castShadow: false
          })
        );
      }
      // Vertical dark-gunmetal mullions + recessed hairline cool-cyan & warm-amber architectural light channels.
      s.add(primitives.box({ name: `broadcast-mullion-in-${side}`, size: [0.14, 4.5, 0.18], position: [side * 2.48 * spreadX, 2.34, -3.66], material: mullionMat, castShadow: false }));
      s.add(primitives.box({ name: `broadcast-strip-cyan-${side}`, size: [0.026, 4.18, 0.03], position: [side * 2.39 * spreadX, 2.32, -3.6], material: cyanEdgeMat, castShadow: false }));
      s.add(primitives.box({ name: `broadcast-strip-amber-${side}`, size: [0.03, 4.18, 0.03], position: [side * 2.58 * spreadX, 2.32, -3.62], material: amberCoveMat, castShadow: false }));
    }

    // Stepped curved dark honed-basalt studio riser platform beneath anchor desk (satin-brass lip strictly recessed along outer rim!).
    s.add(
      primitives.cylinder({
        name: "broadcast-studio-riser",
        size: [5.32, 0.128, 3.36],
        position: [0, 0.064, -0.32],
        params: { radialSegments: 56 },
        material: riserMat
      })
    );
    s.add(
      primitives.cylinder({
        name: "broadcast-riser-brass-lip",
        size: [5.38, 0.022, 3.42],
        position: [0, 0.098, -0.32],
        params: { radialSegments: 56 },
        material: satinBrassMat
      })
    );
    s.add(
      primitives.cylinder({
        name: "broadcast-riser-cove-glow",
        size: [5.22, 0.018, 3.26],
        position: [0, 0.012, -0.32],
        params: { radialSegments: 56 },
        material: amberCoveMat,
        castShadow: false
      })
    );

    // Multi-layered curved architectural anchor desk seated flush on the Y=0.12 studio riser.
    const deskArc = { halfAngle: 0.74, segs: 42, centerZ: -1.92 };
    // 1) Recessed anodized-obsidian plinth base + subtle warm-amber toe-kick glow.
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 1.66, outerR: 2.26, yBot: 0.12, yTop: 0.25 }),
        { name: "broadcast-desk-plinth", material: darkAnodizedMat }
      )
    );
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 2.24, outerR: 2.285, yBot: 0.132, yTop: 0.156 }),
        { name: "broadcast-desk-toekick-glow", material: amberCoveMat, castShadow: false }
      )
    );
    // 2) Main sculpted brushed-obsidian curved front fascia + 15 curved architectural flutes following the arc.
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 1.64, outerR: 2.4, yBot: 0.25, yTop: 0.855 }),
        { name: "broadcast-anchor-desk", material: obsidianFasciaMat }
      )
    );
    const fluteCount = 15;
    for (let f = 0; f < fluteCount; f += 1) {
      const u = f / (fluteCount - 1);
      const ang = -0.68 + u * 1.36;
      const fx = Math.sin(ang) * 2.408;
      const fz = Math.cos(ang) * 2.408 + deskArc.centerZ;
      s.add(
        primitives.box({
          name: `broadcast-desk-flute-${f}`,
          size: [0.032, 0.54, 0.028],
          position: [fx, 0.555, fz],
          rotation: [0, ang, 0],
          material: f % 2 === 0 ? darkAnodizedMat : satinBrassMat
        })
      );
    }
    // 3) Curved satin-brass reveal rails sandwiching a hairline cool-cyan architectural edge light strip.
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 2.38, outerR: 2.435, yBot: 0.855, yTop: 0.874 }),
        { name: "broadcast-desk-brass-lower", material: satinBrassMat }
      )
    );
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 2.37, outerR: 2.42, yBot: 0.874, yTop: 0.892 }),
        { name: "broadcast-desk-accent", material: cyanEdgeMat, castShadow: false }
      )
    );
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 2.38, outerR: 2.435, yBot: 0.892, yTop: 0.908 }),
        { name: "broadcast-desk-brass-upper", material: satinBrassMat }
      )
    );
    // 4) Overhanging beveled satin-walnut butcher-block desktop sitting cleanly at Y = 0.908 .. 0.974.
    s.add(
      geometry.custom(
        buildCurvedArcBandGeometry({ ...deskArc, innerR: 1.56, outerR: 2.5, yBot: 0.908, yTop: 0.974, uvScaleU: 2.6 }),
        { name: "broadcast-desk-walnut-top", material: deskWalnutMat }
      )
    );

    const deskTopY = 0.974;

    // Authentic Sculpted Studio Desk Props (all flush on Y = 0.974):
    // A) Articulated black-metal broadcast boom arm + shock-mount + condenser mic with foam windscreen.
    const clampX = 0.98;
    const clampZ = -0.02;
    s.add(primitives.roundedBox({ name: "broadcast-mic-clamp", size: [0.09, 0.055, 0.09], position: [clampX, deskTopY + 0.026, clampZ], params: { radius: 0.08, widthSegments: 2 }, material: darkAnodizedMat }));
    s.add(primitives.cylinder({ name: "broadcast-mic-post", size: [0.026, 0.11, 0.026], position: [clampX, deskTopY + 0.09, clampZ], material: darkAnodizedMat }));
    // Lower boom arm strut angling up-left to elbow joint
    s.add(
      primitives.tube({
        name: "broadcast-boom-lower",
        params: {
          path: [
            [clampX, deskTopY + 0.13, clampZ],
            [clampX - 0.12, deskTopY + 0.34, clampZ - 0.03],
            [clampX - 0.2, deskTopY + 0.46, clampZ - 0.04]
          ],
          radius: 0.014,
          tubularSegments: 16,
          radialSegments: 10
        },
        material: darkAnodizedMat
      })
    );
    s.add(primitives.cylinder({ name: "broadcast-boom-elbow", size: [0.044, 0.036, 0.044], position: [clampX - 0.2, deskTopY + 0.46, clampZ - 0.04], rotation: [Math.PI / 2, 0, 0], material: satinBrassMat }));
    // Upper articulated boom arm reaching smoothly to mic shock mount
    const micX = 0.48;
    const micY = deskTopY + 0.34;
    const micZ = 0.16;
    s.add(
      primitives.tube({
        name: "broadcast-boom-upper",
        params: {
          path: [
            [clampX - 0.2, deskTopY + 0.46, clampZ - 0.04],
            [0.64, deskTopY + 0.44, 0.06],
            [micX + 0.05, micY + 0.04, micZ - 0.03]
          ],
          radius: 0.012,
          tubularSegments: 16,
          radialSegments: 10
        },
        material: darkAnodizedMat
      })
    );
    // Circular metallic shock-mount ring + broadcast condenser mic body + brass ring + matte charcoal foam windscreen.
    s.add(primitives.torus({ name: "broadcast-mic-shockmount", size: 0.105, position: [micX + 0.02, micY, micZ], rotation: [0.22, 0.65, 0.32], params: { tube: 0.065, radialSegments: 24, tubularSegments: 10 }, material: darkAnodizedMat }));
    s.add(primitives.cylinder({ name: "broadcast-mic-body", size: [0.052, 0.16, 0.052], position: [micX, micY, micZ], rotation: [0.25, 0.2, 1.05], material: brushedAluminumMat }));
    s.add(primitives.cylinder({ name: "broadcast-mic-brass-ring", size: [0.056, 0.014, 0.056], position: [micX - 0.028, micY - 0.016, micZ + 0.008], rotation: [0.25, 0.2, 1.05], material: satinBrassMat }));
    s.add(primitives.capsule({ name: "broadcast-mic-windscreen", size: [0.068, 0.12, 0.068], position: [micX - 0.068, micY - 0.038, micZ + 0.018], rotation: [0.25, 0.2, 1.05], material: foamMat }));

    // B) Sleek thin beveled aluminum laptop with subtly glowing telemetry screen.
    const lapX = -0.34;
    const lapZ = 0.17;
    s.add(
      primitives.roundedBox({
        name: "broadcast-laptop-base",
        size: [0.42, 0.014, 0.28],
        position: [lapX, deskTopY + 0.008, lapZ],
        rotation: [0, 0.18, 0],
        params: { radius: 0.12, widthSegments: 2 },
        material: brushedAluminumMat
      })
    );
    s.add(
      primitives.box({
        name: "broadcast-laptop-keys",
        size: [0.35, 0.004, 0.14],
        position: [lapX - 0.006, deskTopY + 0.016, lapZ - 0.02],
        rotation: [0, 0.18, 0],
        material: darkAnodizedMat
      })
    );
    // Hinged open brushed-aluminum display lid + telemetry screen facing anchor/camera-angled slightly.
    s.add(
      primitives.roundedBox({
        name: "broadcast-laptop-lid",
        size: [0.42, 0.265, 0.01],
        position: [lapX - 0.034, deskTopY + 0.135, lapZ - 0.175],
        rotation: [-0.32, 0.18, 0],
        params: { radius: 0.1, widthSegments: 2 },
        material: brushedAluminumMat
      })
    );
    s.add(
      primitives.box({
        name: "broadcast-laptop-screen",
        size: [0.39, 0.238, 0.004],
        position: [lapX - 0.032, deskTopY + 0.135, lapZ - 0.168],
        rotation: [-0.32, 0.18, 0],
        material: laptopScreenMat,
        castShadow: false
      })
    );

    // C) Artisan glazed ceramic studio mug + handle.
    const mugX = -0.84;
    const mugZ = 0.22;
    s.add(
      primitives.lathe({
        name: "broadcast-ceramic-mug",
        position: [mugX, deskTopY, mugZ],
        params: {
          points: [
            [0.044, 0.0],
            [0.048, 0.012],
            [0.049, 0.095],
            [0.046, 0.106],
            [0.041, 0.106],
            [0.04, 0.015]
          ],
          radialSegments: 24
        },
        material: ceramicMat
      })
    );
    s.add(primitives.cylinder({ name: "broadcast-mug-coffee", size: [0.08, 0.006, 0.08], position: [mugX, deskTopY + 0.086, mugZ], material: leatherMat }));
    s.add(primitives.torus({ name: "broadcast-mug-handle", size: 0.068, position: [mugX - 0.048, deskTopY + 0.056, mugZ], rotation: [0, 0.25, 0], params: { tube: 0.12, radialSegments: 18, tubularSegments: 10 }, material: ceramicMat }));

    // D) Low-profile architectural brass desk accent lamp casting warm tabletop glow.
    const lampX = 1.24;
    const lampZ = -0.14;
    s.add(primitives.cylinder({ name: "broadcast-lamp-base", size: [0.16, 0.022, 0.16], position: [lampX, deskTopY + 0.011, lampZ], material: darkAnodizedMat }));
    s.add(
      primitives.tube({
        name: "broadcast-lamp-neck",
        params: {
          path: [
            [lampX, deskTopY + 0.02, lampZ],
            [lampX + 0.03, deskTopY + 0.18, lampZ - 0.02],
            [lampX - 0.04, deskTopY + 0.31, lampZ + 0.02],
            [lampX - 0.1, deskTopY + 0.3, lampZ + 0.05]
          ],
          radius: 0.01,
          tubularSegments: 18,
          radialSegments: 10
        },
        material: satinBrassMat
      })
    );
    s.add(
      primitives.lathe({
        name: "broadcast-lamp-shade",
        position: [lampX - 0.11, deskTopY + 0.21, lampZ + 0.06],
        rotation: [0.12, 0, -0.22],
        params: {
          points: [
            [0.105, 0.0],
            [0.098, 0.035],
            [0.072, 0.082],
            [0.032, 0.106],
            [0.012, 0.112]
          ],
          radialSegments: 24
        },
        material: satinBrassMat
      })
    );
    s.add(primitives.sphere({ name: "broadcast-lamp-bulb", size: 0.055, position: [lampX - 0.11, deskTopY + 0.24, lampZ + 0.06], material: amberCoveMat, castShadow: false }));

    // E) Espresso-leather anchor desk blotter pad + script cue cards + satin-brass pen.
    s.add(primitives.roundedBox({ name: "broadcast-desk-pad", size: [0.54, 0.008, 0.32], position: [0.18, deskTopY + 0.004, 0.22], rotation: [0, -0.06, 0], params: { radius: 0.12, widthSegments: 2 }, material: leatherMat }));
    s.add(primitives.box({ name: "broadcast-script-card", size: [0.22, 0.005, 0.16], position: [0.16, deskTopY + 0.011, 0.22], rotation: [0, -0.12, 0], material: ceramicMat }));
    s.add(primitives.cylinder({ name: "broadcast-desk-pen", size: [0.009, 0.15, 0.009], position: [0.32, deskTopY + 0.013, 0.24], rotation: [Math.PI / 2, 0, 0.28], material: satinBrassMat }));

    // Ultra-thin mitered brushed-titanium bezel 16:9 studio monitor frame + deep-navy dark glass reflection gradient.
    const scrW = 3.68;
    const scrH = 2.07;
    const scrY = 2.12;
    const scrZ = -3.48;
    const bezelT = 0.028;
    const bezelD = 0.065;
    s.add(primitives.box({ name: "broadcast-screen-backplate", size: [scrW + bezelT * 1.4, scrH + bezelT * 1.4, 0.05], position: [0, scrY, scrZ - 0.032], material: darkAnodizedMat }));
    s.add(primitives.box({ name: "broadcast-bezel-top", size: [scrW + bezelT * 2, bezelT, bezelD], position: [0, scrY + scrH * 0.5 + bezelT * 0.5, scrZ], material: monitorBezelMat }));
    s.add(primitives.box({ name: "broadcast-bezel-bot", size: [scrW + bezelT * 2, bezelT, bezelD], position: [0, scrY - scrH * 0.5 - bezelT * 0.5, scrZ], material: monitorBezelMat }));
    s.add(primitives.box({ name: "broadcast-bezel-l", size: [bezelT, scrH, bezelD], position: [-scrW * 0.5 - bezelT * 0.5, scrY, scrZ], material: monitorBezelMat }));
    s.add(primitives.box({ name: "broadcast-bezel-r", size: [bezelT, scrH, bezelD], position: [scrW * 0.5 + bezelT * 0.5, scrY, scrZ], material: monitorBezelMat }));
    s.add(primitives.box({ name: "broadcast-screen-plate", size: [scrW, scrH, 0.02], position: [0, scrY, scrZ - 0.008], material: screenGlassMat, castShadow: false }));

    // Sculptural 3-point + smooth linear architectural cove studio lighting rig (ZERO circular wall hotspots!).
    s.add(
      lights.area({
        name: "broadcast-key-softbox",
        shape: "rect",
        position: [-2.4 * spreadX, 3.6, 2.7],
        direction: [0.46, -0.62, -0.63],
        size: [2.4, 1.4],
        color: "#ffdfb8",
        intensity: 3.1
      })
    );
    s.add(
      lights.area({
        name: "broadcast-fill-softbox",
        shape: "rect",
        position: [2.8 * spreadX, 3.1, 2.5],
        direction: [-0.52, -0.5, -0.69],
        size: [2.2, 1.2],
        color: "#b4d2ff",
        intensity: 1.45
      })
    );
    s.add(
      lights.area({
        name: "broadcast-rim-tube",
        shape: "tube",
        position: [0, 3.5, -2.35],
        direction: [0, -0.38, 0.92],
        size: [4.6, 0.14],
        color: "#98d4ff",
        intensity: 2.35
      })
    );
    s.add(
      lights.key({
        name: "broadcast-shadow-key",
        position: [-2.5, 4.6, 3.2],
        target: [0, 0.92, -0.3],
        color: "#ffe3be",
        intensity: 1.85,
        shadow: enh?.vsmShadows !== false
      })
    );
    // Linear architectural warm cove wash grazing the oak slat bays & wing walls smoothly (no round point blobs).
    s.add(
      lights.area({
        name: "broadcast-cove-wash-l",
        shape: "rect",
        position: [-3.9 * spreadX, 2.5, -2.3],
        direction: [0.05, -0.15, -0.98],
        size: [2.4, 2.8],
        color: "#ffb45c",
        intensity: 1.65
      })
    );
    s.add(
      lights.area({
        name: "broadcast-cove-wash-r",
        shape: "rect",
        position: [3.9 * spreadX, 2.5, -2.3],
        direction: [-0.05, -0.15, -0.98],
        size: [2.4, 2.8],
        color: "#ffb45c",
        intensity: 1.65
      })
    );
    s.add(lights.point({ name: "broadcast-lamp-pool", position: [lampX - 0.12, deskTopY + 0.18, lampZ + 0.08], color: "#ffc978", intensity: 1.4, distance: 2.2 }));
    s.add(lights.point({ name: "broadcast-floor-cyan-bounce", position: [0, 0.22, 1.85], color: "#38bdf8", intensity: 0.75, distance: 4.5 }));
    s.add(lights.hemisphere({ skyColor: "#98b4dc", groundColor: "#111520", intensity: 0.36 }));
  } else {
    // Classic template explicitly routed to `renderHost: "aura-app"` (e.g., 0-character set with 6.4.1 post-pass).
    if (enh?.auroraNightSky && alphaMode !== "premultiplied") {
      s.add(sky.nebula({ name: "stage-nebula", palette: "deep-violet", seed, milkyWay: 0.65, starDensity: 1.4 }));
      s.add(sky.aurora({ name: "stage-aurora", intensity: 1.1, mode: "raymarched" }));
    } else if (templateId === "meadow" && alphaMode !== "premultiplied") {
      s.add(sky.stylised({ weather: "fair" }));
    }
    for (const piece of doc.set.pieces) {
      if (enh && piece.replacedBy641) continue;
      const mat = material.pbr({
        color: rgbaToHex(piece.baseColor),
        ...pieceSurface(piece.materialFamily, { roughness: piece.roughness ?? 0.75, metallic: piece.metallic ?? 0.04 }, enh?.materialFamilyRemap),
        ...(piece.emissiveColor && (piece.emissiveStrength ?? 0) > 0
          ? { emissive: rgbaToHex(piece.emissiveColor), emissiveIntensity: piece.emissiveStrength }
          : {})
      });
      const node =
        piece.geometry === "sphere"
          ? primitives.sphere({ name: piece.id, position: [...piece.position], size: [...piece.scale], material: mat })
          : piece.geometry === "cylinder"
            ? primitives.cylinder({ name: piece.id, position: [...piece.position], size: [...piece.scale], material: mat })
            : primitives.box({ name: piece.id, position: [...piece.position], size: [...piece.scale], material: mat });
      if (piece.roll) node.rotate(0, 0, piece.roll);
      s.add(node);
    }
    if (enh?.botanicalFoliage) {
      const tree = world.tree({ species: "oak", season: "summer", seed, age: 1.0 });
      const trunkGeo = geometry.define({
        positions: tree.geometry.trunk.positions,
        normals: tree.geometry.trunk.normals,
        uvs: tree.geometry.trunk.uvs,
        indices: tree.geometry.trunk.indices
      });
      const leafGeo = geometry.define({
        positions: tree.geometry.leaves.positions,
        normals: tree.geometry.leaves.normals,
        uvs: tree.geometry.leaves.uvs,
        indices: tree.geometry.leaves.indices
      });
      s.add(geometry.custom(trunkGeo, { name: "stage-tree-trunk", position: [-4.5, 0, -5.5], material: tree.materials.bark }));
      s.add(geometry.custom(leafGeo, { name: "stage-tree-leaves", position: [-4.5, 0, -5.5], material: tree.materials.leaves }));
    }
    if (enh?.crystalWater) {
      s.add(
        world.water({
          id: "stage-water",
          kind: "lake",
          shape: { kind: "circle", center: [0, -1.6], radius: 2.2 },
          height: 0.03,
          optics: "sierra",
          waves: "calm",
          wake: false
        })
      );
    }
    s.add(lights.key({ position: [3.5, 5.5, 4.0], target: [0, 0.8, 0], intensity: 2.6, shadow: true }));
    s.add(lights.hemisphere({ skyColor: rgbaToHex(doc.set.environment.proceduralMap.skyColor), groundColor: rgbaToHex(doc.set.environment.proceduralMap.groundColor), intensity: 0.6 }));
    for (const l of doc.set.lights) {
      s.add(lights.point({ name: l.id, position: [...l.position], color: rgbaToHex(l.color), intensity: l.intensity * 4, distance: l.range }));
    }
  }

  // Mount any dynamic per-episode hero GLB models (`dynamicInputs.heroAssets`).
  if (dyn?.heroAssets && dyn.heroAssets.length > 0) {
    for (const asset of dyn.heroAssets) {
      if (!asset.url) continue;
      const ref = model.unverifiedUrl(asset.url, { id: asset.id });
      s.add(
        model(ref, {
          name: asset.id,
          position: asset.position ? [...asset.position] : [0, 1.0, -0.6],
          scale: asset.scale ?? 1
        })
      );
    }
  }

  return {
    builder: s,
    hooks: {
      updateAtTime(app, time) {
        for (const fn of updaters) fn(app, time);
      }
    }
  };
}

function collectEngineWarnings(app: AuraApp): string[] {
  const diag = app.diagnostics();
  const out: string[] = [];
  for (const w of diag.warnings ?? []) {
    if (BANNED_WARNING_RE.test(w)) out.push(w);
  }
  for (const e of diag.errors ?? []) {
    out.push(e);
  }
  for (const sf of diag.shaderFailures ?? []) {
    out.push(`${sf.code}:${sf.material}:${sf.stage}:${sf.message}`);
  }
  const postDiag = (diag as { readonly post?: { readonly skipped?: readonly string[]; readonly warnings?: readonly string[] } }).post;
  for (const sk of postDiag?.skipped ?? []) {
    if (BANNED_WARNING_RE.test(sk)) out.push(sk);
  }
  for (const pw of postDiag?.warnings ?? []) {
    if (BANNED_WARNING_RE.test(pw)) out.push(pw);
  }
  return [...new Set(out)];
}

/**
 * Mount the genuine Aura3D 6.4.1 `createAuraApp` Broadcast Stage Host for `doc`.
 */
export async function mountBroadcastStageHost(
  doc: EpisodeDocument,
  opts: BroadcastStageHostOptions = {}
): Promise<void> {
  const root = document.querySelector<HTMLDivElement>("#app");
  if (!root) throw new Error("broadcast-stage-host: missing #app root element.");

  const aspect: AspectRatioId = opts.aspect ?? "16:9";
  const alphaMode: "opaque" | "premultiplied" = opts.alphaMode ?? "opaque";
  const resolvedBackend: "auto" | "webgpu" | "webgl2" = opts.backend ?? "auto";
  const defaultW = aspect === "9:16" ? 540 : 960;
  const defaultH = aspect === "9:16" ? 960 : 540;
  const width = Math.max(64, Math.floor(opts.width ?? defaultW));
  const height = Math.max(64, Math.floor(opts.height ?? defaultH));

  const bgCss = alphaMode === "premultiplied" ? "transparent" : "#03050c";
  root.innerHTML = `
    <main style="margin:0;background:${bgCss};min-height:100vh;display:grid;place-items:center;position:relative;">
      <canvas id="live-canvas" width="${width}" height="${height}"
        style="width:${width}px;height:${height}px;display:block;background:${bgCss};"></canvas>
      <pre id="aura-debug-overlay" aria-hidden="true" style="
        position:absolute;left:8px;top:8px;margin:0;padding:6px 8px;max-width:${width - 16}px;
        font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#9effa2;
        background:rgba(8,12,22,0.72);border:1px solid rgba(158,255,162,0.35);border-radius:6px;
        white-space:pre-wrap;pointer-events:none;display:none;"></pre>
    </main>
  `;
  const canvas = root.querySelector<HTMLCanvasElement>("#live-canvas");
  if (!canvas) throw new Error("broadcast-stage-host: missing #live-canvas.");

  const liveWindow = window as BroadcastStageWindow;
  const director = createSceneDirectorRuntime(doc, { aspect, near: 0.1, far: 1200 });
  const initialState = director.evaluateFrame(0, aspect);
  director.reset();

  const { builder: stageScene, hooks } = await buildBroadcastScene(doc, aspect, alphaMode, initialState.camera);

  // ExplainerMotion WP-6: explainer3d rig nodes join the mount scene (labels must exist at mount
  // for the engine world-label layer to project them); rigs bind after `app.ready()`.
  const explainerPlans = await planExplainer3DBeats(doc);
  for (const plan of explainerPlans) {
    for (const node of plan.nodes) stageScene.add(node as AuraSceneNode);
  }

  // Mount TRUE `createAuraApp` with deterministic offline-capture settings:
  // - `autoStart: false` (manual deterministic stepping only)
  // - `preserveDrawingBuffer: true` (canvas readback stays intact)
  // - `pixelRatio: 1` (DPR 1 keeps 1920x1080 & 1080x1920 strictly under 2.4M px MSAA_PIXEL_GUARD)
  // - `quality: "production"` + `effects: false` (HDR v2 post target guaranteed for `app.post.addPostPass` with zero DOF conflicts)
  // - `renderer.resolution: { dynamic: false }` + `runtimeQualityPolicy: "off"` (zero mid-take resolution drops)
  const app = createAuraApp(canvas, {
    scene: stageScene,
    autoStart: false,
    resize: false,
    preserveDrawingBuffer: true,
    pixelRatio: 1,
    quality: "production",
    effects: false,
    renderer: {
      backend: resolvedBackend,
      allowFallback: resolvedBackend === "auto",
      resolution: director.getLockedResolutionConfig(),
      runtimeQualityPolicy: "off"
    },
    ...(alphaMode === "premultiplied"
      ? { output: { alphaMode: "premultiplied" as const, inputAlphaMode: "premultiplied" as const } }
      : {})
  });

  // Track any shader failures emitted during mount or warmup.
  const runtimeShaderErrors: string[] = [];
  app.onShaderError?.((failure) => {
    runtimeShaderErrors.push(`${failure.code}:${failure.material}:${failure.stage}:${failure.message}`);
  });

  // 1. Await renderer mount.
  await app.ready();

  // 2. Mount real 6.4.1 post-pass (`effects.filmStock`, `looks.npr`, `looks.stylized`) via `app.post.addPostPass`.
  const mountedPost = director.mountLookPostPass(app);

  // 3. CRITICAL FRAME-0 POST-PASS BARRIER: await `app.post?.whenReady?.()` so WebGPU WGSL
  //    translation & post-v2 modules settle completely before any frame is captured.
  const postWithWhenReady = app.post as { whenReady?: () => Promise<void> } | undefined;
  if (typeof postWithWhenReady?.whenReady === "function") {
    await postWithWhenReady.whenReady();
  }

  // 3b. Bind explainer3d rigs (chain-reaction bakes its fixed-step physics here, once).
  const explainerRigs: Explainer3DRig[] = [];
  for (const plan of explainerPlans) explainerRigs.push(await bindExplainer3DPlan(app, plan));
  const explainerAspect = width / height;
  const updateExplainers = (time: number, cam: { readonly position: Vec3; readonly target: Vec3; readonly fov: number }): void => {
    for (const rig of explainerRigs) rig.update(time, { camera: cam, aspect: explainerAspect });
  };

  // 4. Apply frame-0 pose and run 2 deterministic warm-up `app.stepAsync(0)` frames before readiness!
  director.applyToAuraApp(app, 0, aspect);
  hooks.updateAtTime(app, 0);
  updateExplainers(0, initialState.camera);
  const stepDeterministic = async (dt: number): Promise<void> => {
    if (typeof app.stepAsync === "function") {
      await app.stepAsync(dt);
    } else {
      app.step(dt);
    }
  };
  await stepDeterministic(0);
  await stepDeterministic(0);

  // Re-await `post.whenReady` after warm-up in case first draw triggered lazy WebGPU program checks.
  if (typeof postWithWhenReady?.whenReady === "function") {
    await postWithWhenReady.whenReady();
  }

  const activeDiag = app.diagnostics();
  const activeBackend = activeDiag.backendSelection?.active ?? activeDiag.backend ?? "webgl2";
  const glRenderer = await detectGpuRendererLabel(canvas, String(activeBackend));
  const engineWarnings = [...new Set([...collectEngineWarnings(app), ...runtimeShaderErrors])];
  for (const rig of explainerRigs) {
    for (const warning of rig.warnings) console.warn(`[explainer3d] ${warning}`);
  }

  let lastRenderedTime = 0;

  const seekAt = async (time: number): Promise<BroadcastStageSeekProof> => {
    const safeTime = Number.isFinite(time) && time >= 0 ? time : 0;
    liveWindow.__auraVirtualClock__?.set(safeTime);
    const frameState = director.applyToAuraApp(app, safeTime, aspect);
    hooks.updateAtTime(app, safeTime);
    updateExplainers(safeTime, frameState.camera);

    // Deterministic simulated-time step (zero wall-clock drift; handles forward & rewind seeks).
    if (safeTime < lastRenderedTime - 1e-6) {
      const clockApp = app as AuraApp & { resetRuntimeClock?: () => void };
      if (typeof clockApp.resetRuntimeClock === "function") {
        clockApp.resetRuntimeClock();
        lastRenderedTime = 0;
      } else {
        lastRenderedTime = safeTime;
      }
    }
    const dt = Math.max(0, safeTime - lastRenderedTime);
    await stepDeterministic(dt);
    lastRenderedTime = safeTime;

    const diagNow = app.diagnostics();
    const captionCue = sampleCaption(doc, safeTime);
    const gardenGlow = sampleWorldStateGlow(doc, safeTime);

    return {
      time: safeTime,
      drawCalls: diagNow.drawCalls ?? 1,
      skinnedRenderItems: 0,
      gardenGlow,
      shot: {
        shotId: frameState.shot.shotId,
        presetId: String(frameState.shot.presetId),
        episodeTime: (frameState.shot.startTime + frameState.shot.endTime) / 2,
        cameraPosition: frameState.camera.position,
        fov: frameState.camera.fov,
        isHardCut: frameState.isHardCut,
        cameraSource: frameState.camera.source
      },
      caption: {
        text: captionCue.text,
        speakerId: captionCue.speakerId,
        captionId: captionCue.lineId
      },
      debugOverlay: [
        `host=aura-app backend=${activeBackend} post=${mountedPost.spec.id} shot=${frameState.shot.shotId} (${frameState.camera.source})`
      ],
      characters: []
    };
  };

  liveWindow.__auraSeek__ = seekAt;
  activeLabelStage = { app, canvas, lastRenderedTime: () => lastRenderedTime, seek: seekAt };
  liveWindow.__auraCollectLabelBoxes__ = collectProjectedLabelBoxes;
  let stageDisposed = false;
  const disposeStage = (): void => {
    if (stageDisposed) return;
    stageDisposed = true;
    for (const rig of explainerRigs) rig.dispose();
    if (activeLabelStage?.app === app) activeLabelStage = undefined;
  };
  liveWindow.__auraDisposeStage__ = disposeStage;
  window.addEventListener("pagehide", disposeStage, { once: true });
  const captureUnlabeledPng = async (): Promise<string> => {
    let dataUrl: string | undefined;
    if (typeof app.screenshotAsync === "function") {
      const shot = await app.screenshotAsync();
      if (shot?.dataUrl) dataUrl = shot.dataUrl;
    }
    return dataUrl ?? canvas.toDataURL("image/png");
  };
  liveWindow.__auraCapturePng__ = async (): Promise<string> => burnWorldLabels(app, canvas, await captureUnlabeledPng());
  liveWindow.__auraSeekAccumulate__ = createSeekAccumulate<BroadcastStageSeekProof>({
    seek: seekAt,
    statefulSeek: true,
    captureDisplay: async () => decodeDataUrlRgba(await captureUnlabeledPng()),
    // AuraApp.getFrameCapture reads linear HDR only when every draw item carries a runtime id; the
    // broadcast stage's set pieces do not, so this host accumulates the display-referred frames.
    linearUnavailableReason: "broadcast stage host has no linear HDR readback (AuraApp.getFrameCapture needs a runtime id on every draw item)",
    burnLabels: (dataUrl) => burnWorldLabels(app, canvas, dataUrl)
  });
  liveWindow.__AURA_LIVE_ROUTE_READY__ = {
    ready: true,
    backend: String(activeBackend),
    glRenderer,
    aspect,
    alphaMode,
    renderHost: "aura-app",
    lookPostPass: mountedPost.spec.id,
    engineWarnings,
    characters: []
  };

  // Interactive browser playback loop (skipped during headless seek capture).
  if (!liveWindow.__AURA_LIVE_ROUTE_HEADLESS__) {
    const startMs = performance.now();
    let busy = false;
    const loop = (): void => {
      if (!liveWindow.__AURA_LIVE_ROUTE_HEADLESS__ && !busy) {
        busy = true;
        const t = ((performance.now() - startMs) / 1000) % Math.max(0.1, doc.duration);
        void seekAt(t).finally(() => {
          busy = false;
        });
      }
      window.requestAnimationFrame(loop);
    };
    window.requestAnimationFrame(loop);
  }
}
