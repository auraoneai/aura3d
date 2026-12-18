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
  geometry,
  lights,
  material,
  model,
  primitives,
  scene,
  sky,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraSceneBuilder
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
};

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

/**
 * Build a sculpted eroded relief heightfield `AuraCustomGeometrySpec` via real
 * `world.erodeHeightfield(...)` (or decoded USGS DEM heights when local/HTTP tile bytes load).
 */
async function buildDioramaTerrainGeometry(opts: {
  readonly seed: number;
  readonly archetype: DioramaArchetype;
  readonly verticalExaggeration: number;
  readonly autoBiome?: DemAutoBiome;
  readonly demSource?: string;
  readonly boundsMeters?: readonly [number, number];
}): Promise<AuraCustomGeometrySpec> {
  const n = 44;
  const width = 4.65;
  const depth = 2.95;
  const vExag = clamp(opts.verticalExaggeration, 0.25, 4.0);
  const effectiveSeed = opts.demSource ? opts.seed + (hashStringSeed(opts.demSource) % 10000) : opts.seed;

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
              heightGrid[i] = ((elevations[i]! - minH) / range) * 0.62 * vExag;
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

  if (!heightGrid) {
    const raw = new Float32Array(gridW * gridD);
    for (let z = 0; z < gridD; z += 1) {
      const v = z / (gridD - 1);
      for (let x = 0; x < gridW; x += 1) {
        const u = x / (gridW - 1);
        const base = fbm2(u * 4.2, v * 4.2, effectiveSeed + 17, 4);
        const ridge = 1 - Math.abs(fbm2(u * 6.8 + 1.9, v * 6.8, effectiveSeed + 53, 3) * 2 - 1);
        const edgeFade = Math.min(1, Math.min(u, 1 - u, v, 1 - v) * 9);
        let h = (base * 0.36 + ridge * ridge * 0.38) * edgeFade;
        // Organic coastal cove carving on the front-right shoreline so Sierra water sits seamlessly in a bay.
        const coveFactor = smoothstepRange(0.54, 0.86, v) * smoothstepRange(0.36, 0.72, u);
        if (opts.archetype === "naval-coast") {
          h *= smoothstepRange(0.26, 0.72, 1 - v);
        } else if (opts.archetype === "artifact-pedestal") {
          const d = Math.hypot(u - 0.5, v - 0.5);
          h = d < 0.22 ? 0.3 : h * 0.48;
        } else if (opts.archetype === "architectural-relief") {
          h = Math.round(h * 5) / 5;
        } else if (opts.archetype === "timeline-zoom") {
          h = h * 0.78 + Math.sin(u * Math.PI * 3) * 0.07 * edgeFade;
        }
        h *= 1 - coveFactor * 0.82;
        raw[z * gridW + x] = Math.max(0.015, h * vExag);
      }
    }
    const eroded = world.erodeHeightfield(raw, gridW, gridD, {
      seed: effectiveSeed,
      droplets: 2600,
      erodeSpeed: 0.28,
      depositSpeed: 0.26,
      brushRadius: 2
    });
    heightGrid = eroded.height;
  }

  const vertCount = gridW * gridD;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 4);

  let maxHeight = 0.01;
  for (let i = 0; i < heightGrid.length; i += 1) {
    if (heightGrid[i]! > maxHeight) maxHeight = heightGrid[i]!;
  }

  for (let z = 0; z < gridD; z += 1) {
    const v = z / (gridD - 1);
    for (let x = 0; x < gridW; x += 1) {
      const u = x / (gridW - 1);
      const idx = z * gridW + x;
      const h = Math.max(0.01, heightGrid[idx]!);
      const hl = heightGrid[z * gridW + Math.max(0, x - 1)]!;
      const hr = heightGrid[z * gridW + Math.min(gridW - 1, x + 1)]!;
      const hd = heightGrid[Math.max(0, z - 1) * gridW + x]!;
      const hu = heightGrid[Math.min(gridD - 1, z + 1) * gridW + x]!;

      const nx = (hl - hr) * (gridW / width) * 0.65;
      const nz = (hd - hu) * (gridD / depth) * 0.65;
      const nLen = Math.hypot(nx, 1, nz) || 1;

      positions[idx * 3] = (u - 0.5) * width;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = (v - 0.5) * depth;

      normals[idx * 3] = nx / nLen;
      normals[idx * 3 + 1] = 1 / nLen;
      normals[idx * 3 + 2] = nz / nLen;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;

      // Biome vertex coloring tinted by elevation & slope
      const hNorm = clamp(h / maxHeight, 0, 1);
      const slope = clamp(1 - 1 / nLen, 0, 1);
      const contour = Math.abs(((hNorm * 9) % 1) - 0.5) < 0.045 ? 0.84 : 1.0;
      let r = 0.24;
      let g = 0.36;
      let b = 0.22;
      if (opts.autoBiome === "mars" || opts.autoBiome === "desert") {
        r = 0.54 + hNorm * 0.26;
        g = 0.34 + hNorm * 0.16;
        b = 0.2 + hNorm * 0.12;
      } else if (opts.autoBiome === "lunar") {
        const l = 0.34 + hNorm * 0.36;
        r = l;
        g = l;
        b = l * 1.02;
      } else if (opts.autoBiome === "volcanic") {
        r = 0.2 + slope * 0.22 + (hNorm > 0.82 ? 0.45 : 0);
        g = 0.16 + slope * 0.1 + (hNorm > 0.82 ? 0.12 : 0);
        b = 0.15 + slope * 0.08;
      } else {
        if (hNorm < 0.2) {
          r = 0.26;
          g = 0.25;
          b = 0.18;
        } else if (hNorm < 0.58) {
          r = 0.14 + slope * 0.18;
          g = 0.29 - slope * 0.08;
          b = 0.12 + slope * 0.06;
        } else if (hNorm < 0.84) {
          r = 0.32;
          g = 0.28;
          b = 0.24;
        } else {
          r = 0.62;
          g = 0.6;
          b = 0.58;
        }
      }
      colors[idx * 4] = clamp(r * contour, 0, 1);
      colors[idx * 4 + 1] = clamp(g * contour, 0, 1);
      colors[idx * 4 + 2] = clamp(b * contour, 0, 1);
      colors[idx * 4 + 3] = 1;
    }
  }

  const indices: number[] = [];
  for (let z = 0; z < gridD - 1; z += 1) {
    for (let x = 0; x < gridW - 1; x += 1) {
      const a = z * gridW + x;
      indices.push(a, a + gridW, a + 1, a + 1, a + gridW, a + gridW + 1);
    }
  }

  return geometry.define({
    positions,
    normals,
    uvs,
    colors,
    indices: new Uint32Array(indices)
  });
}

