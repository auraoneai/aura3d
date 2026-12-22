// C-36 real (PRD-15 T3.11) — the node-kind handler table and flag resolution.
// `nodeHandlers` is exhaustive over the C-36 AuraNodeKindMap keys: removing a
// key is a compile error (asserted by tests/qr/prd15/compiler/handlers.test.ts).
// Default entries mark "this kind is compiled by the legacy bridge"; a lane
// handler registered via `registerNodeHandler` wins for that kind whenever its
// flag is on (CONTRACTS C-36: "Existing kinds keep the legacy path unless a
// handler for that kind is registered and its flag is on").

import type { AnyNodeHandler, AuraNodeKindMap, NodeHandler } from "../../contracts/compiler.js";
import { nodeHandlerFor } from "../../contracts/compiler.js";
import type { QrFlagName, QrFlags } from "@aura3d/rendering/contracts";
import { AuraRuntimeError } from "./errors.js";
import { worldCloudsNodeHandler } from "./sky.js";

export const V64_WORLD_NODE_KINDS = [
  "living-flock",
  "living-fireflies",
  "living-leaves",
  "living-understory",
  "living-crowd",
  "flowerMeadow",
  "neon-sign",
  "branchingLightning",
  "snowCover",
  "aeolianSurface",
  "pcg-biome-graph",
  "pcg"
] as const;

export type V64WorldNodeKind = (typeof V64_WORLD_NODE_KINDS)[number];

const V64_WORLD_NODE_KIND_SET: ReadonlySet<string> = new Set(V64_WORLD_NODE_KINDS);

export function isV64WorldNodeKind(kind: string): kind is V64WorldNodeKind {
  return V64_WORLD_NODE_KIND_SET.has(kind);
}

let v64WorldHandlersLoaded: Readonly<Record<V64WorldNodeKind, AnyNodeHandler>> | undefined;
let v64WorldHandlersLoading: Promise<Readonly<Record<V64WorldNodeKind, AnyNodeHandler>>> | undefined;

/**
 * Dynamically loads and registers the 6.4.2 scene-compiler handlers on demand so
 * apps that do not use 6.4.0 living/weather/urban/PCG nodes pay zero critical-path
 * bundle bytes while scenes that use them compile synchronously before frame 0.
 */
export function ensureV64WorldHandlers(): Promise<Readonly<Record<V64WorldNodeKind, AnyNodeHandler>>> {
  if (v64WorldHandlersLoaded) return Promise.resolve(v64WorldHandlersLoaded);
  if (!v64WorldHandlersLoading) {
    v64WorldHandlersLoading = import("./v64WorldHandlers.js").then((mod) => {
      v64WorldHandlersLoaded = mod.v64WorldNodeHandlers as Readonly<Record<V64WorldNodeKind, AnyNodeHandler>>;
      return v64WorldHandlersLoaded;
    });
  }
  return v64WorldHandlersLoading;
}

function v64LazyHandler<K extends V64WorldNodeKind>(kind: K): NodeHandler<{ readonly kind: K }> {
  const compiledNodes = new WeakSet<object>();
  const disposedNodes = new WeakSet<object>();
  return {
    kind: kind as { readonly kind: K }["kind"],
    owner: "prd10",
    compile(node, ctx, out) {
      disposedNodes.delete(node as object);
      const direct = (v64WorldHandlersLoaded?.[kind] ?? nodeHandlerFor(kind)) as NodeHandler<{ readonly kind: K }> | undefined;
      if (direct && direct !== nodeHandlers[kind]) {
        compiledNodes.add(node as object);
        return direct.compile(node, ctx, out);
      }
      return ensureV64WorldHandlers().then((handlers) => {
        if (disposedNodes.has(node as object)) return;
        compiledNodes.add(node as object);
        return (handlers[kind] as NodeHandler<{ readonly kind: K }>).compile(node, ctx, out);
      });
    },
    update(node, handle, ctx, out, time) {
      if (!compiledNodes.has(node as object)) return;
      const direct = (v64WorldHandlersLoaded?.[kind] ?? nodeHandlerFor(kind)) as NodeHandler<{ readonly kind: K }> | undefined;
      if (direct && direct !== nodeHandlers[kind]) {
        direct.update?.(node, handle, ctx, out, time);
      }
    },
    dispose(node) {
      disposedNodes.add(node as object);
      const wasCompiled = compiledNodes.delete(node as object);
      if (!wasCompiled) return;
      const direct = (v64WorldHandlersLoaded?.[kind] ?? nodeHandlerFor(kind)) as NodeHandler<{ readonly kind: K }> | undefined;
      if (direct && direct !== nodeHandlers[kind]) {
        direct.dispose?.(node);
      }
    }
  };
}

