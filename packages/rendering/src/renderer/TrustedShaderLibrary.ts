import { DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME, DEFAULT_TEXTURED_PBR_SHADER_NAME, ShaderLibrary, type CompiledShaderSource } from "../ShaderLibraryCore";
import { ShaderPreprocessor } from "../ShaderPreprocessor";
import { registerTrustedVariantLibrary, trustedVariantCacheIsValid } from "./TrustedShaderVariants";

interface ObjectSnapshot {
  readonly target: object;
  readonly prototype: object | null;
  readonly descriptors: PropertyDescriptorMap;
  readonly children: readonly ObjectSnapshot[];
}

interface LibraryProof {
  readonly revision: number;
  readonly library: ObjectSnapshot;
  readonly preprocessor: ObjectSnapshot;
  readonly shaders: Map<string, object>;
  readonly shaderEntries: readonly (readonly [string, object, ObjectSnapshot])[];
  readonly chunks: Map<string, string>;
  readonly chunkEntries: readonly (readonly [string, string])[];
  readonly variantCache: Map<string, unknown>;
  readonly lineSource: CompiledShaderSource;
}

const libraryPrototype = snapshotDescriptors(ShaderLibrary.prototype);
const preprocessorPrototype = snapshotDescriptors(ShaderPreprocessor.prototype);
const originalGetRevision = ShaderLibrary.prototype.getRevision;
const originalCompileSource = ShaderLibrary.prototype.compileSource;
const mapGet = Map.prototype.get;
const mapHas = Map.prototype.has;
const mapEntries = Map.prototype.entries;
const mapSize = Object.getOwnPropertyDescriptor(Map.prototype, "size")!.get!;
const defaultLibraries = new WeakMap<ShaderLibrary, LibraryProof>();
let defaultTexturedPbrFragmentProvider: (() => string) | undefined;
let defaultTexturedPbrProbeRevision = 0;

/**
 * Internal probe for TexturedPBRMaterial's hardware-wrap check without
 * statically retaining the 189 KB legacy ShaderLibrary on lean startup paths.
 */
export function defaultTexturedPbrShaderProbeRevision(): number {
  return defaultTexturedPbrProbeRevision;
}

export function readDefaultTexturedPbrFragmentSource(): string {
  if (!defaultTexturedPbrFragmentProvider) return "";
  try {
    return defaultTexturedPbrFragmentProvider();
  } catch {
    return "";
  }
}

function snapshotDescriptors(target: object): ObjectSnapshot {
  return { target, prototype: Object.getPrototypeOf(target) as object | null,
    descriptors: Object.getOwnPropertyDescriptors(target), children: [] };
}

/** Capture only ordinary data trees created by the built-in shader factory. */
function snapshotPlainTree(target: object, seen = new Set<object>()): ObjectSnapshot | undefined {
  if (seen.has(target)) return undefined;
  const prototype = Object.getPrototypeOf(target) as object | null;
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) return undefined;
  seen.add(target);
  const descriptors = Object.getOwnPropertyDescriptors(target);
  const children: ObjectSnapshot[] = [];
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = Reflect.get(descriptors, key) as PropertyDescriptor;
    if (!("value" in descriptor) || typeof descriptor.value === "function") return undefined;
    if (typeof descriptor.value === "object" && descriptor.value !== null) {
      const child = snapshotPlainTree(descriptor.value, seen);
      if (!child) return undefined;
      children.push(child);
    }
  }
  seen.delete(target);
  return { target, prototype, descriptors, children };
}

const recordedEntries = new WeakMap<ObjectSnapshot, { readonly keys: readonly (string | symbol)[]; readonly before: readonly PropertyDescriptor[] }>();

