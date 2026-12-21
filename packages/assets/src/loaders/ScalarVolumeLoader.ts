import { AssetLoadError, mergeAssetRequestOptions, type AssetLoadRequest, type AssetLoader } from "../AssetLoader";
import type { FormatAdapter } from "../FormatRegistry";
import type { LoadContext } from "../LoadContext";
import {
  ScientificFormatLoader,
  type ScientificDiagnostic,
  type ScientificImportOptions,
  type ScientificVolume
} from "./ScientificFormatLoaders";

/** Input samples supported by the native scalar-volume renderer without loss. */
export type ScalarVolumeSamples = Int8Array | Uint8Array | Int16Array | Uint16Array | Float32Array;
export type ScalarVolumeCentering = "node" | "cell" | "unknown";

export interface ScalarVolumeMetadata {
  readonly sourceFormat: "nrrd";
  /** Source coordinate-system name, normalized to lower case. */
  readonly sourceSpace: string;
  /** Units of the source space; no implicit scale conversion is performed. */
  readonly spaceUnits: readonly string[];
  readonly centers: readonly [ScalarVolumeCentering, ScalarVolumeCentering, ScalarVolumeCentering];
  /** The unit cube runs from the first sample center to the last sample center. */
  readonly extent: "sample-centers";
  /** With range conversion, normalized values interpolate between these exact source extrema. */
  readonly sourceRange?: readonly [number, number];
  readonly sourceDimensions?: readonly [number, number, number];
  readonly header: Readonly<Record<string, string>>;
}

/**
 * Validated descriptor borrowing native samples or owning a converted copy.
 * Inspection does not acquire a lease or transfer ownership of those samples.
 */
export interface ScalarVolumeDescriptor {
  readonly kind: "scalar-volume";
  /** Axis zero varies fastest in the supplied array. */
  readonly dimensions: readonly [number, number, number];
  /** Consumers must not mutate samples, which may be borrowed. */
  readonly data: ScalarVolumeSamples;
  /** Column-major transform from the sample-center unit cube to Aura node-local space. */
  readonly dataToLocal: Float32Array;
  readonly metadata: ScalarVolumeMetadata;
  readonly diagnostics: readonly ScientificDiagnostic[];
}

/** Loader-owned descriptor; access to data ends when its owning loader disposes it. */
export interface ScalarVolumeAsset extends ScalarVolumeDescriptor {}

export interface ScalarVolumeInspectionOptions {
  /** Normalize finite samples to float32 [0,1] and replicate singleton axes across a one-voxel slab. */
  readonly conversion?: "preserve-range";
  /** Combined source and conversion buffer limit. */
  readonly maxOutputBytes?: number;
  /** Maximum number of scalar samples; defaults to 16,777,216. */
  readonly maxVoxels?: number;
}

export interface ScalarVolumeLoaderOptions extends ScientificImportOptions, ScalarVolumeInspectionOptions {}

/** A stable diagnostic code for unsupported or malformed scalar-volume input. */
export class ScalarVolumeError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "ScalarVolumeError";
  }
}

const DEFAULT_MAX_VOXELS = 16_777_216;
const MAX_VOXELS = 67_108_864;

function fail(code: string, message: string): never {
  throw new ScalarVolumeError(code, message);
}

function maxVoxelsOf(value: number | undefined): number {
  const result = value ?? DEFAULT_MAX_VOXELS;
  if (!Number.isSafeInteger(result) || result < 1 || result > MAX_VOXELS) {
    fail("SCALAR_VOLUME_INVALID_LIMIT", `maxVoxels must be an integer from 1 to ${MAX_VOXELS}`);
  }
  return result;
}

/**
 * Convert the explicitly named anatomical source basis into Aura's R-U-B
 * node-local basis. Generic scanner or handedness-only spaces do not name
 * enough axes to make this conversion without guessing.
 */
function basisVector(space: string, vector: readonly number[]): [number, number, number] {
  const [x, y, z] = vector;
  switch (space) {
    case "right-anterior-superior":
    case "ras": return [x!, z!, -y!];
    case "left-anterior-superior":
    case "las": return [-x!, z!, -y!];
    case "left-posterior-superior":
    case "lps": return [-x!, z!, y!];
    default: return fail("SCALAR_VOLUME_UNSUPPORTED_SPACE", `Unsupported or unspecified NRRD space ${space || "(missing)"}`);
  }
}

function vector3(value: readonly number[] | null | undefined, label: string): readonly [number, number, number] {
  if (!value || value.length !== 3 || value.some((component) => !Number.isFinite(component))) {
    fail("SCALAR_VOLUME_UNSUPPORTED_ORIENTATION", `${label} must contain three finite spatial coordinates`);
  }
  return [value[0]!, value[1]!, value[2]!];
}

