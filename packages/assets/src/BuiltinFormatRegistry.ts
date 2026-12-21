import type { AssetLoadRequest, AssetLoader } from "./AssetLoader.js";
import { BUILTIN_MODEL_FORMATS, findBuiltinModelFormat, type BuiltinModelFormat } from "./BuiltinModelFormats.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory, type BuiltinFormatLimits } from "./builtin-formats/shared.js";
import { createDefaultFormatRegistry, type FormatAdapter, type FormatRegistry } from "./FormatRegistry.js";
import type { GLTFAsset } from "./GLTFLoader.js";
import type { LoadContext } from "./LoadContext.js";

export type { BuiltinFormatLimits } from "./builtin-formats/shared.js";

const DEFAULT_LIMITS: BuiltinFormatLimits = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  maxExpandedBytes: 256 * 1024 * 1024,
  maxPixels: 16 * 1024 * 1024,
  maxDecodedBytes: 256 * 1024 * 1024,
  maxElements: 4_000_000
});

/** Options of {@link createBuiltinFormatRegistry}. */
export interface BuiltinFormatRegistryOptions {
  /** Restrict the registry to these adapter ids or extensions. Defaults to every built-in format. */
  readonly formats?: readonly string[];
  /** Override individual size limits; the rest keep their defaults. */
  readonly limits?: Partial<BuiltinFormatLimits>;
  /** Add the adapters to this registry. Defaults to a new registry that already holds glTF. */
  readonly registry?: FormatRegistry;
}

type FactoryModule = Promise<{ readonly create: BuiltinFormatAdapterFactory }>;
const legacy = (): FactoryModule => import("./builtin-formats/legacy.js");
const mesh = (): FactoryModule => import("./builtin-formats/mesh.js");
const scientific = (): FactoryModule => import("./builtin-formats/scientific.js");

/** One dynamic import per parser module: it is fetched the first time a file of its format is loaded. */
const MODULES: Readonly<Record<string, () => FactoryModule>> = {
  obj: () => import("./builtin-formats/obj.js"),
  lwo: () => import("./builtin-formats/lwo.js"),
  fbx: () => import("./builtin-formats/fbx.js"),
  usd: () => import("./builtin-formats/usd.js"),
  collada: () => import("./builtin-formats/collada.js"),
  rhino: () => import("./builtin-formats/rhino.js"),
  model3mf: () => import("./builtin-formats/model3mf.js"),
  amf: legacy, legacy3ds: legacy, vrml: legacy, ldraw: legacy, kmz: legacy,
  ply: mesh, stl: mesh,
  vox: () => import("./builtin-formats/vox.js"),
  pcd: scientific, pdb: scientific, vtk: scientific, xyz: scientific, gcode: scientific,
  md2: () => import("./builtin-formats/md2.js"),
  svg: () => import("./builtin-formats/svg.js")
};

/** The `type` of each real loader, so a configured loader of the same type may still replace it. */
const LOADER_TYPES: Readonly<Record<string, string>> = { model3mf: "3mf", legacy3ds: "3ds", rhino: "3dm" };