/**
 * World systems whose scene rendering needs per-frame CPU state on the GPU (grass bend field uploads, living-tree
 * physics, foliage rustle springs, DEM terrain decode). Their handlers live in the lazily loaded
 * `worldSystemHandlers.ts` chunk, like the 6.4.2 world kinds above, so minimal apps pay no bytes for them.
 */
export const WORLD_SYSTEM_NODE_KINDS = [
  "interactive-grass",
  "living-tree",
  "living-foliage-rustle",
  "aura-world-terrain-dem"
] as const;

export type WorldSystemNodeKind = (typeof WORLD_SYSTEM_NODE_KINDS)[number];

const WORLD_SYSTEM_NODE_KIND_SET: ReadonlySet<string> = new Set(WORLD_SYSTEM_NODE_KINDS);

export function isWorldSystemNodeKind(kind: string): kind is WorldSystemNodeKind {
  return WORLD_SYSTEM_NODE_KIND_SET.has(kind);
}

let worldSystemHandlersLoaded: Readonly<Record<WorldSystemNodeKind, AnyNodeHandler>> | undefined;
let worldSystemHandlersLoading: Promise<Readonly<Record<WorldSystemNodeKind, AnyNodeHandler>>> | undefined;

/** Load (once) the world-system handler chunk. */
export function ensureWorldSystemHandlers(): Promise<Readonly<Record<WorldSystemNodeKind, AnyNodeHandler>>> {
  if (worldSystemHandlersLoaded) return Promise.resolve(worldSystemHandlersLoaded);
  worldSystemHandlersLoading ??= import("./worldSystemHandlers.js").then((mod) => {
    worldSystemHandlersLoaded = mod.worldSystemNodeHandlers as Readonly<Record<WorldSystemNodeKind, AnyNodeHandler>>;
    return worldSystemHandlersLoaded;
  });
  return worldSystemHandlersLoading;
}

function worldSystemLazyHandler<K extends WorldSystemNodeKind>(kind: K): NodeHandler<{ readonly kind: K }> {
  const compiledNodes = new WeakSet<object>();
  const disposedNodes = new WeakSet<object>();
  const real = (): AnyNodeHandler | undefined => worldSystemHandlersLoaded?.[kind];
  return {
    kind: kind as { readonly kind: K }["kind"],
    owner: "prd10",
    compile(node, ctx, out) {
      disposedNodes.delete(node as object);
      const loaded = real();
      if (loaded) {
        compiledNodes.add(node as object);
        return loaded.compile(node, ctx, out);
      }
      return ensureWorldSystemHandlers().then((handlers) => {
        if (disposedNodes.has(node as object)) return;
        compiledNodes.add(node as object);
        return handlers[kind].compile(node, ctx, out);
      });
    },
    update(node, handle, ctx, out, time) {
      if (compiledNodes.has(node as object)) real()?.update?.(node, handle, ctx, out, time);
    },
    dispose(node) {
      disposedNodes.add(node as object);
      if (compiledNodes.delete(node as object)) real()?.dispose?.(node);
    }
  };
}

/**
 * Runtime-updated world fields and weather volumes (`world.paintSurface`, `world.groundTrail`, `effects.tireTrails`,
 * `effects.tornado`, `weather.rain`). Their handlers live in the lazily loaded `worldFieldHandlers.ts` chunk.
 */
export const WORLD_FIELD_NODE_KINDS = ["paintSurface", "groundTrail", "tireTrails", "volumetricTornado", "occludedRain"] as const;

export type WorldFieldNodeKind = (typeof WORLD_FIELD_NODE_KINDS)[number];

/** World kinds drawn by a lazily loaded handler, so a scene made only of them needs the production renderer. */
export function isHandlerDrawnWorldKind(kind: string): boolean {
  return isV64WorldNodeKind(kind) || isWorldSystemNodeKind(kind) || (WORLD_FIELD_NODE_KINDS as readonly string[]).includes(kind);
}