function centersOf(header: Readonly<Record<string, string>>): [ScalarVolumeCentering, ScalarVolumeCentering, ScalarVolumeCentering] {
  if (header.centers !== undefined && header.centerings !== undefined) {
    fail("SCALAR_VOLUME_INVALID_CENTERING", "The centers and centerings aliases cannot both be specified");
  }
  const source = header.centers ?? header.centerings;
  if (source === undefined) return ["unknown", "unknown", "unknown"];
  const values = source.trim().toLowerCase().split(/\s+/);
  if (values.length !== 3) fail("SCALAR_VOLUME_INVALID_CENTERING", "Three centering values are required");
  return values.map((value) => {
    if (value === "node" || value === "cell") return value;
    if (value === "???" || value === "none") return "unknown";
    return fail("SCALAR_VOLUME_INVALID_CENTERING", `Unsupported centering ${value}`);
  }) as [ScalarVolumeCentering, ScalarVolumeCentering, ScalarVolumeCentering];
}

function validateKinds(header: Readonly<Record<string, string>>): void {
  if (header.kinds === undefined) return;
  const kinds = header.kinds.trim().toLowerCase().split(/\s+/);
  if (kinds.length !== 3 || kinds.some((kind) => kind !== "domain" && kind !== "space")) {
    fail("SCALAR_VOLUME_UNSUPPORTED_KINDS", "All three NRRD axes must describe a spatial domain");
  }
}

function validateUnits(units: readonly string[]): readonly string[] {
  if (units.length === 0) return Object.freeze([] as string[]);
  if (units.length !== 3 || units.some((unit) => !unit.trim() || unit !== units[0])) {
    fail("SCALAR_VOLUME_UNSUPPORTED_UNITS", "Space units must be omitted or be the same non-empty unit on all axes");
  }
  return Object.freeze([...units]);
}

function checkedFloat32(value: number): number {
  const result = Math.fround(value);
  if (!Number.isFinite(result)) fail("SCALAR_VOLUME_INVALID_TRANSFORM", "The volume transform exceeds finite float32 range");
  return result === 0 ? 0 : result;
}

/** Match the native volume renderer's invertibility threshold after float32 rounding. */
function validateTransform(matrix: Float32Array): void {
  const rows = Array.from({ length: 3 }, (_, row) => Array.from({ length: 6 }, (_, column) =>
    column < 3 ? matrix[column * 4 + row]! : Number(column - 3 === row)
  ));
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row;
    const scale = rows[pivot]![column]!;
    if (!Number.isFinite(scale) || Math.abs(scale) < 1e-15) fail("SCALAR_VOLUME_INVALID_TRANSFORM", "The volume transform must be invertible");
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    for (let entry = 0; entry < 6; entry++) rows[column]![entry] = rows[column]![entry]! / scale;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row]![column]!;
      for (let entry = 0; entry < 6; entry++) rows[row]![entry] = rows[row]![entry]! - factor * rows[column]![entry]!;
    }
  }
  for (const row of rows) for (const value of row.slice(3)) {
    if (!Number.isFinite(Math.fround(value))) fail("SCALAR_VOLUME_INVALID_TRANSFORM", "The inverse volume transform exceeds finite float32 range");
  }
}

function transformOf(volume: ScientificVolume, dimensions: readonly [number, number, number], space: string): Float32Array {
  const origin = basisVector(space, vector3(volume.origin, "Space origin"));
  if (!volume.directions || volume.directions.length !== 3) {
    fail("SCALAR_VOLUME_UNSUPPORTED_ORIENTATION", "Three spatial directions are required");
  }
  const matrix = new Float32Array(16);
  for (let axis = 0; axis < 3; axis++) {
    const direction = basisVector(space, vector3(volume.directions[axis], `Direction ${axis}`));
    for (let component = 0; component < 3; component++) {
      // Duplicated samples straddle the original center symmetrically.
      if (volume.sizes[axis] === 1) origin[component] = origin[component]! - direction[component]! / 2;
      matrix[axis * 4 + component] = checkedFloat32(direction[component]! * (dimensions[axis]! - 1));
    }
  }
  for (let component = 0; component < 3; component++) matrix[12 + component] = checkedFloat32(origin[component]!);
  matrix[15] = 1;
  validateTransform(matrix);
  return matrix;
}

function abortIfNeeded(request: AssetLoadRequest, context: LoadContext): void {
  if (request.signal?.aborted || context.signal?.aborted) {
    const reason = request.signal?.aborted ? request.signal.reason : context.signal?.reason;
    throw new AssetLoadError("Asset load aborted", request.url, context.dependencyChain, reason);
  }
}

/**
 * Validate a previously parsed NRRD against the exact native scalar-volume
 * contract. This synchronous operation performs no I/O and preserves input ownership.
 */