function unchanged(snapshot: ObjectSnapshot): boolean {
  const { target, prototype, descriptors, children } = snapshot;
  if (Object.getPrototypeOf(target) !== prototype) return false;
  // Runs over every built-in each frame: the recorded key list is read once per snapshot.
  let recorded = recordedEntries.get(snapshot);
  if (!recorded) {
    const keys = Reflect.ownKeys(descriptors);
    recordedEntries.set(snapshot, recorded = { keys, before: keys.map((key) => Reflect.get(descriptors, key) as PropertyDescriptor) });
  }
  const { keys } = recorded;
  if (Reflect.ownKeys(target).length !== keys.length) return false;
  for (let index = 0; index < keys.length; index += 1) {
    const before = recorded.before[index]!;
    const after = Object.getOwnPropertyDescriptor(target, keys[index]!);
    if (!after || after.value !== before.value || after.get !== before.get || after.set !== before.set
      || after.writable !== before.writable || after.enumerable !== before.enumerable || after.configurable !== before.configurable) return false;
  }
  return children.every(unchanged);
}

function ownValue(target: object, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}

function copySource(source: CompiledShaderSource): CompiledShaderSource {
  return {
    label: source.label, marker: source.marker, vertex: source.vertex, fragment: source.fragment,
    ...(source.webgpu ? { webgpu: { vertex: source.webgpu.vertex, fragment: source.webgpu.fragment,
      ...(source.webgpu.storageBindings ? { storageBindings: source.webgpu.storageBindings.map((binding) => ({ ...binding })) } : {}) } } : {}),
    ...(source.portableBindings ? { portableBindings: source.portableBindings.map((binding) => ({ ...binding })) } : {})
  };
}

/** The built-in screen-space line source, captured from the first default library the factory built. */
let factoryLineSource: CompiledShaderSource | undefined;

/** Only the built-in factory records an identity, after registering its sources. */
export function recordDefaultShaderLibrary(library: ShaderLibrary): void {
  try {
    if (defaultLibraries.has(library)) return;
    if (Object.getPrototypeOf(library) !== ShaderLibrary.prototype || !unchanged(libraryPrototype) || !unchanged(preprocessorPrototype)) return;
    const shaders = ownValue(library, "shaders"), chunks = ownValue(library, "chunks");
    const preprocessor = ownValue(library, "preprocessor"), variantCache = ownValue(library, "variantCache");
    if (!(shaders instanceof Map) || !(chunks instanceof Map) || !(variantCache instanceof Map)
      || !(preprocessor instanceof ShaderPreprocessor) || Object.getPrototypeOf(preprocessor) !== ShaderPreprocessor.prototype) return;
    const shaderEntries: [string, object, ObjectSnapshot][] = [];
    for (const [key, value] of Reflect.apply(mapEntries, shaders, []) as IterableIterator<[unknown, unknown]>) {
      if (typeof key !== "string" || typeof value !== "object" || value === null) return;
      const tree = snapshotPlainTree(value);
      if (!tree) return;
      shaderEntries.push([key, value, tree]);
    }
    const chunkEntries: [string, string][] = [];
    for (const [key, value] of Reflect.apply(mapEntries, chunks, []) as IterableIterator<[unknown, unknown]>) {
      if (typeof key !== "string" || typeof value !== "string") return;
      chunkEntries.push([key, value]);
    }
    const preprocessorSnapshot = snapshotDescriptors(preprocessor);
    const librarySnapshot = snapshotDescriptors(library);
    const revision = Reflect.apply(originalGetRevision, library, []) as number;
    const lineSource = copySource(Reflect.apply(originalCompileSource, library, [DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME]) as CompiledShaderSource);
    factoryLineSource ??= lineSource;
    defaultLibraries.set(library, { revision, library: librarySnapshot, preprocessor: preprocessorSnapshot,
      shaders, shaderEntries, chunks, chunkEntries, variantCache, lineSource });
    if (Reflect.apply(mapHas, shaders, [DEFAULT_TEXTURED_PBR_SHADER_NAME])) {
      defaultTexturedPbrFragmentProvider = () =>
        (Reflect.apply(originalCompileSource, library, [DEFAULT_TEXTURED_PBR_SHADER_NAME]) as CompiledShaderSource).fragment;
      defaultTexturedPbrProbeRevision += 1;
    }
    registerTrustedVariantLibrary(library, variantCache, (shaderName) => {
      const proof = baseProof(library);
      return !!proof && (shaderName === undefined || Reflect.apply(mapHas, proof.shaders, [shaderName]));
    });
  } catch {
    // Ordinary custom/replaced libraries remain usable, but receive no proof.
  }
}