let worldFieldHandlersLoaded: Readonly<Record<WorldFieldNodeKind, AnyNodeHandler>> | undefined;
let worldFieldHandlersLoading: Promise<Readonly<Record<WorldFieldNodeKind, AnyNodeHandler>>> | undefined;

/** Load (once) the world-field handler chunk. */
export function ensureWorldFieldHandlers(): Promise<Readonly<Record<WorldFieldNodeKind, AnyNodeHandler>>> {
  if (worldFieldHandlersLoaded) return Promise.resolve(worldFieldHandlersLoaded);
  worldFieldHandlersLoading ??= import("./worldFieldHandlers.js").then((mod) => {
    worldFieldHandlersLoaded = mod.worldFieldNodeHandlers as Readonly<Record<WorldFieldNodeKind, AnyNodeHandler>>;
    return worldFieldHandlersLoaded;
  });
  return worldFieldHandlersLoading;
}

function worldFieldLazyHandler<K extends WorldFieldNodeKind>(kind: K): NodeHandler<{ readonly kind: K }> {
  const compiledNodes = new WeakSet<object>();
  const disposedNodes = new WeakSet<object>();
  const real = (): AnyNodeHandler | undefined => worldFieldHandlersLoaded?.[kind];
  return {
    kind: kind as { readonly kind: K }["kind"],
    owner: "prd10",
    compile(node, ctx, out) {
      disposedNodes.delete(node as object);
      const loaded = real();
      if (loaded) {
        compiledNodes.add(node as object);
        return loaded.compile(node, ctx, out);
      }
      return ensureWorldFieldHandlers().then((handlers) => {
        if (disposedNodes.has(node as object)) return;
        compiledNodes.add(node as object);
        return handlers[kind].compile(node, ctx, out);
      });
    },
    update(node, handle, ctx, out, time) {
      if (compiledNodes.has(node as object)) real()?.update?.(node, handle, ctx, out, time);
    },
    dispose(node) {
      disposedNodes.add(node as object);
      if (compiledNodes.delete(node as object)) real()?.dispose?.(node);
    }
  };
}

type NodeKind = keyof AuraNodeKindMap;
// Mapped over the key union, not `keyof AuraNodeKindMap` itself, so the map's optional kinds still need a handler here.
export type NodeKindHandlers = {
  readonly [K in NodeKind]: NodeHandler<{ readonly kind: K & string }>;
};

function bridgeCompiled<K extends string>(kind: K): NodeHandler<{ readonly kind: K }> {
  return {
    kind: kind as { readonly kind: K }["kind"],
    owner: "prd15",
    // No contributions: the legacy bridge consumes this node kind directly;
    // the entry exists so the table is exhaustive and resolution is explicit.
    compile(): void {}
  };
}

/**
 * threejs-parity (docs/workflows/threejs-parity-gaps.md §5.0): a parity node
 * kind whose lane has not landed fails closed — the default catalog entry for
 * the kind throws a `parity-not-implemented` validate error. The lane's real
 * handler, registered via `registerNodeHandler` with its `A3D_PARITY_*` flag,
 * wins resolution once the flag is on (resolveNodeHandler).
 */
function parityPending<K extends string>(kind: K, flag: QrFlagName): NodeHandler<{ readonly kind: K }> {
  return {
    kind: kind as { readonly kind: K }["kind"],
    owner: "prd15",
    // Marker for the compileScene gate: pending entries are NOT bridge
    // defaults — their compile throws `parity-not-implemented` and must run
    // whenever resolution selects them (i.e. the real handler's flag is off).
    flag,
    compile(): never {
      throw new AuraRuntimeError(
        "parity-not-implemented",
        `Aura3D scene node kind "${kind}" is not yet implemented (${flag}). See docs/workflows/threejs-parity-gaps.md.`
      );
    }
  };
}