export function inspectScalarVolume(
  scientific: ScientificVolume,
  options: ScalarVolumeInspectionOptions = {}
): ScalarVolumeDescriptor {
  const maxVoxels = maxVoxelsOf(options.maxVoxels);
  if (scientific.kind !== "volume" || scientific.format !== "nrrd") {
    fail("SCALAR_VOLUME_UNSUPPORTED_FORMAT", "Expected a parsed NRRD scalar volume");
  }
  const convert = options.conversion === "preserve-range";
  if (scientific.sizes.length !== 3 || scientific.sizes.some((size) => !Number.isSafeInteger(size) || size < (convert ? 1 : 2))) {
    fail("SCALAR_VOLUME_UNSUPPORTED_DIMENSIONS", "A scalar volume requires three axes with at least two samples each");
  }
  const dimensions: [number, number, number] = [scientific.sizes[0]!, scientific.sizes[1]!, scientific.sizes[2]!];
  const count = dimensions[0] * dimensions[1] * dimensions[2];
  if (!Number.isSafeInteger(count) || count > maxVoxels || count !== scientific.samples.length) {
    fail("SCALAR_VOLUME_INVALID_SIZE", "The sample count exceeds the volume limit or does not match its dimensions");
  }
  let samples = scientific.samples;
  const conversionDiagnostics: ScientificDiagnostic[] = [];
  if (!convert && (samples instanceof Int32Array || samples instanceof Uint32Array || samples instanceof Float64Array)) {
    // 32-bit integer and float64 samples keep their source units: they convert to float32 storage with a range
    // check. Values beyond the float32 range fail; integers above 2^24 and doubles round to the nearest float32,
    // and the largest resulting error is reported.
    const out = new Float32Array(samples.length);
    let maxAbsolute = 0, maxRelative = 0;
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i]!;
      if (!Number.isFinite(value)) fail("SCALAR_VOLUME_NONFINITE_SAMPLE", "Scalar samples must be finite");
      const rounded = Math.fround(value);
      if (!Number.isFinite(rounded)) fail("SCALAR_VOLUME_RANGE", `Sample ${value} at index ${i} is outside the float32 range`);
      out[i] = rounded;
      const error = Math.abs(rounded - value);
      if (error > 0) { maxAbsolute = Math.max(maxAbsolute, error); maxRelative = Math.max(maxRelative, error / Math.abs(value)); }
    }
    const typeName = samples instanceof Int32Array ? "int32" : samples instanceof Uint32Array ? "uint32" : "float64";
    conversionDiagnostics.push(maxAbsolute === 0
      ? { code: "SCALAR_VOLUME_CONVERTED", message: `${typeName} samples were converted to float32 exactly` }
      : { code: "SCALAR_VOLUME_ROUNDED", message: `${typeName} samples were rounded to float32 (max absolute error ${maxAbsolute}, max relative error ${maxRelative.toExponential(2)})` });
    samples = out;
  }
  if (!convert && !(samples instanceof Int8Array || samples instanceof Uint8Array || samples instanceof Int16Array || samples instanceof Uint16Array || samples instanceof Float32Array)) {
    fail("SCALAR_VOLUME_UNSUPPORTED_TYPE", "Only int8, uint8, int16, uint16, int32, uint32, float32 and float64 samples are supported");
  }
  let low = Infinity, high = -Infinity;
  for (const value of samples) {
    if (!Number.isFinite(value)) fail("SCALAR_VOLUME_NONFINITE_SAMPLE", "Scalar samples must be finite");
    if (convert) { low = Math.min(low, value); high = Math.max(high, value); }
  }
  validateKinds(scientific.metadata);
  const centers = centersOf(scientific.metadata);
  const units = validateUnits(scientific.units);
  const space = (scientific.space ?? "").trim().toLowerCase();
  const sourceDimensions = Object.freeze([...dimensions] as [number, number, number]);
  if (convert) {
    for (let axis = 0; axis < 3; axis++) dimensions[axis] = Math.max(2, dimensions[axis]!);
  }
  const dataToLocal = transformOf(scientific, dimensions, space);
  let data: ScalarVolumeSamples;
  if (convert) {
    const [width, height, depth] = dimensions;
    const [sx, sy, sz] = sourceDimensions;
    const size = width * height * depth;
    const limit = options.maxOutputBytes ?? 256 * 1024 * 1024;
    if (!Number.isSafeInteger(limit) || limit < 1) fail("SCALAR_VOLUME_INVALID_LIMIT", "Invalid conversion byte limit");
    if (size > maxVoxels || samples.byteLength + size * 4 > limit) {
      fail("SCALAR_VOLUME_INVALID_SIZE", "Expanded scalar volume exceeds conversion limits");
    }
    data = new Float32Array(size);
    // Opposite-sign finite doubles can overflow when subtracted directly.
    const scale = Number.isFinite(high - low) ? 1 : 0.5;
    const minimum = low * scale, span = high * scale - minimum;
    let offset = 0;
    for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) {
      const row = sx * ((sy === 1 ? 0 : y) + sy * (sz === 1 ? 0 : z));
      for (let x = 0; x < width; x++) {
        const value = samples[row + (sx === 1 ? 0 : x)]!;
        data[offset++] = span === 0 ? 0 : (value * scale - minimum) / span;
      }
    }
  } else {
    data = samples as ScalarVolumeSamples;
  }
  const metadata: ScalarVolumeMetadata = Object.freeze({
    sourceFormat: "nrrd",
    ...(convert ? { sourceDimensions, sourceRange: Object.freeze([low, high] as const) } : {}),
    sourceSpace: space,
    spaceUnits: units,
    centers: Object.freeze(centers),
    extent: "sample-centers",
    header: Object.freeze({ ...scientific.metadata })
  });
  return {
    kind: "scalar-volume",
    dimensions: Object.freeze(dimensions),
    data,
    dataToLocal,
    metadata,
    diagnostics: Object.freeze([...scientific.diagnostics, ...conversionDiagnostics])
  };
}