/** Stands in for a format's loader until a file of that format is requested. */
class OnDemandFormatLoader implements AssetLoader<GLTFAsset> {
  readonly type: string;
  /** The real adapter, once its module has been imported. */
  adapter: FormatAdapter<GLTFAsset> | undefined;
  private pending: Promise<FormatAdapter<GLTFAsset>> | undefined;
  constructor(private readonly entry: BuiltinModelFormat, private readonly create: () => Promise<FormatAdapter<GLTFAsset>>) {
    this.type = LOADER_TYPES[entry.id] ?? entry.id;
  }
  canLoad(request: AssetLoadRequest): boolean {
    const named = (request.format ?? (request.type && request.type !== "auto" ? request.type : undefined))?.replace(/^\./, "").toLowerCase();
    if (named !== undefined) return named === this.entry.id || named === this.type || this.entry.extensions.includes(named);
    const path = request.url.split(/[?#]/, 1)[0]!.toLowerCase();
    return this.entry.extensions.some((extension) => path.endsWith(`.${extension}`));
  }
  resolve(): Promise<FormatAdapter<GLTFAsset>> {
    // A failed chunk request must not poison later loads of the same format.
    this.pending ??= this.create().then((adapter) => (this.adapter = adapter), (error: unknown) => { this.pending = undefined; throw error; });
    return this.pending;
  }
  async load(request: AssetLoadRequest, context: LoadContext): Promise<GLTFAsset> {
    const adapter = await this.resolve();
    context.throwIfAborted(request.url);
    return adapter.loader.load(request, context);
  }
  async dispose(asset: GLTFAsset): Promise<void> { await this.adapter?.loader.dispose?.(asset); }
}

function onDemandAdapter(entry: BuiltinModelFormat, limits: BuiltinFormatLimits): FormatAdapter<GLTFAsset> {
  const load = MODULES[entry.id]!;
  const loader = new OnDemandFormatLoader(entry, async () => (await load()).create(limits, entry));
  const base = adaptBuiltinFormat(entry, loader);
  return {
    ...base,
    validateLoadedAsset(asset, metadata, actual) {
      const real = loader.adapter;
      real?.validateLoadedAsset?.(asset, metadata, actual === loader ? real.loader : actual);
    },
    getWarnings: (asset) => (loader.adapter?.getWarnings ?? base.getWarnings!)(asset),
    buildRenderableScene: (asset, options) => (loader.adapter?.buildRenderableScene ?? base.buildRenderableScene!)(asset, options),
    buildGLTFResources: (asset, options) => (loader.adapter?.buildGLTFResources ?? base.buildGLTFResources!)(asset, options)
  };
}

function resolveLimits(overrides: Partial<BuiltinFormatLimits> = {}): BuiltinFormatLimits {
  const resolved = { ...DEFAULT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(resolved)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer`);
  }
  return Object.freeze(resolved);
}

/**
 * Create a registry holding glTF and every model format Aura3D parses itself:
 * OBJ, FBX, USD, COLLADA, Rhino 3DM, 3MF, AMF, 3DS, VRML, LDraw, KMZ, PLY, STL, VOX,
 * PCD, PDB, VTK, XYZ, G-code, MD2 and SVG. Registering a format imports no
 * parser: each parser module is fetched the first time a file of its format
 * is loaded, so an application that loads only glTF downloads none of them.
 *
 * `loadRenderableAsset` and `model(assets.x)` use this registry when the
 * application supplies none. An application that passes its own registry
 * keeps exact control over which formats it accepts.
 *
 * @example
 * ```ts
 * import { createBuiltinFormatRegistry, loadRenderableAsset } from "@aura3d/assets";
 *
 * // Accept only STL and OBJ uploads, each capped at 8 MiB.
 * const formatRegistry = createBuiltinFormatRegistry({ formats: ["stl", "obj"], limits: { maxFileBytes: 8 * 1024 * 1024 } });
 * const asset = await loadRenderableAsset("/uploads/bracket.stl", { formatRegistry });
 * ```
 */
export function createBuiltinFormatRegistry(options: BuiltinFormatRegistryOptions = {}): FormatRegistry {
  const limits = resolveLimits(options.limits);
  const registry = options.registry ?? createDefaultFormatRegistry();
  const wanted = options.formats ? new Set(options.formats.map((value) => {
    const entry = findBuiltinModelFormat(value);
    if (!entry && !/^\.?(?:glb|gltf)$/i.test(value)) throw new Error(`Not a built-in model format: ${value}`);
    return entry?.id ?? "gltf";
  })) : undefined;
  const installed = new Set(registry.list());
  for (const entry of BUILTIN_MODEL_FORMATS) {
    if ((wanted && !wanted.has(entry.id)) || installed.has(entry.id)) continue;
    registry.register(onDemandAdapter(entry, limits));
  }
  return registry;
}

let shared: FormatRegistry | undefined;

/**
 * @internal The registry used when a load names no registry. It is created on
 * first use and is never handed to application code, so one application
 * cannot change the formats another one accepts.
 */
export function sharedBuiltinFormatRegistry(): FormatRegistry {
  return shared ??= createBuiltinFormatRegistry();
}