function baseProof(library: ShaderLibrary): LibraryProof | undefined {
  const proof = defaultLibraries.get(library);
  if (!proof) return undefined; // Identity check comes before inspecting an unknown object.
  try {
    if (!unchanged(libraryPrototype) || !unchanged(preprocessorPrototype) || !unchanged(proof.library) || !unchanged(proof.preprocessor)
      || Reflect.apply(originalGetRevision, library, []) !== proof.revision
      || Reflect.apply(mapSize, proof.shaders, []) !== proof.shaderEntries.length
      || Reflect.apply(mapSize, proof.chunks, []) !== proof.chunkEntries.length) return undefined;
    for (const [key, value, snapshot] of proof.shaderEntries) {
      if (!Reflect.apply(mapHas, proof.shaders, [key]) || Reflect.apply(mapGet, proof.shaders, [key]) !== value || !unchanged(snapshot)) return undefined;
    }
    for (const [key, value] of proof.chunkEntries) {
      if (!Reflect.apply(mapHas, proof.chunks, [key]) || Reflect.apply(mapGet, proof.chunks, [key]) !== value) return undefined;
    }
    return proof;
  } catch { return undefined; }
}

/**
 * A default library whose built-in shaders and chunks are all still the factory-recorded objects, allowing
 * additional registrations (custom shader materials, their weighted variants). Weighted transparency needs only
 * that the built-in programs are intact; it draws custom shaders through their own registered sources.
 */
export function defaultShaderLibraryBuiltinsUnmodified(library: ShaderLibrary): boolean {
  const proof = defaultLibraries.get(library);
  if (!proof) return false;
  try {
    // The library's own data fields (revision, caches) change with every registration; its behaviour may not:
    // the prototypes are unchanged and no own property is a function or accessor.
    if (!unchanged(libraryPrototype) || !unchanged(preprocessorPrototype) || !unchanged(proof.preprocessor)) return false;
    for (const key of Reflect.ownKeys(library)) {
      const descriptor = Object.getOwnPropertyDescriptor(library, key);
      if (!descriptor || descriptor.get || descriptor.set || typeof descriptor.value === "function") return false;
    }
    for (const [key, value, snapshot] of proof.shaderEntries) {
      if (!Reflect.apply(mapHas, proof.shaders, [key]) || Reflect.apply(mapGet, proof.shaders, [key]) !== value || !unchanged(snapshot)) return false;
    }
    for (const [key, value] of proof.chunkEntries) {
      if (!Reflect.apply(mapHas, proof.chunks, [key]) || Reflect.apply(mapGet, proof.chunks, [key]) !== value) return false;
    }
    return true;
  } catch { return false; }
}

/** Replay cannot trust caller-modified variant-cache entries. */
export function isUnmodifiedDefaultShaderLibrary(library: ShaderLibrary): boolean {
  const proof = baseProof(library);
  return !!proof && trustedVariantCacheIsValid(library, proof.variantCache);
}

/** Return the factory-captured source after verifying the live library and
 * preprocessing methods. The copy cannot be altered through the library's maps. */
export function certifiedDefaultScreenLineSource(library: ShaderLibrary): CompiledShaderSource | undefined {
  const proof = baseProof(library);
  return proof ? copySource(proof.lineSource) : undefined;
}

/**
 * The line source a depth pass specializes. Shadow and prepass systems own a lean library that registers only depth
 * programs: it has no line shader a caller could have replaced, so the factory's source is the authentic one. A library
 * that does register a line shader must still prove it is the factory's.
 */
export function certifiedDepthLineSource(library: ShaderLibrary): CompiledShaderSource | undefined {
  const certified = certifiedDefaultScreenLineSource(library);
  if (certified || !factoryLineSource || Object.getPrototypeOf(library) !== ShaderLibrary.prototype) return certified;
  const shaders = ownValue(library, "shaders");
  if (!(shaders instanceof Map) || Reflect.apply(mapHas, shaders, [DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME])) return undefined;
  return copySource(factoryLineSource);
}