/**
 * Bounded, independently implemented NRRD scalar-volume loader for the native
 * renderer. The wrapped scientific loader verifies the exact root and detached
 * bytes with the caller's transport, integrity, size and cancellation policy.
 */
export class ScalarVolumeLoader implements AssetLoader<ScalarVolumeAsset> {
  readonly type = "scalar-volume";
  private readonly options: ScalarVolumeLoaderOptions;
  private readonly owned = new WeakMap<ScalarVolumeAsset, () => void>();

  constructor(options: ScalarVolumeLoaderOptions = {}) {
    this.options = { ...options };
    maxVoxelsOf(this.options.maxVoxels);
  }

  canLoad(request: AssetLoadRequest): boolean {
    if (request.format !== undefined) return /^(nrrd|nhdr)$/i.test(request.format.replace(/^\./, ""));
    return request.type === this.type || /\.(nrrd|nhdr)(?:[?#]|$)/i.test(request.url);
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<ScalarVolumeAsset> {
    const admittedRequest: AssetLoadRequest = { ...request, ...mergeAssetRequestOptions({}, request) };
    if (!this.canLoad(admittedRequest)) fail("SCALAR_VOLUME_UNSUPPORTED_FORMAT", "Expected an NRRD or NHDR asset");
    const maxVoxels = maxVoxelsOf(this.options.maxVoxels);
    const { maxVoxels: _maxVoxels, conversion, ...sourceOptions } = this.options;
    if (sourceOptions.maxElements !== undefined && (!Number.isSafeInteger(sourceOptions.maxElements) || sourceOptions.maxElements < 1)) {
      fail("SCALAR_VOLUME_INVALID_LIMIT", "maxElements must be a positive safe integer");
    }
    const maxElements = Math.min(sourceOptions.maxElements ?? maxVoxels, maxVoxels);
    // The wrapped loader snapshots mutable request options and detached bytes
    // before its first await, then verifies every requested dependency.
    const scientific = await new ScientificFormatLoader("nrrd", { ...sourceOptions, maxElements }).load(admittedRequest, context);
    abortIfNeeded(admittedRequest, context);
    if (scientific.kind !== "volume") {
      fail("SCALAR_VOLUME_UNSUPPORTED_FORMAT", "Expected a parsed NRRD scalar volume");
    }
    const descriptor = inspectScalarVolume(scientific, { maxVoxels: maxElements, conversion, maxOutputBytes: sourceOptions.maxOutputBytes });
    let ownedSamples: ScalarVolumeSamples | undefined = descriptor.data;
    const asset: ScalarVolumeAsset = {
      ...descriptor,
      get data() {
        if (!ownedSamples) fail("SCALAR_VOLUME_DISPOSED", "Scalar-volume asset has been disposed");
        return ownedSamples;
      }
    };
    this.owned.set(asset, () => { ownedSamples = undefined; });
    try {
      abortIfNeeded(admittedRequest, context);
    } catch (error) {
      this.dispose(asset);
      throw error;
    }
    return asset;
  }

  dispose(asset: ScalarVolumeAsset): void {
    const release = this.owned.get(asset);
    if (!release) return;
    this.owned.delete(asset);
    release();
  }
}

/** Opt-in registry adapter; it exposes scalar data rather than glTF resources. */
export function createScalarVolumeFormatAdapter(options: ScalarVolumeLoaderOptions = {}): FormatAdapter<ScalarVolumeAsset> {
  const loader = new ScalarVolumeLoader(options);
  return {
    id: "scalar-volume",
    extensions: ["nrrd", "nhdr"],
    loader,
    getWarnings: (asset) => asset.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`)
  };
}