export const nodeHandlers: NodeKindHandlers = {
  model: bridgeCompiled("model"),
  primitive: bridgeCompiled("primitive"),
  group: bridgeCompiled("group"),
  light: bridgeCompiled("light"),
  effect: bridgeCompiled("effect"),
  interaction: bridgeCompiled("interaction"),
  label: bridgeCompiled("label"),
  environment: bridgeCompiled("environment"),
  sky: bridgeCompiled("sky"),
  look: bridgeCompiled("look"),
  probe: bridgeCompiled("probe"),
  biome: bridgeCompiled("biome"),
  "time-of-day": bridgeCompiled("time-of-day"),
  wind: bridgeCompiled("wind"),
  terrain: bridgeCompiled("terrain"),
  water: bridgeCompiled("water"),
  scatter: bridgeCompiled("scatter"),
  grass: bridgeCompiled("grass"),
  // threejs-parity L6 (§5.6): real handlers live in `compiler/lines.ts` and
  // register via `registerNodeHandler` when lines/points/sprites/helpers are
  // imported or lazily loaded by `compileScene` on scenes containing those kinds.
  line: parityPending("line", "A3D_PARITY_LINES"),
  points: parityPending("points", "A3D_PARITY_LINES"),
  sprite: parityPending("sprite", "A3D_PARITY_LINES"),
  batched: parityPending("batched", "A3D_PARITY_BATCHING"),
  // AD-15 (P2): the flare needs the frame's camera, so its render items are built in
  // `compiler/lensFlare.ts` (`prepare`, chained after the parity surfaces); this entry
  // only declares the kind so the scene compiler does not report it as unknown.
  lensflare: bridgeCompiled("lensflare"),
  // Acquired and owned by the compiled scene; renderer submission is per frame.
  "gaussian-splat": bridgeCompiled("gaussian-splat"),
  "scalar-volume": bridgeCompiled("scalar-volume"),
  // 6.4.2: declarative world, urban, weather & PCG scene-compiler bridge handlers
  // (split into an async chunk loaded by `compileScene` or on first compile so
  // starter templates and minimal `one-cube` apps pay zero critical-path bytes).
  "living-flock": v64LazyHandler("living-flock"),
  "living-fireflies": v64LazyHandler("living-fireflies"),
  "living-leaves": v64LazyHandler("living-leaves"),
  "living-understory": v64LazyHandler("living-understory"),
  "living-crowd": v64LazyHandler("living-crowd"),
  flowerMeadow: v64LazyHandler("flowerMeadow"),
  "neon-sign": v64LazyHandler("neon-sign"),
  branchingLightning: v64LazyHandler("branchingLightning"),
  snowCover: v64LazyHandler("snowCover"),
  aeolianSurface: v64LazyHandler("aeolianSurface"),
  "pcg-biome-graph": v64LazyHandler("pcg-biome-graph"),
  pcg: v64LazyHandler("pcg"),
  "world-clouds": worldCloudsNodeHandler,
  "interactive-grass": worldSystemLazyHandler("interactive-grass"),
  "living-tree": worldSystemLazyHandler("living-tree"),
  "living-foliage-rustle": worldSystemLazyHandler("living-foliage-rustle"),
  "aura-world-terrain-dem": worldSystemLazyHandler("aura-world-terrain-dem"),
  paintSurface: worldFieldLazyHandler("paintSurface"),
  groundTrail: worldFieldLazyHandler("groundTrail"),
  tireTrails: worldFieldLazyHandler("tireTrails"),
  volumetricTornado: worldFieldLazyHandler("volumetricTornado"),
  occludedRain: worldFieldLazyHandler("occludedRain")
};

/** True when `kind` is a declared node kind (a key of the C-36 AuraNodeKindMap). */
export function isKnownNodeKind(kind: string): boolean {
  return Object.prototype.hasOwnProperty.call(nodeHandlers, kind);
}

/**
 * C-36 resolution: a lane handler registered through `registerNodeHandler`
 * wins over the legacy-bridge default for its kind when it declares no flag
 * (always active) or when its flag is on. Otherwise the default wins.
 */
export function resolveNodeHandler(kind: string, flags: QrFlags): AnyNodeHandler | undefined {
  const registered = nodeHandlerFor(kind);
  if (registered && registered !== nodeHandlers[kind as keyof AuraNodeKindMap]) {
    if (!registered.flag || flags.on(registered.flag)) return registered;
  }
  return nodeHandlers[kind as keyof AuraNodeKindMap] as AnyNodeHandler | undefined;
}