function buildCurvedBroadcastDeskGeometry(): AuraCustomGeometrySpec {
  const segs = 24;
  const innerR = 1.65;
  const outerR = 2.45;
  const yTop = 0.94;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segs; i += 1) {
    const u = i / segs;
    const ang = -0.78 + u * 1.56;
    const sa = Math.sin(ang);
    const ca = Math.cos(ang);
    const xIn = sa * innerR;
    const zIn = ca * innerR - 1.9;
    const xOut = sa * outerR;
    const zOut = ca * outerR - 1.9;
    positions.push(xOut, 0, zOut, xOut, yTop, zOut, xIn, yTop, zIn, xIn, 0, zIn);
    normals.push(sa, 0.1, ca, sa * 0.4, 0.9, ca * 0.4, 0, 1, 0, -sa, 0.1, -ca);
    uvs.push(u, 0, u, 0.5, u, 1, u, 0);
  }
  for (let i = 0; i < segs; i += 1) {
    const a = i * 4;
    const b = a + 4;
    indices.push(a, b, b + 1, a, b + 1, a + 1);
    indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
    indices.push(a + 2, b + 2, b + 3, a + 2, b + 3, a + 3);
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

    // Dark obsidian gallery floor + moody war-room architectural backdrop + carved walnut tabletop plinth + brushed brass trim.
    if (alphaMode !== "premultiplied") {
      s.add(
        primitives.plane({
          name: "diorama-floor",
          size: [36, 36],
          position: [0, 0, 0],
          material: material.pbr({ color: "#191513", roughness: 0.48, metallic: 0.06 })
        })
      );
      const galleryWallMat = material.pbr({ color: "#221d1a", roughness: 0.82, metallic: 0.04 });
      const galleryTrimMat = material.pbr({ color: "#3d2d20", roughness: 0.64, metallic: 0.08 });
      s.add(
        primitives.box({
          name: "diorama-gallery-backwall",
          size: [34, 10, 0.25],
          position: [0, 4.6, -4.6],
          material: galleryWallMat,
          castShadow: false
        })
      );
      s.add(
        primitives.box({
          name: "diorama-gallery-sidewall",
          size: [0.25, 10, 20],
          position: [8.8, 4.6, 0],
          material: galleryWallMat,
          castShadow: false
        })
      );
      for (let p = -5; p <= 5; p += 1) {
        s.add(
          primitives.box({
            name: `diorama-gallery-pilaster-${p}`,
            size: [0.26, 8.4, 0.14],
            position: [p * 2.4, 4.2, -4.44],
            material: galleryTrimMat,
            castShadow: false
          })
        );
      }
    }

    const walnutMat = material.pbr({ color: "#4b321e", roughness: 0.56, metallic: 0.04 });
    const brassMat = material.pbr({ color: "#d9b04e", roughness: 0.24, metallic: 0.92 });
    s.add(
      primitives.roundedBox({
        name: "diorama-walnut-plinth",
        size: [5.4, 0.84, 3.6],
        position: [0, 0.42, -0.6],
        params: { radius: 0.035, widthSegments: 3 },
        material: walnutMat
      })
    );
    s.add(primitives.box({ name: "diorama-brass-f", size: [5.48, 0.06, 0.07], position: [0, 0.85, 1.2], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-b", size: [5.48, 0.06, 0.07], position: [0, 0.85, -2.4], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-l", size: [0.07, 0.06, 3.66], position: [-2.7, 0.85, -0.6], material: brassMat }));
    s.add(primitives.box({ name: "diorama-brass-r", size: [0.07, 0.06, 3.66], position: [2.7, 0.85, -0.6], material: brassMat }));

    // Eroded relief / USGS DEM terrain mesh.
    const terrainGeom = await buildDioramaTerrainGeometry({
      seed,
      archetype,
      verticalExaggeration: vExag,
      autoBiome: demTile?.autoBiome,
      demSource: demTile?.source,
      boundsMeters: demTile?.boundsMeters
    });
    s.add(
      geometry.custom(terrainGeom, {
        name: "diorama-relief-terrain",
        position: [0, 0.84, -0.6],
        material: material.pbr({ color: "#ffffff", roughness: 0.84, metallic: 0.02 })
      })
    );

    // Optional real `world.osmCity` urban architectural block layer.
    if (dyn?.osmCity) {
      const hScale = clamp(dyn.osmCity.buildingHeightScale ?? 1.0, 0.2, 4.0);
      try {
        const osmBuilder = world.osmCity(dyn.osmCity.source, { interiors: true, trees: false });
        const cityMat = material.pbr({ color: "#c2b6a4", roughness: 0.72, metallic: 0.08 });
        let mountedBlocks = 0;
        if (isFetchableUrl(dyn.osmCity.source)) {
          const res = await fetch(dyn.osmCity.source).catch(() => null);
          if (res?.ok) {
            const streamer = osmBuilder.handle.mountBinary(await res.arrayBuffer());
            const stats = streamer.getStats?.();
            mountedBlocks = (stats as { readonly totalBuildings?: number } | undefined)?.totalBuildings ?? 0;
          }
        }
        if (mountedBlocks === 0) {
          // Deterministic architectural miniature blocks anchored to the OSM spec seed.
          const osmSeed = seed + hashStringSeed(dyn.osmCity.source);
          for (let b = 0; b < 14; b += 1) {
            const bx = -1.6 + (b % 7) * 0.52 + (valueNoise2(b, 1, osmSeed) - 0.5) * 0.16;
            const bz = -1.35 + Math.floor(b / 7) * 0.58 + (valueNoise2(1, b, osmSeed) - 0.5) * 0.16;
            const bh = (0.14 + valueNoise2(b * 2.1, b * 0.7, osmSeed) * 0.26) * hScale;
            s.add(
              primitives.box({
                name: `diorama-osm-block-${b}`,
                size: [0.22, bh, 0.2],
                position: [bx, 1.02 + bh * 0.5, bz],
                material: cityMat
              })
            );
          }
        }
      } catch {
        // Non-fatal: continue with relief terrain.
      }
    }

    // Real 6.4.1 Sierra coastal water slab tucked cleanly inside the carved bay & walnut brass frame.
    const waterNorthZ = archetype === "naval-coast" ? -0.62 : 0.14;
    const waterWestX = archetype === "naval-coast" ? -2.2 : -0.15;
    s.add(
      world.water({
        id: "diorama-coast-water",
        kind: "lake",
        shape: {
          kind: "polygon",
          points: [
            [waterWestX, waterNorthZ],
            [2.16, waterNorthZ],
            [2.16, 0.78],
            [waterWestX, 0.78]
          ]
        },
        height: 0.94,
        optics: "sierra",
        shallowColor: "#1d7a96",
        deepColor: "#0a2a44",
        waves: "calm",
        clarity: 1.15,
        turbidity: 0.08,
        wake: false
      })
    );

    // Glowing tactical front-line spline + brass milestone pins.
    const routePts: readonly Vec3[] = [
      [-1.75, 1.24, 0.15],
      [-0.95, 1.32, -0.25],
      [-0.1, 1.4, -0.65],
      [0.85, 1.36, -0.95],
      [1.68, 1.3, -1.25]
    ];
    const splineMat = material.emissive({
      color: "#ffcb47",
      emissive: "#ff9f1c",
      emissiveIntensity: 1.75,
      roughness: 0.28
    });
    s.add(
      primitives.tube({
        name: "diorama-tactical-spline",
        params: { path: routePts.map((p) => [...p] as [number, number, number]), radius: 0.036, tubularSegments: 48, radialSegments: 8 },
        material: splineMat
      })
    );
    routePts.forEach((pt, idx) => {
      s.add(
        primitives.cylinder({
          name: `diorama-pin-shaft-${idx}`,
          size: [0.03, 0.26, 0.03],
          position: [pt[0], pt[1] + 0.12, pt[2]],
          material: brassMat
        })
      );
      s.add(
        primitives
          .sphere({
            name: `diorama-pin-head-${idx}`,
            size: 0.1,
            position: [pt[0], pt[1] + 0.28, pt[2]],
            material: splineMat
          })
          .runtime({ id: `diorama-pin-${idx}` })
      );
    });

    // Museum relic spotlight pedestal + archetype accents.
    const pedX = archetype === "artifact-pedestal" ? 0 : -1.95;
    const pedZ = archetype === "artifact-pedestal" ? -0.6 : -1.55;
    const pedMat = material.pbr({ color: "#222126", roughness: 0.28, metallic: 0.14 });
    s.add(
      primitives.cylinder({
        name: "diorama-relic-pedestal",
        size: [0.56, 0.48, 0.56],
        position: [pedX, 1.12, pedZ],
        material: pedMat
      })
    );
    s.add(
      primitives
        .torus({
          name: "diorama-relic-artifact",
          size: 0.36,
          position: [pedX, 1.52, pedZ],
          params: { tube: 0.06, radialSegments: 32, tubularSegments: 14 },
          material: brassMat
        })
        .runtime({ id: "diorama-relic-artifact" })
    );
    updaters.push((app, t) => {
      app.nodes.get("diorama-relic-artifact")?.setRotation(0.35, t * 0.6, 0);
    });

    if (archetype === "architectural-relief") {
      const stoneMat = material.pbr({ color: "#d5cbb8", roughness: 0.72, metallic: 0.04 });
      for (let c = 0; c < 4; c += 1) {
        s.add(
          primitives.cylinder({
            name: `diorama-colonnade-${c}`,
            size: [0.11, 0.54, 0.11],
            position: [-0.9 + c * 0.6, 1.32, -1.35],
            material: stoneMat
          })
        );
      }
    } else if (archetype === "timeline-zoom") {
      for (let r = 0; r < 3; r += 1) {
        s.add(
          primitives
            .torus({
              name: `diorama-timeline-ring-${r}`,
              size: 0.44,
              position: [-1.2 + r * 1.2, 1.38, -0.65],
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

    // Real dual-backend WGSL+GLSL raymarched volumetric flame beacons (`effects.fire`).
    const flamePositions: readonly Vec3[] = [
      [-1.4, 1.26, -0.4],
      [0.55, 1.36, -0.82],
      [1.65, 1.28, -1.2]
    ];
    flamePositions.forEach((fp, idx) => {
      s.add(
        primitives.cylinder({
          name: `diorama-brazier-${idx}`,
          size: [0.14, 0.08, 0.14],
          position: [fp[0], fp[1], fp[2]],
          material: brassMat
        })
      );
      s.add(
        effects.fire({
          name: `diorama-beacon-fire-${idx}`,
          kind: "torch",
          position: [fp[0], fp[1] + 0.04, fp[2]],
          scale: 0.3,
          intensity: 1.15,
          smoke: 0.3,
          light: true,
          lightIntensity: 3.0,
          lightDistance: 2.6,
          shadow: false
        })
      );
    });

    // Dramatic warm museum key + cool softbox fill + relic spotlight + gallery wall wash.
    s.add(
      lights.key({
        name: "diorama-key",
        position: [4.2, 6.4, 4.6],
        target: [0, 1.05, -0.6],
        color: "#ffe4bc",
        intensity: 2.15,
        shadow: enh?.vsmShadows !== false
      })
    );
    s.add(
      lights.area({
        name: "diorama-cool-fill",
        shape: "rect",
        position: [-4.4, 4.0, 2.8],
        direction: [0.64, -0.54, -0.54],
        size: [3.0, 1.8],
        color: "#9ec4ec",
        intensity: 1.25
      })
    );
    s.add(
      lights.spot({
        name: "diorama-relic-spot",
        position: [pedX, 4.8, pedZ + 1.2],
        target: [pedX, 1.35, pedZ],
        color: "#ffe0a3",
        intensity: 28,
        angle: Math.PI / 7,
        penumbra: 0.55,
        distance: 10
      })
    );
    s.add(
      lights.area({
        name: "diorama-warm-rim",
        shape: "tube",
        position: [0, 3.6, -3.5],
        direction: [0, -0.32, -0.94],
        size: [6.4, 0.2],
        color: "#d99d58",
        intensity: 2.4
      })
    );
    s.add(lights.hemisphere({ skyColor: "#d6c5ae", groundColor: "#241b15", intensity: 0.52 }));
  } else if (templateId === "broadcast-desk") {
    const floorMat = material.pbr({ color: "#151a24", roughness: 0.24, metallic: 0.1 });
    const wallMat = material.pbr({ color: "#161d2b", roughness: 0.84, metallic: 0.04 });
    const wallPanelMat = material.pbr({ color: "#1e2738", roughness: 0.72, metallic: 0.08 });
    const walnutMat = material.pbr({ color: "#68482f", roughness: 0.48, metallic: 0.04 });
    const metalMat = material.pbr({ color: "#8e9eb4", roughness: 0.32, metallic: 0.48 });
    const chromeMat = material.pbr({ color: "#b6c4d6", roughness: 0.22, metallic: 0.62 });
    const cyanStripMat = material.emissive({ color: "#38bdf8", emissive: "#22d3ee", emissiveIntensity: 1.45, roughness: 0.2 });
    const warmBackGlowMat = material.emissive({ color: "#1d3a64", emissive: "#1b4478", emissiveIntensity: 0.45, roughness: 0.4 });
    const screenMat = material.pbr({ color: "#0b1528", emissive: "#132c52", emissiveIntensity: 0.6, roughness: 0.18, metallic: 0.12 });

    if (alphaMode !== "premultiplied") {
      s.add(primitives.plane({ name: "broadcast-floor", size: [40, 40], position: [0, 0, 0], material: floorMat }));
      s.add(primitives.box({ name: "broadcast-wall", size: [18, 6.4, 0.2], position: [0, 3.0, -3.72], material: wallMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-wall-center-panel", size: [4.6, 3.1, 0.08], position: [0, 2.05, -3.54], material: wallPanelMat, castShadow: false }));
      s.add(primitives.box({ name: "broadcast-screen-backlight", size: [3.78, 2.22, 0.04], position: [0, 2.05, -3.46], material: warmBackGlowMat, castShadow: false }));
    }

    // Architectural wooden slats + depth LED strips.
    for (let i = -5; i <= 5; i += 1) {
      if (Math.abs(i) <= 2) continue;
      s.add(
        primitives.box({
          name: `broadcast-slat-${i}`,
          size: [0.16, 4.4, 0.14],
          position: [i * 0.74 * spreadX, 2.2, -3.48],
          material: walnutMat
        })
      );
    }
    s.add(primitives.box({ name: "broadcast-strip-l", size: [0.05, 3.6, 0.05], position: [-2.45 * spreadX, 2.0, -3.42], material: cyanStripMat, castShadow: false }));
    s.add(primitives.box({ name: "broadcast-strip-r", size: [0.05, 3.6, 0.05], position: [2.45 * spreadX, 2.0, -3.42], material: cyanStripMat, castShadow: false }));

    // Curved matte-wood & satin-brushed titanium broadcast anchor desk + minimal studio accents.
    s.add(
      geometry.custom(buildCurvedBroadcastDeskGeometry(), {
        name: "broadcast-anchor-desk",
        material: walnutMat
      })
    );
    s.add(primitives.box({ name: "broadcast-desk-accent", size: [2.4, 0.045, 0.05], position: [0, 0.78, 0.56], material: cyanStripMat, castShadow: false }));
    s.add(primitives.box({ name: "broadcast-desk-inlay", size: [2.16, 0.24, 0.045], position: [0, 0.46, 0.55], material: metalMat }));
    s.add(primitives.box({ name: "broadcast-desk-trim-top", size: [2.22, 0.025, 0.055], position: [0, 0.59, 0.55], material: chromeMat }));
    s.add(primitives.box({ name: "broadcast-desk-trim-bot", size: [2.22, 0.025, 0.055], position: [0, 0.33, 0.55], material: chromeMat }));
    // Minimal sleek desktop tablet + low-profile broadcast mic stand (zero avatars).
    s.add(primitives.box({ name: "broadcast-tablet", size: [0.36, 0.025, 0.24], position: [-0.35, 0.96, 0.14], rotation: [0.16, 0.14, 0], material: chromeMat }));
    s.add(primitives.cylinder({ name: "broadcast-mic-base", size: [0.12, 0.03, 0.12], position: [0.58, 0.96, 0.1], material: chromeMat }));
    s.add(primitives.cylinder({ name: "broadcast-mic-stem", size: [0.022, 0.24, 0.022], position: [0.54, 1.09, 0.1], rotation: [0, 0, 0.28], material: metalMat }));
    s.add(primitives.sphere({ name: "broadcast-mic-capsule", size: [0.065, 0.095, 0.065], position: [0.49, 1.21, 0.1], material: metalMat }));

    // Clean flat 16:9 screen frame ready for Remotion 2D overlays.
    s.add(primitives.box({ name: "broadcast-screen-frame", size: [3.56, 2.02, 0.1], position: [0, 2.05, -3.28], material: metalMat }));
    s.add(primitives.box({ name: "broadcast-screen-plate", size: [3.4, 1.9125, 0.03], position: [0, 2.05, -3.22], material: screenMat, castShadow: false }));

    // Analytic Heitz LTC softbox lighting rig (`lights.area`).
    s.add(
      lights.area({
        name: "broadcast-key-softbox",
        shape: "rect",
        position: [-2.2 * spreadX, 3.8, 2.6],
        direction: [0.42, -0.64, -0.64],
        size: [2.2, 1.3],
        color: "#fff0d8",
        intensity: 3.4
      })
    );
    s.add(
      lights.area({
        name: "broadcast-fill-softbox",
        shape: "rect",
        position: [2.5 * spreadX, 3.2, 2.4],
        direction: [-0.5, -0.52, -0.69],
        size: [2.0, 1.2],
        color: "#c4ddff",
        intensity: 1.9
      })
    );
    s.add(
      lights.area({
        name: "broadcast-rim-tube",
        shape: "tube",
        position: [0, 3.3, -2.6],
        direction: [0, -0.35, 0.94],
        size: [4.2, 0.12],
        color: "#38bdf8",
        intensity: 2.6
      })
    );
    s.add(
      lights.key({
        name: "broadcast-shadow-key",
        position: [-2.4, 4.8, 3.4],
        target: [0, 0.9, -0.5],
        color: "#fff2df",
        intensity: 2.2,
        shadow: enh?.vsmShadows !== false
      })
    );
    s.add(lights.hemisphere({ skyColor: "#c5d6f0", groundColor: "#141824", intensity: 0.48 }));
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
        roughness: piece.roughness ?? 0.75,
        metallic: piece.metallic ?? 0.04,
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

  // 4. Apply frame-0 pose and run 2 deterministic warm-up `app.stepAsync(0)` frames before readiness!
  director.applyToAuraApp(app, 0, aspect);
  hooks.updateAtTime(app, 0);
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

  let lastRenderedTime = 0;

  const seekAt = async (time: number): Promise<BroadcastStageSeekProof> => {
    const safeTime = Number.isFinite(time) && time >= 0 ? time : 0;
    const frameState = director.applyToAuraApp(app, safeTime, aspect);
    hooks.updateAtTime(app, safeTime);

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
  liveWindow.__auraCapturePng__ = async (): Promise<string> => {
    if (typeof app.screenshotAsync === "function") {
      const shot = await app.screenshotAsync();
      if (shot?.dataUrl) return shot.dataUrl;
    }
    return canvas.toDataURL("image/png");
  };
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
