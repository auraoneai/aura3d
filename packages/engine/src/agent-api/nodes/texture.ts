/**
 * threejs-parity §6 Lane L4 (docs/workflows/threejs-parity-gaps.md):
 * ST-01 `texture.*` factories, ST-02 handle semantics (three's `Texture`
 * field surface), ST-03 runtime upload (revision-driven), ST-07 real
 * `texture.load` over `@aura3d/assets`.
 *
 * Every factory returns a `TextureHandle` — an `AuraTextureRef` — wrapping a
 * live `R/Texture.ts` `Texture`. Material texture slots accept the handle
 * through the frozen `AuraMaterialTextureInput` union; `AA/compiler/
 * textures.ts` resolves it to `{ texture, sampler, transform }` bindings.
 *
 * Defaults follow three's per-kind conventions: `flipY`/`generateMipmaps`/
 * color space mirror `THREE.Texture`, `CanvasTexture`, `VideoTexture`,
 * `DataTexture`, `CompressedTexture`, `DepthTexture`, `CubeTexture` and
 * `TextureLoader` output respectively.
 */

import {
  Sampler,
  Texture,
  decodeRgbeEnvironmentMap,
  parseProductionRadianceHDR,
  prefilterCubeGGX,
  PREFILTER_MIP_FLOOR,
  compressedTextureByteLength,
  isCompressedTextureFormat,
  isIntegerTextureFormat,
  isTextureFormatData,
  srgbToLinearChannel,
  textureFormatInfo,
  type DepthCompareFunction,
  type RenderTargetDepthFormat,
  type TextureFormatInfo,
  type TextureCompressedFormat,
  type TextureCubeFace,
  type TextureCubeFaceDescriptor,
  type TextureFormat,
  type TextureMipUpdateOptions,
  type TexturePixelData,
  type TextureUpdateRegion
} from "@aura3d/rendering";
import { getAppAssetDecoders } from "../appAssetDecoderRegistry.js";
import { fetchBytes, AssetManager, ImageLoader, redactAssetUrl, TextureLoader as AssetTextureLoader } from "@aura3d/assets/runtime";
import type { AssetHandle, AuraEXRTextureData, TextureDescriptorAsset } from "@aura3d/assets/browser";
import { beginAppLoadingItem, resolveAppRequest } from "../loading/appLoadingRequests.js";
import { assetEventScopeForApp, emitAppAssetError, emitAppAssetProgress, safeAssetError } from "../assetEvents.js";
import type { WebGPUDevice } from "@aura3d/rendering/webgpu";
import { tileableNoisePixels, type TileableNoiseOptions } from "./tileableNoise.js";
import { flakeNormals, type FlakeOptions } from "./flakeNormals.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { SharedTextureSource, sharedSourceOf } from "./sharedTextureSource.js";
import { textureMapping, textureMappingUV, type AuraTextureMapping, type AuraTextureMatrix } from "./textureMapping.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { loadNativeTexture, type AuraNativeTextureLoadOptions, type NativeTextureConversionLimits } from "./loadNativeTexture.js";
import { hdrFloatToHalf, loadHdrTextureData } from "../loadHdrTexture.js";
import { textureUtilBuilders } from "../textureUtils.js";
import type {
  AuraAssetRef,
  AuraTextureCanvasOptions,
  AuraTextureColorSpace,
  AuraTextureCompressedOptions,
  AuraTextureCubeOptions,
  AuraTextureDataArrayOptions,
  AuraTextureDataOptions,
  AuraTextureDepthOptions,
  AuraTextureLoadOptions,
  AuraTextureMagFilter,
  AuraTextureMinFilter,
  AuraTextureRef,
  AuraTextureVideoOptions,
  AuraTextureWrapMode
} from "./types.js";

/** Depth attachment formats accepted by `texture.depth()` (R187-455). */
export type AuraTextureDepthFormat =
  | "depth16"
  | "depth24"
  | "depth32f"
  | "depth24stencil8"
  | "depth24-stencil8"
  | "depth32fstencil8"
  | "depth32f-stencil8";

/** Hardware shadow comparison modes accepted by `texture.depth()` (both Three.js/GL and WebGPU spellings). */
export type AuraTextureDepthCompare =
  | "less"
  | "lequal"
  | "less-equal"
  | "greater"
  | "gequal"
  | "greater-equal"
  | "equal"
  | "notequal"
  | "not-equal"
  | "always"
  | "never";

export interface AuraTextureDepthExtendedOptions extends AuraTextureDepthOptions {
  /** Depth backing format (`depth16`, `depth24`, `depth32f`, `depth24stencil8` / `depth24-stencil8`, `depth32fstencil8` / `depth32f-stencil8`). Default `"depth24"`. */
  readonly format?: AuraTextureDepthFormat;
  /** Hardware depth-comparison function for shadow sampling (`sampler2DShadow` / `sampler_comparison`). */
  readonly compare?: AuraTextureDepthCompare;
  /** Alias for `compare` matching WebGPU/Three.js `DepthTexture.compareFunction`. */
  readonly compareFunction?: AuraTextureDepthCompare;
  readonly minFilter?: AuraTextureMinFilter;
  readonly magFilter?: AuraTextureMagFilter;
  readonly wrapS?: AuraTextureWrapMode;
  readonly wrapT?: AuraTextureWrapMode;
}

const DEPTH_FORMAT_MAP: Readonly<Record<AuraTextureDepthFormat, RenderTargetDepthFormat>> = {
  depth16: "depth16",
  depth24: "depth24",
  depth32f: "depth32f",
  depth24stencil8: "depth24-stencil8",
  "depth24-stencil8": "depth24-stencil8",
  depth32fstencil8: "depth32f-stencil8",
  "depth32f-stencil8": "depth32f-stencil8"
};

const DEPTH_COMPARE_MAP: Readonly<Record<AuraTextureDepthCompare, DepthCompareFunction>> = {
  less: "less",
  lequal: "less-equal",
  "less-equal": "less-equal",
  greater: "greater",
  gequal: "greater-equal",
  "greater-equal": "greater-equal",
  equal: "equal",
  notequal: "not-equal",
  "not-equal": "not-equal",
  always: "always",
  never: "never"
};

function normalizeDepthFormat(format: AuraTextureDepthFormat | undefined): RenderTargetDepthFormat {
  if (format === undefined) return "depth24";
  const mapped = DEPTH_FORMAT_MAP[format];
  if (!mapped) {
    throw new AuraRuntimeError("unsupported-texture", `Unsupported depth texture format "${String(format)}"; expected depth16, depth24, depth32f, depth24stencil8, or depth32fstencil8`);
  }
  return mapped;
}

function normalizeDepthCompare(compare: AuraTextureDepthCompare | undefined): DepthCompareFunction | undefined {
  if (compare === undefined) return undefined;
  const mapped = DEPTH_COMPARE_MAP[compare];
  if (!mapped) {
    throw new AuraRuntimeError("unsupported-texture", `Unsupported depth compare mode "${String(compare)}"`);
  }
  return mapped;
}

const CUBE_FACE_ORDER: readonly TextureCubeFace[] = ["px", "nx", "py", "ny", "pz", "nz"];

/** Raw, layer-contiguous RGBA volume pixels. Volume depth halves with each mip. */
export interface AuraTexture3DOptions {
  readonly wrapR?: AuraTextureWrapMode;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly format?: "rgba8" | "rgba16f" | "rgba32f" | "r32f" | import("@aura3d/rendering").ColorTextureFormat;
  readonly data?: TexturePixelData;
  readonly mipmaps?: readonly { readonly width: number; readonly height: number; readonly depth?: number; readonly data: TexturePixelData }[];
  readonly mipLevelCount?: number;
  readonly colorSpace?: AuraTextureColorSpace;
}

/** A device storage texture can also be sampled and copied after synchronization. */
export interface AuraTextureStorageOptions {
  readonly width: number;
  readonly height: number;
  readonly dimension?: "2d" | "2d-array" | "3d";
  /** Layer count for arrays, volume depth for 3D; omit for 2D. */
  readonly depth?: number;
  readonly format?: "rgba8" | "rgba16f" | "rgba32f" | "r32f";
  readonly mipLevelCount?: number;
}

export interface AuraTextureCompressedCubeOptions {
  readonly fallbackFaces?: readonly { readonly face: TextureCubeFace; readonly mipmaps: NonNullable<AuraTextureCompressedOptions["fallbackMipmaps"]> }[];
  readonly format: string;
  readonly colorSpace?: AuraTextureColorSpace;
  readonly faces: readonly { readonly face: TextureCubeFace; readonly mipmaps: readonly { readonly width: number; readonly height: number; readonly data: Uint8Array }[] }[];
}

/** Structural input accepted from `@aura3d/assets/importers` NativeImageAsset. */
export interface NativeImageTextureSource {
  readonly format: string;
  readonly width: number;
  readonly height: number;
  readonly colorSpace: "srgb" | "linear";
  readonly levels: readonly {
    readonly width: number;
    readonly height: number;
    readonly encoding: string;
    readonly data: Uint8Array | Uint16Array | Float32Array;
  }[];
  readonly cubeFaces?: readonly {
    readonly face: TextureCubeFace;
    readonly levels: NativeImageTextureSource["levels"];
  }[];
  /** Texture-array layer count: each level's `data` holds every layer back to back. Creates a 2d-array texture. */
  readonly layers?: number;
  /** Volume depth: each level's `data` holds its slices back to back (depth halves per mip). Creates a 3d texture. */
  readonly depth?: number;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly diagnostics: readonly string[];
}

/** Live video/canvas/image sources accepted by the source-based factories. */
type TextureImageSource = TexImageSource;

interface VideoLikeSource {
  readonly displayWidth?: number;
  readonly displayHeight?: number;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
  readonly width?: number;
  readonly height?: number;
  readonly readyState?: number;
  readonly currentTime?: number;
  requestVideoFrameCallback?(callback: VideoFrameRequestCallback): number;
  cancelVideoFrameCallback?(handle: number): void;
}

let nextTextureHandleId = 1;

import { auraTextureRefTexture, textureHandleBackings } from "../materials/textureBacking.js";
export { auraTextureRefBackingStatus, auraTextureRefTexture } from "../materials/textureBacking.js";

/**
 * ST-02: live handle for a user-created texture — three's `Texture` field
 * surface (`wrapS/T`, `repeat`, `offset`, `rotation`, `center`, filters,
 * `anisotropy`, `generateMipmaps`, `colorSpace`, `flipY`, `needsUpdate`,
 * `dispose`). `AuraTextureRef` (frozen, `nodes/types.ts`) is what material
 * texture slots and `AuraUniformValue` accept.
 *
 * Upload-facing fields (`colorSpace`, `flipY`, `generateMipmaps`,
 * `needsUpdate`) write through to the backing `Texture` and mark it dirty;
 * sampling/transform fields are compiled into the slot's sampler and
 * `AuraTextureTransform` by `resolveAuraTextureRef`.
 */
export class TextureHandle implements AuraTextureRef {
  readonly kind = "aura-texture-ref" as const;
  readonly id: string;
  wrapS: AuraTextureWrapMode = "clamp";
  wrapT: AuraTextureWrapMode = "clamp";
  wrapR: AuraTextureWrapMode = "clamp";
  repeat: readonly [number, number] = [1, 1];
  offset: readonly [number, number] = [0, 0];
  rotation = 0;
  center: readonly [number, number] = [0, 0];
  anisotropy = 1;
  minFilter: AuraTextureMinFilter = "linear-mipmap-linear";
  magFilter: AuraTextureMagFilter = "linear";

  /** The backing device texture — do not mutate it from user code. */
  readonly texture: Texture;
  /** Source and backend caveats for adapters that preserve imported assets. */
  readonly diagnostics: readonly string[];

  constructor(
    texture: Texture,
    defaults: {
      readonly wrapS?: AuraTextureWrapMode;
      readonly wrapT?: AuraTextureWrapMode;
      readonly wrapR?: AuraTextureWrapMode;
      readonly anisotropy?: number;
      readonly minFilter?: AuraTextureMinFilter;
      readonly magFilter?: AuraTextureMagFilter;
      readonly compare?: DepthCompareFunction;
      readonly diagnostics?: readonly string[];
    } = {}
  ) {
    this.texture = texture;
    this.diagnostics = Object.freeze([...(defaults.diagnostics ?? [])]);
    this.id = `texture-${nextTextureHandleId++}`;
    if (defaults.wrapS !== undefined) this.wrapS = defaults.wrapS;
    if (defaults.wrapT !== undefined) this.wrapT = defaults.wrapT;
    if (defaults.wrapR !== undefined) this.wrapR = defaults.wrapR;
    if (defaults.anisotropy !== undefined) this.anisotropy = defaults.anisotropy;
    if (defaults.compare !== undefined) this.depthCompare = defaults.compare;
    const integer = isIntegerTextureFormat(texture.format);
    this.minFilter = defaults.minFilter ?? (integer ? "nearest" : this.minFilter);
    this.magFilter = defaults.magFilter ?? (integer ? "nearest" : this.magFilter);
    textureHandleBackings.set(this, texture);
  }

  private uvChannel?: 0 | 1;
  private uvMatrix?: AuraTextureMatrix;
  private projection: AuraTextureMapping = { mode: "uv" };
  private depthCompare?: DepthCompareFunction;
  /** Hardware depth comparison mode (for `texture.depth({ compare })`), normalized to WebGPU compare spellings. */
  get compare(): DepthCompareFunction | undefined { return this.depthCompare; }
  set compare(value: AuraTextureDepthCompare | undefined) {
    this.depthCompare = normalizeDepthCompare(value);
  }
  /** Alias for `compare` matching Three.js `DepthTexture.compareFunction`. */
  get compareFunction(): DepthCompareFunction | undefined { return this.depthCompare; }
  set compareFunction(value: AuraTextureDepthCompare | undefined) {
    this.depthCompare = normalizeDepthCompare(value);
  }
  /** Backing depth attachment format for `texture.depth()`, or `undefined` for colour textures. */
  get depthFormat(): RenderTargetDepthFormat | undefined { return this.texture.depthAttachment?.format; }
  /** Build a rendering `Sampler` reflecting this handle's filtering, addressing, anisotropy, and depth comparison mode. */
  toSampler(): Sampler {
    const mapWrap = (mode: AuraTextureWrapMode): "clamp-to-edge" | "repeat" | "mirror-repeat" =>
      mode === "repeat" ? "repeat" : mode === "mirror" ? "mirror-repeat" : "clamp-to-edge";
    return new Sampler({
      addressU: mapWrap(this.wrapS),
      addressV: mapWrap(this.wrapT),
      addressW: mapWrap(this.wrapR),
      minFilter: this.minFilter,
      magFilter: this.magFilter,
      maxAnisotropy: Math.max(1, this.anisotropy),
      ...(this.depthCompare !== undefined ? { compare: this.depthCompare } : {})
    });
  }
  get channel(): 0 | 1 | undefined { return this.uvChannel; }
  set channel(value: 0 | 1 | undefined) {
    if (value !== undefined && value !== 0 && value !== 1) throw new RangeError("Texture channel must be 0 or 1");
    this.uvChannel = value;
  }
  get matrix(): AuraTextureMatrix | undefined { return this.uvMatrix; }
  set matrix(value: AuraTextureMatrix | undefined) {
    if (value && (value.length !== 9 || !value.every(Number.isFinite) || value[2] !== 0 || value[5] !== 0 || value[8] !== 1)) {
      throw new RangeError("Texture matrix must be a finite column-major affine mat3");
    }
    this.uvMatrix = value && Object.freeze([...value] as AuraTextureMatrix);
  }
  get mapping(): AuraTextureMapping { return this.projection; }
  set mapping(value: AuraTextureMapping) { this.projection = textureMapping(value); }
  get premultiplyAlpha(): boolean { return this.texture.premultiplyAlpha; }
  set premultiplyAlpha(value: boolean) {
    if (this.texture.premultiplyAlpha === value) return;
    if (typeof value !== "boolean" || this.texture.format !== "rgba8" || this.texture.dimension !== "2d" || this.texture.mipLevels.length) {
      throw new TypeError("premultiplyAlpha requires a single-level RGBA8 image");
    }
    this.texture.premultiplyAlpha = value;
    this.texture.recordContentChange();
  }

  get colorSpace(): AuraTextureColorSpace {
    return this.texture.colorSpace;
  }

  set colorSpace(value: AuraTextureColorSpace) {
    if (this.texture.colorSpace === value) return;
    this.texture.colorSpace = value;
    this.texture.markMetadataNeedsUpdate();
  }

  get flipY(): boolean {
    return this.texture.flipY;
  }

  set flipY(value: boolean) {
    if (this.texture.flipY === value) return;
    this.texture.flipY = value;
    this.texture.markMetadataNeedsUpdate();
  }

  get generateMipmaps(): boolean {
    return this.texture.generateMipmaps;
  }

  set generateMipmaps(value: boolean) {
    if (this.texture.generateMipmaps === value) return;
    this.texture.generateMipmaps = value;
    this.texture.markMetadataNeedsUpdate();
  }

  /**
   * ST-03: set after mutating pixels/source. Bumps the device revision
   * exactly once per dirty cycle; the device clears it once the revision
   * has been uploaded.
   */
  /** Shared views report the same content version even when upload metadata differs. */
  get sourceVersion(): number { return sharedSourceOf.get(this)?.version ?? this.texture.revision; }

  get needsUpdate(): boolean {
    return this.texture.needsUpdate;
  }

  set needsUpdate(value: boolean) {
    const source = sharedSourceOf.get(this);
    if (source && value) { source.update(); return; }
    if (value && !this.texture.disposed) refreshConvertedPixels.get(this)?.();
    this.texture.needsUpdate = value;
  }

  compressionInfo(device: object) { return this.texture.compressionInfo(device); }

  /** Replace a mip or a retained rectangle or box without regenerating other levels. */
  /** Replace a mip, layer range, face or retained region without regenerating other levels. */
  updateMip(level: number, data: TexturePixelData, options: TextureMipUpdateOptions = {}): void {
    if (sharedSourceOf.has(this)) throw new Error("Update a shared texture through its source");
    this.texture.updateMip(level, data, options);
    if (level === 0) refreshConvertedPixels.delete(this);
  }

  /** Replace nonadjacent array layers together. A failed batch changes no pixels. */
  updateLayers(layers: readonly { readonly layer: number; readonly data: TexturePixelData }[], level = 0): void {
    this.texture.updateLayers(layers, level);
  }

  /**
   * Replace the pixels of a data texture, or of one rectangle of it (three's
   * `updateRanges` / `renderer.copyTextureToTexture` for a CPU source).
   * Both backends upload retained 2D patches independently. `data` holds
   * `region.width * region.height` texels in the texture's format, rows
   * bottom-to-top like the texture itself; without a region it holds the whole
   * texture. `region.layer` selects the first layer of a `texture.dataArray`
   * texture; a 3D texture takes `{ x, y, z, width, height, depth }`. The
   * texture must be a `texture.data`, `texture.dataArray` or `texture.data3d`
   * texture without authored mip levels; canvas, video, compressed and cube
   * textures throw.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const heat = texture.data({ width: 256, height: 256, format: "r8", expand: false, data: new Uint8Array(256 * 256) });
   * // Later: one 16 x 16 tile changed. Both devices upload only those 256 bytes.
   * heat.update(new Uint8Array(16 * 16).fill(255), { x: 32, y: 64, width: 16, height: 16 });
   * ```
   */
  update(data: TexturePixelData, region?: TextureUpdateRegion | NonNullable<TextureMipUpdateOptions["region"]>): void {
    try {
      const source = sharedSourceOf.get(this);
      if (source) {
        if (region || !(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) throw new Error("Shared updates require complete RGBA8 data");
        return source.update(data);
      }
      // Preserve the legacy multi-layer form of update(). Single-plane data
      // rectangles can use the same per-device history as explicit mip edits.
      const backing = this.texture;
      const planeBytes = region && region.width * region.height * (textureFormatInfo(backing.format)?.bytesPerPixel ?? 0);
      if (region && !("z" in region) && !("depth" in region) && backing.mipLevels.length === 0
        && !backing.generateMipmaps && !backing.source
        && (backing.dimension === "2d" || (backing.dimension === "2d-array" && planeBytes === data.byteLength))
        && backing.getMipLevel(0)) {
        backing.updateMip(0, data, { region });
        backing.pendingUpdateRegion = { ...region };
      } else {
        backing.update(data, region);
      }
      refreshConvertedPixels.delete(this);
    } catch (error) {
      throw new AuraRuntimeError("unsupported-texture", `texture update: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  dispose(): void {
    refreshConvertedPixels.delete(this);
    this.texture.dispose();
  }
}

type FrameOwnership = "borrow" | "close";

export interface VideoFrameOptions {
  readonly frame: VideoFrame;
  /** Close transferred frames after successful upload, replacement or disposal. */
  readonly ownership?: FrameOwnership;
  readonly flipY?: boolean;
}

/** Canvas 2D draws in display orientation, including the visible crop, rotation
 * and reflection, converting YUV and wide-gamut frames into an sRGB snapshot.
 * Retain that snapshot for uploads on additional devices and after loss. */
export class VideoFrameTextureHandle extends TextureHandle {
  private pending?: VideoFrame;
  private readonly ownership: FrameOwnership;
  private frameTimestamp = 0;

  constructor({ frame, ownership = "borrow", flipY = true }: VideoFrameOptions) {
    const { width, height } = imageSourceDimensions(frame);
    const source = createReadbackCanvas(width, height);
    super(new Texture({ width, height, source, dynamic: true, flipY, colorSpace: "srgb",
      generateMipmaps: false, label: "texture.videoFrame" }), { minFilter: "linear" });
    this.ownership = ownership;
    this.texture.onDispose(() => this.release());
    this.texture.onSourceUploaded = () => this.release();
    this.setFrame(frame);
  }

  get timestamp(): number { return this.frameTimestamp; }
  get displayWidth(): number { return (this.texture.source as OffscreenCanvas | null)?.width ?? 0; }
  get displayHeight(): number { return (this.texture.source as OffscreenCanvas | null)?.height ?? 0; }

  private release(): void {
    const frame = this.pending;
    this.pending = undefined;
    frame?.close();
  }

  setFrame(frame: VideoFrame, ownership: FrameOwnership = this.ownership): void {
    const canvas = this.texture.source as HTMLCanvasElement | OffscreenCanvas | null;
    if (!canvas || !Number.isFinite(frame.timestamp) || (ownership !== "borrow" && ownership !== "close") ||
        typeof frame.close !== "function" || this.pending === frame) {
      throw new AuraRuntimeError("unsupported-texture", "texture.videoFrame requires a live texture and a new valid frame with borrow or close ownership");
    }
    const { width, height } = imageSourceDimensions(frame);
    const context = canvas.getContext("2d", { colorSpace: "srgb" }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) throw new AuraRuntimeError("unsupported-texture", "texture.videoFrame requires Canvas 2D");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.globalCompositeOperation = "copy";
    context.drawImage(frame, 0, 0, width, height);
    this.release();
    if (ownership === "close") this.pending = frame;
    this.frameTimestamp = frame.timestamp;
    this.texture.recordContentChange();
  }
}

/** The caller supplies a direct child of an HTML-in-canvas layout subtree.
 * Rendering never reparents application DOM or replaces an existing onpaint. */
function elementTexture({ element, flipY = true }: { element: HTMLElement; flipY?: boolean }): TextureHandle {
  const canvas = element.parentElement as (HTMLCanvasElement & { requestPaint?: () => void }) | null;
  const context = canvas?.getContext?.("2d") as (CanvasRenderingContext2D & {
    drawElementImage?: (element: HTMLElement, x: number, y: number, width: number, height: number) => void;
  }) | null;
  if (!canvas || !canvas.hasAttribute("layoutsubtree") || !canvas.isConnected ||
      typeof canvas.requestPaint !== "function" || typeof context?.drawElementImage !== "function") {
    throw new AuraRuntimeError("unsupported-texture", "texture.element needs a connected canvas[layoutsubtree] parent with requestPaint and drawElementImage");
  }
  const { width, height } = imageSourceDimensions(canvas);
  const backing = new Texture({ width, height, source: canvas, flipY, dynamic: true,
    generateMipmaps: false, colorSpace: "srgb", label: "texture.element" });
  const detached = () => {
    if (element.parentElement !== canvas || !canvas.isConnected) backing.dispose();
  };
  const paint = () => {
    detached();
    if (backing.disposed) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawElementImage!(element, 0, 0, canvas.width, canvas.height);
    backing.recordContentChange();
  };
  const observer = new MutationObserver(detached);
  backing.onDispose(() => {
    observer.disconnect();
    canvas.removeEventListener("paint", paint);
  });
  try {
    observer.observe(canvas.ownerDocument, { childList: true, subtree: true });
    canvas.addEventListener("paint", paint);
    canvas.requestPaint();
  } catch (error) {
    backing.dispose();
    throw error;
  }
  return new TextureHandle(backing, { minFilter: "linear" });
}

function requirePositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new AuraRuntimeError("unsupported-texture", `texture.${label} must be a positive integer (got ${value})`);
  }
}

function imageSourceDimensions(source: object): { readonly width: number; readonly height: number } {
  const candidate = source as VideoLikeSource;
  const width = candidate.videoWidth ?? candidate.displayWidth ?? candidate.width;
  const height = candidate.videoHeight ?? candidate.displayHeight ?? candidate.height;
  requirePositiveInteger(typeof width === "number" ? width : 0, "canvas/video width");
  requirePositiveInteger(typeof height === "number" ? height : 0, "canvas/video height");
  return { width: width as number, height: height as number };
}

/**
 * Expand single- and three-channel u8 data into the RGBA8 the device supports
 * (three's R8Format/LuminanceFormat read as the luminance triple; RGBFormat
 * gains an opaque alpha).
 */
function expandToRgba8(data: Uint8Array | Uint8ClampedArray, channels: 1 | 3, width: number, height: number): Uint8Array {
  const pixelCount = width * height;
  const out = new Uint8Array(pixelCount * 4);
  if (channels === 1) {
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const value = data[pixel] ?? 0;
      const base = pixel * 4;
      out[base] = value;
      out[base + 1] = value;
      out[base + 2] = value;
      out[base + 3] = 255;
    }
  } else {
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const base = pixel * 4;
      const src = pixel * 3;
      out[base] = data[src] ?? 0;
      out[base + 1] = data[src + 1] ?? 0;
      out[base + 2] = data[src + 2] ?? 0;
      out[base + 3] = 255;
    }
  }
  return out;
}

const refreshConvertedPixels = new WeakMap<TextureHandle, () => void>();

function normalizeDataTexture(options: AuraTextureDataOptions): { readonly width: number; readonly height: number; readonly data: TexturePixelData; readonly format: TextureFormat } {
  requirePositiveInteger(options.width, "data width");
  requirePositiveInteger(options.height, "data height");
  const format = options.format ?? "rgba8";
  if (format === "depth24") {
    throw new AuraRuntimeError(
      "unsupported-texture",
      "texture.data does not carry depth24 pixel data — use texture.depth({width,height}) for depth attachments"
    );
  }
  if (options.expand !== undefined && (typeof options.expand !== "boolean" || (format !== "r8" && !(format === "rgb8" && options.expand)))) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data expand conflicts with ${format}`);
  }
  if (options.bytesPerRow !== undefined) {
    const stride = options.bytesPerRow;
    const row = options.width * (format === "rgb8" ? 3 : textureFormatInfo(format)?.bytesPerPixel ?? 0);
    const input = options.data;
    const minimum = stride * (options.height - 1) + row;
    if (!row || !Number.isSafeInteger(stride) || stride < row || stride % input.BYTES_PER_ELEMENT
      || !Number.isSafeInteger(minimum) || (input.byteLength !== minimum && input.byteLength !== stride * options.height)) {
      throw new AuraRuntimeError("unsupported-texture", "texture.data bytesPerRow must fit each aligned source row and match the buffer length");
    }
    if (stride !== row) {
      const packed = input.slice(0, row * options.height / input.BYTES_PER_ELEMENT);
      const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      const output = new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength);
      for (let y = 0; y < options.height; y++) output.set(bytes.subarray(y * stride, y * stride + row), y * row);
      options = { ...options, data: packed };
    }
  }
  // A format of the engine's colour table is stored on the GPU as written. `r8` keeps its
  // long-standing expansion to RGBA8 unless the caller passes `expand: false`.
  const native = format !== "rgba8" && format !== "rgba16f" && format !== "rgba32f" && (format !== "r8" || options.expand === false)
    ? textureFormatInfo(format) : undefined;
  if (native) {
    requireFormatData("texture.data", native, options.data, options.width * options.height);
    return { width: options.width, height: options.height, data: options.data as TexturePixelData, format: native.format };
  }
  if (format === "rgb8" || format === "r8") {
    if (!(options.data instanceof Uint8Array) && !(options.data instanceof Uint8ClampedArray)) {
      throw new AuraRuntimeError("unsupported-texture", `texture.data ${format} requires 8-bit data`);
    }
    const channels = format === "r8" ? 1 : 3;
    const expected = options.width * options.height * channels;
    if (options.data.byteLength !== expected) {
      throw new AuraRuntimeError("unsupported-texture", `texture.data ${format} requires exactly ${expected} bytes for ${options.width}x${options.height}`);
    }
    return { width: options.width, height: options.height, data: expandToRgba8(options.data, channels, options.width, options.height), format: "rgba8" };
  }
  let data: TexturePixelData;
  if (!(options.data instanceof Uint32Array) && !(options.data instanceof Uint8Array) && !(options.data instanceof Uint8ClampedArray)
    && !(options.data instanceof Uint16Array) && !(options.data instanceof Float32Array)) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data ${format} does not accept signed integer data`);
  }
  if (options.data instanceof Uint32Array) {
    // Packed RGBA words — reinterpret the bytes (three accepts Uint32Array
    // for packed formats; RGBA8 keeps the byte content verbatim).
    data = new Uint8Array(options.data.buffer, options.data.byteOffset, options.data.byteLength);
  } else {
    data = options.data;
  }
  const expectedBytes: Record<string, number | undefined> = {
    rgba8: options.width * options.height * 4,
    rgba16f: options.width * options.height * 8,
    rgba32f: options.width * options.height * 16
  };
  const requiredFormat: Record<string, string | undefined> = {
    rgba8: "Uint8Array/Uint8ClampedArray",
    rgba16f: "Uint16Array half floats",
    rgba32f: "Float32Array"
  };
  const expected = expectedBytes[format];
  if (expected === undefined) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data format "${format}" is not a supported pixel format`);
  }
  if (data.byteLength !== expected) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data ${format} requires exactly ${expected} bytes for ${options.width}x${options.height} (got ${data.byteLength})`);
  }
  if (format === "rgba16f" && !(data instanceof Uint16Array)) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data rgba16f requires ${requiredFormat[format]}`);
  }
  if (format === "rgba32f" && !(data instanceof Float32Array)) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data rgba32f requires ${requiredFormat[format]}`);
  }
  if (format === "rgba8" && !(data instanceof Uint8Array) && !(data instanceof Uint8ClampedArray)) {
    throw new AuraRuntimeError("unsupported-texture", `texture.data rgba8 requires ${requiredFormat[format]}`);
  }
  return { width: options.width, height: options.height, data, format: format as TextureFormat };
}

/** Typed array class and byte length a colour-table format requires for `texels` texels. */
function requireFormatData(label: string, info: TextureFormatInfo, data: ArrayBufferView, texels: number): void {
  if (!isTextureFormatData(info.format, data)) {
    const wanted = info.array === "uint8" ? "Uint8Array/Uint8ClampedArray" : info.array === "uint16" ? (info.kind === "float" ? "Uint16Array half floats" : "Uint16Array")
      : info.array === "uint32" ? (info.packed ? "Uint32Array packed words" : "Uint32Array") : info.array === "float32" ? "Float32Array"
      : info.array === "int8" ? "Int8Array" : info.array === "int16" ? "Int16Array" : "Int32Array";
    throw new AuraRuntimeError("unsupported-texture", `${label} ${info.format} requires ${wanted}`);
  }
  const expected = texels * info.bytesPerPixel;
  if (data.byteLength !== expected) {
    throw new AuraRuntimeError("unsupported-texture", `${label} ${info.format} requires exactly ${expected} bytes (got ${data.byteLength})`);
  }
}

/** Consume the latest presented frame once across all devices sharing the source. */
function attachVideoSourcePolling(texture: Texture): void {
  let pendingFrame = false;
  let callback: number | undefined;
  let lastTime: number | undefined;
  let ready = false;

  const subscribe = (): void => {
    const source = texture.source as VideoLikeSource | null;
    if (texture.disposed || !source?.requestVideoFrameCallback || !source.cancelVideoFrameCallback) return;
    try {
      callback = source.requestVideoFrameCallback(() => {
        callback = undefined;
        if (texture.disposed) return;
        // Several frames may arrive between renders. Only the last is still available.
        pendingFrame = true;
        subscribe();
      });
    } catch {
      // A media wrapper can expose the method without supporting subscriptions.
      callback = undefined;
    }
  };
  subscribe();
  texture.onDispose(() => {
    if (callback !== undefined) (texture.source as VideoLikeSource | null)?.cancelVideoFrameCallback?.(callback);
    callback = undefined;
  });
  texture.pollContentRevision = () => {
    const source = texture.source as VideoLikeSource | null;
    if (texture.disposed || !source) return;
    if ((source.readyState ?? 4) < 2) {
      ready = false;
      return;
    }
    if (callback !== undefined) {
      if (!pendingFrame) return;
    } else {
      const time = source.currentTime;
      if (!pendingFrame && ready && Object.is(lastTime, time)) return;
      lastTime = time;
      ready = true;
    }
    pendingFrame = false;
    texture.recordContentChange();
  };
}

const COMPRESSED_FORMAT_ALIASES: Readonly<Record<string, TextureCompressedFormat>> = {
  "bc1-rgb-unorm": "bc1-rgb-unorm",
  "bc1-rgb": "bc1-rgb-unorm",
  "bc1-rgba-unorm": "bc1-rgba-unorm",
  bc1: "bc1-rgba-unorm",
  bc2: "bc2-rgba-unorm",
  dxt3: "bc2-rgba-unorm",
  dxt1: "bc1-rgba-unorm",
  "bc3-rgba-unorm": "bc3-rgba-unorm",
  bc3: "bc3-rgba-unorm",
  dxt5: "bc3-rgba-unorm",
  "bc7-rgba-unorm": "bc7-rgba-unorm",
  bc7: "bc7-rgba-unorm",
  "etc2-rgba8unorm": "etc2-rgba8unorm",
  "etc2-rgb8unorm": "etc2-rgb8unorm",
  etc2: "etc2-rgba8unorm",
  "astc-4x4-rgba-unorm": "astc-4x4-rgba-unorm",
  astc: "astc-4x4-rgba-unorm",
  astc4x4: "astc-4x4-rgba-unorm"
};

function normalizeCompressedFormat(format: string): TextureCompressedFormat {
  const normalized = COMPRESSED_FORMAT_ALIASES[format.toLowerCase()] ?? (isCompressedTextureFormat(format as TextureFormat) ? format as TextureCompressedFormat : undefined);
  if (!normalized) {
    throw new AuraRuntimeError(
      "unsupported-texture",
      `texture.compressed format "${format}" is not a supported compressed texture format (bc1/bc3/bc7/etc2/astc-4x4)`
    );
  }
  return normalized;
}

interface CubeFacePixels {
  readonly width: number;
  readonly height: number;
  readonly data: TexturePixelData;
  readonly format: TextureFormat;
}

function normalizeCubeFacePixels(face: unknown, faceIndex: number): CubeFacePixels {
  if (face && typeof face === "object" && !(face instanceof ArrayBuffer) && !ArrayBuffer.isView(face)) {
    const descriptor = face as { readonly width?: unknown; readonly height?: unknown; readonly data?: unknown; readonly format?: unknown };
    if (descriptor.data !== undefined) {
      const data = descriptor.data;
      if (!ArrayBuffer.isView(data)) {
        throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} data must be a typed pixel array`);
      }
      if (typeof descriptor.width !== "number" || typeof descriptor.height !== "number") {
        throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} requires explicit width and height`);
      }
      const format = (typeof descriptor.format === "string" ? descriptor.format : undefined) as TextureFormat | undefined;
      return { width: descriptor.width, height: descriptor.height, data: data as TexturePixelData, format: format ?? (data instanceof Float32Array ? "rgba32f" : data instanceof Uint16Array ? "rgba16f" : "rgba8") };
    }
    // Image sources (canvas/image/bitmap): read back through a 2d canvas.
    const dims = imageSourceDimensions(face);
    const canvas = createReadbackCanvas(dims.width, dims.height);
    const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) {
      throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} could not get a 2d context for pixel readback`);
    }
    context.drawImage(face as CanvasImageSource, 0, 0, dims.width, dims.height);
    const pixels = context.getImageData(0, 0, dims.width, dims.height);
    return { width: dims.width, height: dims.height, data: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength), format: "rgba8" };
  }
  if (ArrayBuffer.isView(face)) {
    // Bare typed array — infer a square rgba8 face (or float formats).
    const data = face as TexturePixelData;
    const bytesPerTexel = data instanceof Uint16Array ? 8 : data instanceof Float32Array ? 16 : 4;
    if (data.byteLength % bytesPerTexel !== 0) {
      throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} byte length ${data.byteLength} is not a multiple of ${bytesPerTexel}`);
    }
    const texels = data.byteLength / bytesPerTexel;
    const side = Math.round(Math.sqrt(texels));
    if (side * side !== texels) {
      throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} (${texels} texels) is not square; pass {width,height,data}`);
    }
    return { width: side, height: side, data, format: data instanceof Uint16Array ? "rgba16f" : data instanceof Float32Array ? "rgba32f" : "rgba8" };
  }
  throw new AuraRuntimeError("unsupported-texture", `texture.cube face ${faceIndex} must be a typed pixel array, {width,height,data} or an image source`);
}

function createReadbackCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  const offscreen = (globalThis as { OffscreenCanvas?: typeof OffscreenCanvas }).OffscreenCanvas;
  if (offscreen) return new offscreen(width, height);
  if (typeof document === "undefined") {
    throw new AuraRuntimeError("unsupported-texture", "Texture image sources require a DOM or OffscreenCanvas");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function orientHdrRows(data: Uint16Array | Float32Array, width: number, height: number, flipY = false) {
  if (!flipY || height < 2) return data;
  const stride = width * 4;
  const row = data.slice(0, stride);
  for (let top = 0, bottom = (height - 1) * stride; top < bottom; top += stride, bottom -= stride) {
    row.set(data.subarray(top, top + stride));
    data.copyWithin(top, bottom, bottom + stride);
    data.set(row, bottom);
  }
  return data;
}

/**
 * AD-03: EXR output may carry 1 or 2 channels; device textures are RGBA —
 * replicate luminance into RGB (alpha stays 1) like three's `shouldExpand`.
 */
function expandExrChannels(decoded: AuraEXRTextureData): Uint16Array | Float32Array {
  const pixelCount = decoded.width * decoded.height;
  const src = decoded.data;
  if (decoded.data instanceof Float32Array) {
    const out = new Float32Array(pixelCount * 4);
    for (let p = 0; p < pixelCount; p += 1) {
      const v = decoded.channels === 1 ? src[p]! : src[p * 2]!;
      out[p * 4] = v;
      out[p * 4 + 1] = decoded.channels === 1 ? v : src[p * 2 + 1]!;
      out[p * 4 + 2] = decoded.channels === 1 ? v : 0;
      out[p * 4 + 3] = 1;
    }
    return out;
  }
  const half1 = 0x3c00;
  const out = new Uint16Array(pixelCount * 4);
  for (let p = 0; p < pixelCount; p += 1) {
    const v = decoded.channels === 1 ? src[p]! : src[p * 2]!;
    out[p * 4] = v;
    out[p * 4 + 1] = decoded.channels === 1 ? v : src[p * 2 + 1]!;
    out[p * 4 + 2] = decoded.channels === 1 ? v : 0;
    out[p * 4 + 3] = half1;
  }
  return out;
}

// Limit the source plus the temporary and retained snapshots created here.
// NativeImageAsset is public and can also be constructed without its loader.
const NATIVE_IMAGE_TEXTURE_MAX_WORKING_BYTES = 256 * 1024 * 1024;
const NATIVE_IMAGE_TEXTURE_MAX_PIXELS = 32 * 1024 * 1024;

function nativeImageError(message: string): never {
  throw new AuraRuntimeError("unsupported-texture", `texture.fromNativeImage: ${message}`);
}

/** Decode S3TC RGB DXT1 to opaque RGBA8 without changing its color encoding.
 * https://registry.khronos.org/OpenGL/extensions/EXT/EXT_texture_compression_s3tc.txt
 */
function decodeOpaqueBc1(data: Uint8Array, width: number, height: number): Uint8Array {
  const result = new Uint8Array(width * height * 4);
  const blocksWide = Math.ceil(width / 4);
  const blocksHigh = Math.ceil(height / 4);
  const rgb565 = (value: number): readonly [number, number, number] => [
    Math.round(((value >>> 11) & 31) * 255 / 31),
    Math.round(((value >>> 5) & 63) * 255 / 63),
    Math.round((value & 31) * 255 / 31)
  ];
  for (let by = 0; by < blocksHigh; by += 1) for (let bx = 0; bx < blocksWide; bx += 1) {
    const base = (by * blocksWide + bx) * 8;
    const c0 = data[base]! | data[base + 1]! << 8;
    const c1 = data[base + 2]! | data[base + 3]! << 8;
    const a = rgb565(c0), b = rgb565(c1);
    const palette: readonly (readonly number[])[] = [a, b,
      a.map((channel, i) => Math.floor((c0 > c1 ? 2 * channel + b[i]! : channel + b[i]!) / (c0 > c1 ? 3 : 2))),
      c0 > c1 ? a.map((channel, i) => Math.floor((channel + 2 * b[i]!) / 3)) : [0, 0, 0]
    ];
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) {
      const px = bx * 4 + x, py = by * 4 + y;
      if (px >= width || py >= height) continue;
      const pixel = y * 4 + x;
      const selector = (data[base + 4 + (pixel >>> 2)]! >>> ((pixel & 3) * 2)) & 3;
      const color = palette[selector]!;
      const dest = (py * width + px) * 4;
      result[dest] = color[0]!;
      result[dest + 1] = color[1]!;
      result[dest + 2] = color[2]!;
      result[dest + 3] = 255;
    }
  }
  return result;
}

function nativeImageTransform(metadata: Readonly<Record<string, unknown>>): { repeat: readonly [number, number]; offset: readonly [number, number] } {
  if (metadata.uvTransform === undefined) return { repeat: [1, 1], offset: [0, 0] };
  const transform = metadata.uvTransform;
  if (!transform || typeof transform !== "object") nativeImageError("invalid UV orientation metadata");
  const { scale, offset } = transform as { scale?: unknown; offset?: unknown };
  if (!Array.isArray(scale) || !Array.isArray(offset) || scale.length !== 2 || offset.length !== 2
    || ![...scale, ...offset].every((value) => typeof value === "number" && Number.isFinite(value))) {
    nativeImageError("invalid UV orientation metadata");
  }
  return { repeat: [scale[0], scale[1]], offset: [offset[0], offset[1]] };
}

/** The importer expands supported PVR UNORM16 layouts into RGBA order. */
function isPvrUnorm16PixelFormat(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((item) => Number.isSafeInteger(item) && item >= 0 && item <= 0xffffffff)) return false;
  const [channels, bits] = value as [number, number];
  const widths = Array.from({ length: 4 }, (_, i) => (bits >>> (8 * i)) & 255);
  const count = widths.filter((width) => width !== 0).length;
  if (count < 1 || widths.slice(0, count).some((width) => width !== 16) || widths.slice(count).some(Boolean)) return false;
  const names = Array.from({ length: count }, (_, i) => String.fromCharCode((channels >>> (8 * i)) & 255));
  return names.every((name) => "rgba".includes(name)) && new Set(names).size === names.length;
}

function textureFromNativeImage(asset: NativeImageTextureSource, limits?: NativeTextureConversionLimits): TextureHandle {
  if (!asset || typeof asset !== "object" || !asset.metadata || typeof asset.metadata !== "object" || !Array.isArray(asset.diagnostics) || !asset.diagnostics.every((entry) => typeof entry === "string")) nativeImageError("an image asset with metadata and diagnostics is required");
  requirePositiveInteger(asset.width, "native image width");
  requirePositiveInteger(asset.height, "native image height");
  if (!Number.isSafeInteger(asset.width) || !Number.isSafeInteger(asset.height) || asset.width * asset.height > NATIVE_IMAGE_TEXTURE_MAX_PIXELS) nativeImageError("dimensions exceed the pixel limit");
  if (asset.colorSpace !== "linear" && asset.colorSpace !== "srgb") nativeImageError("invalid color space");
  if (!Array.isArray(asset.levels) || asset.levels.length < 1 || asset.levels.length > Math.floor(Math.log2(Math.max(asset.width, asset.height))) + 1) nativeImageError("invalid mip count");

  const mipCount = asset.levels.length;
  const cube = asset.cubeFaces;
  const layers = asset.layers ?? 1, volumeDepth = asset.depth ?? 1;
  if (!Number.isSafeInteger(layers) || layers < 1 || layers > 2048 || !Number.isSafeInteger(volumeDepth) || volumeDepth < 1 || volumeDepth > 2048
    || (layers > 1 && volumeDepth > 1) || ((layers > 1 || volumeDepth > 1) && cube !== undefined)) nativeImageError("invalid array layers or volume depth");
  const planesAt = (mip: number): number => volumeDepth > 1 ? Math.max(1, Math.floor(volumeDepth / 2 ** mip)) : layers;
  if (cube !== undefined && (!Array.isArray(cube) || cube.length !== 6 || asset.width !== asset.height
    || CUBE_FACE_ORDER.some((face, i) => cube[i]?.face !== face || !Array.isArray(cube[i]?.levels) || cube[i]!.levels.length !== mipCount))) {
    nativeImageError("expected six ordered square cube faces with matching mip counts");
  }
  const sourceLevels = cube ? cube.flatMap((entry) => entry.levels) : asset.levels;
  const metadata = asset.metadata;
  const pixelFormat = metadata.pixelFormat;
  if (asset.format === "pvr") {
    if (metadata.flags !== undefined && (!Number.isSafeInteger(metadata.flags) || (metadata.flags as number) < 0 || (metadata.flags as number) > 0xffffffff)) nativeImageError("invalid PVR flags");
    if (pixelFormat !== undefined && (!Array.isArray(pixelFormat) || pixelFormat.length !== 2 || !pixelFormat.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff))) nativeImageError("invalid PVR pixel format");
    if (metadata.metadata !== undefined && !(metadata.metadata instanceof Uint8Array)) nativeImageError("invalid PVR orientation metadata");
    // The importer interprets PVR metadata (orientation, face order) and clears the raw bytes; raw bytes left here
    // come from a caller-built asset whose orientation was never applied.
    if (metadata.metadata instanceof Uint8Array && metadata.metadata.length > 0) nativeImageError("PVR metadata orientation has not been interpreted; normalize it before texture creation");
  }
  // PVR's existing importer recognizes both the premultiplied flag and the
  // DXT2/DXT4 pixel-format identifiers. Other formats retain their rejection.
  const pvrPremultiplied = asset.format === "pvr" && ((typeof metadata.flags === "number" && (metadata.flags & 2) !== 0)
    || (Array.isArray(pixelFormat) && pixelFormat[1] === 0 && (pixelFormat[0] === 8 || pixelFormat[0] === 10)));
  const tgaPremultiplied = asset.format === "tga" && metadata.attributeType === 4;
  if (!tgaPremultiplied && (metadata.attributeType === 4 || (metadata.alphaMode === "premultiplied" && !pvrPremultiplied))) nativeImageError("premultiplied pixels require an explicit straight-alpha conversion before texture creation");
  if (pvrPremultiplied && metadata.alphaMode !== undefined && metadata.alphaMode !== "premultiplied") nativeImageError("conflicting PVR premultiplied alpha metadata");
  if (metadata.alphaMode === "custom" || metadata.attributeType === 2) nativeImageError("application-defined alpha must be resolved before texture creation");
  const opaque = metadata.alphaMode === "opaque";
  const encoding = sourceLevels[0]?.encoding;
  if (typeof encoding !== "string") nativeImageError("the first mip requires an encoding");
  const pvrUnorm16 = asset.format === "pvr" && encoding === "rgba16";
  if (pvrUnorm16 && (metadata.channelType !== 4 || !isPvrUnorm16PixelFormat(pixelFormat))) nativeImageError("PVR RGBA16 requires unsigned-normalized 16-bit source channels");
  const unorm16 = pvrUnorm16 || (asset.format === "tiff" && metadata.bitsPerSample === 16 && encoding === "rgba16");
  const convertedLimit = limits?.maxDecodedBytes ?? NATIVE_IMAGE_TEXTURE_MAX_WORKING_BYTES;
  if (!Number.isSafeInteger(convertedLimit) || convertedLimit < 1 || convertedLimit > NATIVE_IMAGE_TEXTURE_MAX_WORKING_BYTES) nativeImageError("invalid converted pixel byte limit");
  const formats: Readonly<Record<string, TextureFormat>> = {
    rgba8: "rgba8", rgba16f: "rgba16f", rgba32f: "rgba32f", "bc1-rgb": "bc1-rgb-unorm", bc1: "bc1-rgba-unorm",
    bc2: "bc2-rgba-unorm", bc3: "bc3-rgba-unorm",
    // ETC1 is a subset of ETC2 RGB8 (same block layout and decode), so it uploads as etc2-rgb8unorm.
    etc1: "etc2-rgb8unorm", "etc2-rgb": "etc2-rgb8unorm", "etc2-rgba": "etc2-rgba8unorm",
    "pvrtc1-2-rgb": "pvrtc-2bpp-rgb-unorm", "pvrtc1-2-rgba": "pvrtc-2bpp-rgba-unorm",
    "pvrtc1-4-rgb": "pvrtc-4bpp-rgb-unorm", "pvrtc1-4-rgba": "pvrtc-4bpp-rgba-unorm"
  };
  let format = unorm16 ? "rgba32f" as const : isCompressedTextureFormat(encoding) ? encoding : formats[encoding];
  if (!format) nativeImageError(`encoding ${encoding} is not uploadable; request an RGBA8 decode or provide a transcoder`);
  if (opaque && encoding === "bc1") format = "bc1-rgb-unorm";
  else if (opaque && isCompressedTextureFormat(format) && format !== "bc1-rgb-unorm") nativeImageError("opaque alpha for this compressed format requires an RGBA8 decode");
  if (format === "rgba32f" && asset.colorSpace !== "linear" && !unorm16) nativeImageError("RGBA32F uploads require linear color space");
  if (format === "rgba16f" && asset.colorSpace !== "linear") nativeImageError("RGBA16F uploads require linear color space");
  const orientation = nativeImageTransform(metadata);
  let sourceBytes = 0, fallbackBytes = 0, convertedBytes = 0;
  for (const [index, level] of sourceLevels.entries()) {
    const width = Math.max(1, Math.floor(asset.width / 2 ** (index % mipCount)));
    const height = Math.max(1, Math.floor(asset.height / 2 ** (index % mipCount)));
    if (!level || level.width !== width || level.height !== height || level.encoding !== encoding) nativeImageError(`mip ${index} has inconsistent dimensions or encoding`);
    const planes = planesAt(index % mipCount);
    if (volumeDepth > 1 && isCompressedTextureFormat(format)) nativeImageError("compressed volume textures require an RGBA decode");
    const expected = planes * (unorm16 || format === "rgba16f" ? width * height * 8 : isCompressedTextureFormat(format)
      ? compressedTextureByteLength(width, height, format)
      : width * height * (format === "rgba32f" ? 16 : 4));
    if ((unorm16 || format === "rgba16f" ? !(level.data instanceof Uint16Array) : format === "rgba32f" ? !(level.data instanceof Float32Array) : !(level.data instanceof Uint8Array)) || level.data.byteLength !== expected) nativeImageError(`mip ${index} has invalid pixel or block bytes`);
    if (format === "rgba16f" && level.data.some((value: number) => (value & 0x7c00) === 0x7c00)) nativeImageError(`mip ${index} contains non-finite half floats`);
    sourceBytes += expected;
    if (unorm16) convertedBytes += planes * width * height * 16;
    if (format === "bc1-rgb-unorm" || (level as { fallback?: unknown }).fallback) fallbackBytes += planes * width * height * 4;
    const retainedBytes = (unorm16 ? convertedBytes : sourceBytes) + fallbackBytes;
    if (retainedBytes > convertedLimit) nativeImageError(unorm16
      ? "converted mip pixels exceed the decoded-byte limit"
      : "retained mip pixels and decoded fallback exceed the decoded-byte limit");
    if (3 * (sourceBytes + fallbackBytes + convertedBytes) > NATIVE_IMAGE_TEXTURE_MAX_WORKING_BYTES) nativeImageError("mip snapshots and decoded fallback exceed the allocation limit");
    if (level.data instanceof Float32Array && level.data.some((value: number) => !Number.isFinite(value))) nativeImageError(`mip ${index} contains non-finite pixels`);
  }
  // A premultiplied pixel with full alpha is already straight. For transparent
  // linear RGBA8, validate every mip before allocating a conversion snapshot.
  // Non-opaque sRGB/16-bit and compressed uploads need additional contracts.
  const straighten = sourceLevels.map(() => false);
  if (tgaPremultiplied) {
    if (encoding !== "rgba8") nativeImageError("premultiplied TGA requires RGBA8");
    straighten.fill(true);
  }
  if (pvrPremultiplied) {
    if (encoding !== "rgba8" && !unorm16) nativeImageError("premultiplied PVR compressed pixels require an RGBA8 decode");
    // Premultiplied PVR stores colour * alpha in the stored (encoded) values for both linear and sRGB data and for
    // 8- and 16-bit channels; dividing the stored values by alpha recovers straight alpha in every case.
    for (const [index, level] of sourceLevels.entries()) {
      const pixels = level.data as Uint8Array | Uint16Array;
      const fullAlpha = unorm16 ? 65535 : 255;
      for (let p = 0; p < pixels.length; p += 4) {
        const alpha = pixels[p + 3]!;
        if (alpha === fullAlpha) continue;
        if (pixels[p]! > alpha || pixels[p + 1]! > alpha || pixels[p + 2]! > alpha) nativeImageError(`premultiplied PVR mip ${index} has a color channel greater than alpha`);
        straighten[index] = true;
      }
    }
  }
  const levels = sourceLevels.map((level, index) => {
    if (unorm16) {
      const source = level.data as Uint16Array;
      const data = new Float32Array(source.length);
      for (let i = 0; i < source.length; i += 1) {
        const alpha = source[i - (i % 4) + 3]! / 65535;
        let channel = source[i]! / 65535;
        // Straighten premultiplied stored values before the transfer function (zero alpha has zero colour).
        if (straighten[index] && i % 4 !== 3) channel = alpha === 0 ? 0 : Math.min(1, channel / alpha);
        data[i] = i % 4 === 3 ? (opaque ? 1 : channel) : asset.colorSpace === "srgb" ? srgbToLinearChannel(channel) : channel;
      }
      return { width: level.width, height: level.height, data };
    }
    if (straighten[index]) {
      const data = new Uint8Array(level.data as Uint8Array);
      for (let p = 0; p < data.length; p += 4) {
        const alpha = data[p + 3]!;
        if (alpha === 0) { data[p] = 0; data[p + 1] = 0; data[p + 2] = 0; }
        else if (alpha !== 255) for (let c = 0; c < 3; c += 1) data[p + c] = Math.min(255, Math.round(data[p + c]! * 255 / alpha));
      }
      return { width: level.width, height: level.height, data };
    }
    if (!opaque || isCompressedTextureFormat(format)) return { width: level.width, height: level.height, data: level.data };
    const data = level.data.slice() as Uint8Array | Uint16Array | Float32Array;
    for (let i = 3; i < data.length; i += 4) data[i] = data instanceof Float32Array ? 1 : data instanceof Uint16Array ? 0x3c00 : 255;
    return { width: level.width, height: level.height, data };
  });
  // Compressed levels carry the importer's CPU decode (`fallback`): the device uploads it when it lacks the format
  // (e.g. no ETC2 on desktop WebGPU, no PVRTC anywhere but iOS WebGL). BC1 RGB keeps its own opaque decode.
  const importerFallback = isCompressedTextureFormat(format) && sourceLevels.every((level) => (level as { fallback?: unknown }).fallback instanceof Uint8Array)
    ? sourceLevels.map((level) => {
      const data = (level as { fallback?: Uint8Array }).fallback!;
      if (data.byteLength !== level.width * level.height * 4 * layers) nativeImageError("compressed level fallback has the wrong size");
      const rgb = format === "etc2-rgb8unorm" || format.endsWith("bpp-rgb-unorm");
      if (rgb) for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) nativeImageError("RGB compressed fallback must be opaque");
      return { width: level.width, height: level.height, data };
    })
    : undefined;
  const fallbackMipLevels = format === "bc1-rgb-unorm" && layers === 1
    ? sourceLevels.map((level) => ({ width: level.width, height: level.height, data: decodeOpaqueBc1(level.data as Uint8Array, level.width, level.height) }))
    : importerFallback;
  const diagnostics = [...asset.diagnostics];
  if (tgaPremultiplied) diagnostics.push("TGA attribute type 4 converted to straight RGBA8 before sampling");
  if (pvrPremultiplied) diagnostics.push(straighten.some(Boolean)
    ? `Premultiplied PVR ${unorm16 ? "UNORM16" : "RGBA8"} ${asset.colorSpace} pixels were converted to straight alpha; RGB recovery is quantized`
    : "Premultiplied PVR pixels were verified fully opaque; alpha association does not change the pixels");
  if (unorm16) diagnostics.push(`${asset.format.toUpperCase()} unsigned-normalized 16-bit pixels were converted to linear RGBA32F; nearest filtering is used, and some WebGPU paths require float32-filterable`);
  if (metadata.generateMipmaps === true) diagnostics.push("The requested generated mip pyramid was not created; only supplied levels are used");
  if (format === "bc1-rgb-unorm") diagnostics.push("BC1 RGB uses an opaque RGBA8 fallback on WebGPU and when WebGL cannot safely preserve opaque alpha");
  else if (isCompressedTextureFormat(format)) diagnostics.push(importerFallback
    ? `${format} uploads natively where the device supports it and uses its CPU-decoded RGBA8 fallback elsewhere`
    : "This compressed image has no decoded fallback and requires a compatible device format");
  const handle = new TextureHandle(new Texture({
    width: asset.width, height: asset.height, format, colorSpace: unorm16 ? "linear" : asset.colorSpace,
    ...(cube ? {
      dimension: "cube" as const,
      cubeFaces: cube.map(({ face }, i) => ({ face, mipLevels: levels.slice(i * mipCount, (i + 1) * mipCount) })),
      fallbackCubeFaces: fallbackMipLevels && cube.map(({ face }, i) => ({ face, mipLevels: fallbackMipLevels.slice(i * mipCount, (i + 1) * mipCount) }))
    } : layers > 1 ? { dimension: "2d-array" as const, layers, mipLevels: levels, fallbackMipLevels }
      : volumeDepth > 1 ? { dimension: "3d" as const, depth: volumeDepth, mipLevels: levels.map((level, mip) => ({ ...level, depth: planesAt(mip) })) }
      : { mipLevels: levels, fallbackMipLevels }),
    flipY: false, generateMipmaps: false, label: `texture.fromNativeImage:${asset.format}`
  }), {
    minFilter: unorm16 && mipCount > 1 ? "nearest-mipmap-nearest" : format === "rgba32f" ? "nearest" : mipCount > 1 ? "linear-mipmap-linear" : "linear",
    magFilter: format === "rgba32f" ? "nearest" : "linear",
    diagnostics
  });
  handle.repeat = orientation.repeat;
  handle.offset = orientation.offset;
  return handle;
}

/** Shared engine asset manager for `texture.load` (image + texture loaders). */
let sharedTextureAssetManager: AssetManager | null = null;

function textureProgress(options: AuraTextureLoadOptions, scope: ReturnType<typeof assetEventScopeForApp>, event: Parameters<typeof emitAppAssetProgress>[0]): void {
  if (scope?.signal.aborted || options.signal?.aborted) return;
  try {
    options.onProgress?.({
      ...event,
      ...(event.url ? { url: redactAssetUrl(event.url) } : {}),
      ...(event.item ? { item: redactAssetUrl(event.item) } : {})
    });
  } catch { /* Progress listeners do not own the load. */ }
  if (scope) scope.emitProgress(event);
  else emitAppAssetProgress(event);
}

function sharedTextureAssets(): AssetManager {
  if (!sharedTextureAssetManager) {
    sharedTextureAssetManager = new AssetManager();
    sharedTextureAssetManager.register(new ImageLoader());
    sharedTextureAssetManager.register(new AssetTextureLoader());
  }
  return sharedTextureAssetManager;
}

/** Test hook: replace the shared manager (custom loaders/baseUrl). */
export function setTextureAssetManager(manager: AssetManager | null): void {
  sharedTextureAssetManager = manager;
}

function textureOwnerClosed(): Error {
  const error = new Error("Texture load cancelled because its app is closed or unavailable");
  error.name = "AbortError";
  return error;
}

function ensureTextureOwnerActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw textureOwnerClosed();
}

/**
 * A loader may ignore cancellation. Reject the owner promptly, but keep
 * observing the work so any eventual acquisition can be released.
 */
function awaitOwnedTextureWork<T>(pending: Promise<T>, signal?: AbortSignal, releaseLate?: (value: T) => void): Promise<T> {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    let finished = false;
    const finish = (): boolean => {
      if (finished) return false;
      finished = true;
      signal.removeEventListener("abort", abort);
      return true;
    };
    const abort = (): void => { if (finish()) reject(textureOwnerClosed()); };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    pending.then((value) => {
      if (finish()) resolve(value);
      else {
        try { releaseLate?.(value); } catch { /* No caller owns a late result. */ }
      }
    }, (error: unknown) => { if (finish()) reject(error); });
  });
}

/** Each load holds one manager lease, even when another load shares its handle. */
function textureLeaseRelease(manager: AssetManager, asset: AssetHandle<TextureDescriptorAsset>): () => Promise<void> {
  let released = false;
  return () => {
    if (released) return Promise.resolve();
    released = true;
    try {
      // The optional fallback also accommodates the lightweight injected
      // manager used by existing callers; real manager handles always release.
      const result = typeof manager.release === "function"
        ? manager.release(asset)
        : typeof asset.release === "function" ? asset.release() : undefined;
      return Promise.resolve(result).then(() => undefined);
    } catch (error) {
      return Promise.reject(error);
    }
  };
}

/**
 * ST-01: the `texture.*` namespace. Every factory returns a live
 * `TextureHandle`; `load` is the async three `TextureLoader` parity path.
 */
// threejs-parity ST-01 — the public `aura.texture` namespace. Wrapped in
// lazyNamespace because this module sits inside the nodes↔compiler import
// graph (compiler/textures reads `auraTextureRefTexture` from here); deferring
// the literal avoids an initialization-order read in the packed dist.
export const texture = /* @__PURE__ */ lazyNamespace(() => ({
  mapping: textureMapping,
  mappingUV: textureMappingUV,

  /** One decode for any number of independently sampled views. */
  async loadSource(url: string, options: AuraTextureLoadOptions = {}): Promise<SharedTextureSource> {
    const handle = await texture.load(url, options);
    try { return new SharedTextureSource(handle.texture, (view) => new TextureHandle(view)); }
    catch (error) { handle.dispose(); throw error; }
  },

  source(input: AuraTextureDataOptions | { readonly image: TexImageSource; readonly ownership?: "borrow" | "close" }): SharedTextureSource {
    const handle = "image" in input ? texture.canvas({ canvas: input.image }) : texture.data(input);
    try {
      const shared = new SharedTextureSource(handle.texture, (view) => new TextureHandle(view), refreshConvertedPixels.get(handle));
      if ("image" in input && input.ownership === "close") {
        const image = input.image;
        if (!("close" in image) || typeof image.close !== "function") throw new TypeError("Source has no close method");
        handle.texture.onDispose(() => image.close());
      }
      return shared;
    } catch (error) { handle.dispose(); throw error; }
  },

  /**
   * Seeded periodic value noise packed as a linear RGBA8 texture. No DOM is required.
   * Each channel sums [period, seed, amplitude = 1] octaves. Like a canvas, the
   * texture clamps at the edges. Set wrapS and wrapT to "repeat" to tile across UVs.
   *
   * @example
   * const grain = texture.tileableNoise({ size: 128, r: [[4, 42, 0.7], [16, 23, 0.3]] });
   * grain.wrapS = grain.wrapT = "repeat";
   */
  tileableNoise(options: TileableNoiseOptions): TextureHandle {
    return new TextureHandle(new Texture({
      ...tileableNoisePixels(options), colorSpace: "linear", generateMipmaps: true,
      copyCpuData: false, label: "texture.tileableNoise"
    }));
  },

  flakes(options: FlakeOptions = {}): TextureHandle {
    const mipLevels = flakeNormals(options);
    return new TextureHandle(new Texture({ width: mipLevels[0]!.width, height: mipLevels[0]!.height,
      mipLevels, generateMipmaps: false, colorSpace: "linear", flipY: false, label: "texture.flakes"
    }), { wrapS: "repeat", wrapT: "repeat" });
  },

  element: elementTexture,

  videoFrame(options: VideoFrameOptions): VideoFrameTextureHandle {
    return new VideoFrameTextureHandle(options);
  },

  /** Ordinary GPUTexture sampling. For task-scoped video use device.importExternalTexture. */
  external({ device, ...options }: { device: WebGPUDevice } & Parameters<WebGPUDevice["borrowSampledTexture"]>[0]): TextureHandle {
    return new TextureHandle(device.borrowSampledTexture(options), { minFilter: "linear" });
  },

  // r187 parity (s11): contain / cover / fill, byteLength, half-float and sRGB conversion, toDataURL.
  ...textureUtilBuilders,
  /**
   * `new THREE.DataTexture(data, width, height)` — raw pixel data. `format`
   * accepts the frozen option strings. `rgb8` and expanded `r8` copy into
   * RGBA8 on each needsUpdate. An explicit update replaces the converted source,
   * or use `expand: false` to keep a live reference to native R8 bytes.
   */
  data(options: AuraTextureDataOptions): TextureHandle {
    const normalized = normalizeDataTexture(options);
    const handle = new TextureHandle(new Texture({
      width: normalized.width,
      height: normalized.height,
      data: normalized.data,
      format: normalized.format,
      colorSpace: options.colorSpace,
      flipY: false,
      generateMipmaps: false, // three DataTexture sets both false
      dynamic: true,
      // Native data remains live for needsUpdate, including byte views of packed RGBA8.
      copyCpuData: false,
      label: "texture.data"
    }));
    if (normalized.data.buffer !== options.data.buffer) {
      const source = { ...options };
      refreshConvertedPixels.set(handle, () => normalized.data.set(normalizeDataTexture(source).data));
    }
    return handle;
  },

  /**
   * `new THREE.CanvasTexture(canvas)` — a live 2D canvas. `needsUpdate`
   * re-uploads on the next bind (ST-03).
   */
  canvas(options: AuraTextureCanvasOptions): TextureHandle {
    const canvas = options.canvas as TextureImageSource;
    if (!canvas || typeof canvas !== "object") {
      throw new AuraRuntimeError("unsupported-texture", "texture.canvas requires a canvas/image source");
    }
    const { width, height } = imageSourceDimensions(canvas);
    return new TextureHandle(new Texture({
      width,
      height,
      source: canvas,
      dynamic: true,
      colorSpace: options.colorSpace ?? "srgb",
      flipY: options.flipY ?? true,
      generateMipmaps: true,
      label: "texture.canvas"
    }));
  },

  /**
   * Displayed frames trigger uploads at the next bind. Falls back to polling
   * currentTime when frame callbacks are unavailable. Linear filtering, no mips.
   */
  video(options: AuraTextureVideoOptions): TextureHandle {
    const video = options.video as TextureImageSource;
    if (!video || typeof video !== "object") {
      throw new AuraRuntimeError("unsupported-texture", "texture.video requires a video source element");
    }
    const { width, height } = imageSourceDimensions(video);
    const deviceTexture = new Texture({
      width,
      height,
      source: video,
      dynamic: true,
      colorSpace: options.colorSpace ?? "srgb",
      flipY: true,
      generateMipmaps: false,
      label: "texture.video"
    });
    attachVideoSourcePolling(deviceTexture);
    return new TextureHandle(deviceTexture, { minFilter: "linear", magFilter: "linear" });
  },

  /** `new THREE.CompressedTexture(mipmaps, w, h, format)` — device-ready blocks. */
  compressed(options: AuraTextureCompressedOptions): TextureHandle {
    return compressedHandle(options);
  },

  compressedArray(options: AuraTextureCompressedOptions & { readonly layers: number }): TextureHandle {
    if (!Number.isSafeInteger(options.layers) || options.layers < 1) throw new AuraRuntimeError("unsupported-texture", "texture.compressedArray requires a positive layer count");
    return compressedHandle(options, options.layers);
  },

  /** Create a sampleable texture from the public NativeImageAsset importer result. */
  fromNativeImage(asset: NativeImageTextureSource, limits?: NativeTextureConversionLimits): TextureHandle {
    return textureFromNativeImage(asset, limits);
  },

  /**
   * Load an admitted native image container into a caller-owned handle.
   * The current route accepts bounded PVR, DDS, KTX1 and OpenEXR texture assets and verifies the
   * declared digest before decoding; unsupported variants fail explicitly. EXR decodes the asset's `exr`
   * part/layer/level selection (default part 0, root layer, level 0) to linear half-float RGBA, top row first,
   * so it filters on every WebGPU device; values above the half range (65504) are rejected.
   */
  async loadNativeAsset(asset: AuraAssetRef<"texture">, options: AuraNativeTextureLoadOptions = {}): Promise<TextureHandle> {
    return loadNativeTexture(asset, options, textureFromNativeImage);
  },

  /** `new THREE.DepthTexture(w, h, type, ...)` — depth attachment texture with format & optional hardware shadow compare mode. */
  depth(options: AuraTextureDepthExtendedOptions): TextureHandle {
    requirePositiveInteger(options.width, "depth width");
    requirePositiveInteger(options.height, "depth height");
    const depthFormat = normalizeDepthFormat(options.format);
    const compare = normalizeDepthCompare(options.compareFunction ?? options.compare);
    const depthAttachment = Object.freeze({
      format: depthFormat,
      precision: depthFormat.startsWith("depth32f") ? ("float" as const) : ("fixed" as const),
      stencil: depthFormat.endsWith("-stencil8"),
      aspect: "depth-only" as const,
      comparison: compare !== undefined
    });
    const defaultFilter = compare !== undefined ? "linear" : "nearest";
    return new TextureHandle(new Texture({
      width: options.width,
      height: options.height,
      format: "depth24",
      depthAttachment,
      colorSpace: "linear",
      flipY: false,
      generateMipmaps: false,
      label: "texture.depth"
    }), {
      minFilter: options.minFilter ?? defaultFilter,
      magFilter: options.magFilter ?? defaultFilter,
      ...(options.wrapS !== undefined ? { wrapS: options.wrapS } : {}),
      ...(options.wrapT !== undefined ? { wrapT: options.wrapT } : {}),
      ...(compare !== undefined ? { compare } : {})
    });
  },

  /**
   * `new THREE.CubeTexture(images)` — six faces in WebGPU/cube order
   * px, nx, py, ny, pz, nz. Each face is a typed pixel array (square size
   * inferred), `{ width, height, data, format? }`, or an image source
   * (canvas/ImageBitmap/image — read back through a 2D canvas).
   */
  cube(facesOrOptions: readonly unknown[] | AuraTextureCubeOptions): TextureHandle {
    const options: AuraTextureCubeOptions = Array.isArray(facesOrOptions)
      ? { faces: facesOrOptions as readonly unknown[] }
      : (facesOrOptions as AuraTextureCubeOptions);
    const faces = options.faces;
    if (!Array.isArray(faces) || faces.length !== 6) {
      throw new AuraRuntimeError("unsupported-texture", `texture.cube requires exactly six faces (got ${Array.isArray(faces) ? faces.length : typeof faces})`);
    }
    const pixels = faces.map((face, index) => normalizeCubeFacePixels(face, index));
    const first = pixels[0]!;
    if (pixels.some((face) => face.width !== first.width || face.height !== first.height)) {
      throw new AuraRuntimeError("unsupported-texture", "texture.cube faces must share identical dimensions");
    }
    if (pixels.some((face) => face.format !== first.format)) {
      throw new AuraRuntimeError("unsupported-texture", "texture.cube faces must share one pixel format");
    }
    const hdr = first.format === "rgba16f" || first.format === "rgba32f";
    if (hdr && options.colorSpace !== undefined && options.colorSpace !== "linear") {
      throw new AuraRuntimeError("unsupported-texture", "texture.cube requires linear colorSpace for HDR faces");
    }
    const cubeFaces: TextureCubeFaceDescriptor[] = pixels.map((face, index) => ({
      face: CUBE_FACE_ORDER[index]!,
      mipLevels: [{ width: face.width, height: face.height, data: face.data }]
    }));
    return new TextureHandle(new Texture({
      width: first.width,
      height: first.height,
      dimension: "cube",
      format: first.format,
      cubeFaces,
      colorSpace: hdr ? "linear" : options.colorSpace ?? (first.format === "rgba8" ? "srgb" : undefined),
      flipY: false,
      generateMipmaps: false,
      label: "texture.cube"
    }));
  },

  /** `new THREE.DataArrayTexture(data, w, h, depth)` — layer-stacked 2D data. */
  dataArray(options: AuraTextureDataArrayOptions): TextureHandle {
    requirePositiveInteger(options.width, "dataArray width");
    requirePositiveInteger(options.height, "dataArray height");
    requirePositiveInteger(options.depth, "dataArray depth");
    const format = options.format ?? "rgba8";
    const info = textureFormatInfo(format);
    if (!info || "expand" in options || "bytesPerRow" in options) {
      throw new AuraRuntimeError("unsupported-texture", "texture.dataArray format must be rgba8 or a native colour-table format with tightly packed layers");
    }
    requireFormatData("texture.dataArray", info, options.data, options.width * options.height * options.depth);
    return new TextureHandle(new Texture({
      width: options.width,
      height: options.height,
      dimension: "2d-array",
      layers: options.depth,
      data: options.data,
      format: info.format,
      colorSpace: options.colorSpace,
      flipY: false,
      generateMipmaps: false,
      label: "texture.dataArray"
    }), { wrapR: options.wrapR });
  },

  /** A sampleable RGBA volume, including independently updatable mip levels. */
  data3d(options: AuraTexture3DOptions): TextureHandle {
    const format = options.format ?? "rgba8";
    return new TextureHandle(new Texture({
      width: options.width,
      height: options.height,
      depth: options.depth,
      dimension: "3d",
      format,
      data: options.data,
      mipLevels: options.mipmaps,
      mipLevelCount: options.mipLevelCount,
      colorSpace: options.colorSpace,
      generateMipmaps: false,
      label: "texture.data3d"
    }), { wrapR: options.wrapR, ...(isIntegerTextureFormat(format) ? {} : { minFilter: "linear" as const, magFilter: "linear" as const }) });
  },

  /** Allocate a linear storage texture; unsupported devices report a capability error on use. */
  storage(options: AuraTextureStorageOptions): TextureHandle {
    const dimension = options.dimension ?? "2d";
    if (dimension === "2d" && options.depth !== undefined) throw new AuraRuntimeError("unsupported-texture", "texture.storage depth is valid only for 3d or 2d-array textures");
    if (dimension !== "2d") requirePositiveInteger(options.depth ?? 0, "storage depth");
    return new TextureHandle(new Texture({
      width: options.width,
      height: options.height,
      dimension,
      ...(dimension === "3d" ? { depth: options.depth } : {}),
      ...(dimension === "2d-array" ? { layers: options.depth } : {}),
      format: options.format ?? "rgba8",
      usage: ["storage", "sampled", "copy-src", "copy-dst"],
      mipLevelCount: options.mipLevelCount,
      colorSpace: "linear",
      generateMipmaps: false,
      label: "texture.storage"
    }), { minFilter: "nearest", magFilter: "nearest" });
  },

  /** Six independently addressable block-compressed faces and their mip chains. */
  compressedCube(options: AuraTextureCompressedCubeOptions): TextureHandle {
    const first = options.faces[0]?.mipmaps[0];
    if (!first) throw new AuraRuntimeError("unsupported-texture", "texture.compressedCube requires six faces with mip data");
    return new TextureHandle(new Texture({
      width: first.width,
      height: first.height,
      dimension: "cube",
      format: normalizeCompressedFormat(options.format),
      cubeFaces: options.faces.map(({ face, mipmaps }) => ({ face, mipLevels: mipmaps })),
      fallbackCubeFaces: options.fallbackFaces?.map(({ face, mipmaps }) => ({ face, mipLevels: mipmaps })),
      colorSpace: options.colorSpace ?? "linear",
      generateMipmaps: false,
      label: "texture.compressedCube"
    }));
  },

  /**
   * `new THREE.TextureLoader().load(url)` — real async decode over
   * `@aura3d/assets` (`ImageLoader` → `TextureLoader`). Progress/error events
   * flow to `createAuraApp({ onAssetProgress, onAssetError })` (ST-06).
   */
  async load(url: string, options: AuraTextureLoadOptions = {}): Promise<TextureHandle> {
    const eventScope = options.app ? assetEventScopeForApp(options.app) : undefined;
    // Never silently turn an explicitly owned request into a standalone one.
    if (options.app && !eventScope) throw textureOwnerClosed();
    const rawUrl = url;
    const resolved = resolveAppRequest(eventScope, url, options.request, options.signal);
    url = resolved.url;
    const { signal, request } = resolved;
    const token = eventScope && beginAppLoadingItem(eventScope, url);
    const progress: typeof emitAppAssetProgress = (event) => textureProgress(options, eventScope, event);
    const fail: typeof emitAppAssetError = options.app
      ? (event) => eventScope?.emitError(event)
      : emitAppAssetError;
    try {
      ensureTextureOwnerActive(signal);
      if (/\.ktx2(?:[?#].*)?$/i.test(rawUrl)) {
        if (options.flipY) throw new AuraRuntimeError("unsupported-texture", "KTX2 uses its encoded orientation and cannot apply flipY");
        const { decodeKTX2Texture, MAX_KTX2_INPUT_BYTES } = await awaitOwnedTextureWork(import("../lazy/ktx2Texture.js"), signal);
        ensureTextureOwnerActive(signal);
        const bytes = await awaitOwnedTextureWork(fetchBytes(url, signal, ({ loaded, total }) => {
          progress({ url, item: url, loaded, total: total ?? loaded });
        }, { ...request, maxBytes: Math.min(request?.maxBytes ?? MAX_KTX2_INPUT_BYTES, MAX_KTX2_INPUT_BYTES) }), signal);
        ensureTextureOwnerActive(signal);
        const registry = options.decoderRegistry ?? (options.app && getAppAssetDecoders(options.app));
        const decoded = await awaitOwnedTextureWork(decodeKTX2Texture(new Uint8Array(bytes), registry, signal), signal);
        ensureTextureOwnerActive(signal);
        return new TextureHandle(new Texture({
          ...decoded,
          data: decoded.mipLevels?.length ? undefined : decoded.data,
          fallbackData: decoded.fallbackMipLevels?.length ? undefined : decoded.fallbackData,
          colorSpace: options.colorSpace ?? decoded.colorSpace, flipY: false,
          generateMipmaps: false, label: `texture.load:${redactAssetUrl(url)}`
        }), { anisotropy: options.anisotropy ?? 1 });
      }
      // Raw upload ignores flipY. Orient the owned RGBA array once, including the device restoration copy.
      if (/\.(?:hdr|rgbe)(?:[?#].*)?$/i.test(rawUrl)) {
        const decoded = await awaitOwnedTextureWork(loadHdrTextureData(url, signal, (event) => progress({
          url, item: url, loaded: event.loaded, total: event.total ?? event.loaded
        }), request, options.hdrType), signal);
        ensureTextureOwnerActive(signal);
        const handle = new TextureHandle(new Texture({
          width: decoded.width,
          height: decoded.height,
          data: orientHdrRows(decoded.data, decoded.width, decoded.height, options.flipY),
          format: decoded.data instanceof Float32Array ? "rgba32f" : "rgba16f",
          dynamic: false,
          colorSpace: "linear",
          flipY: false,
          generateMipmaps: false,
          label: `texture.load:${redactAssetUrl(url)}`
        }), { anisotropy: options.anisotropy ?? 1, minFilter: decoded.data instanceof Float32Array ? "nearest" : "linear", magFilter: decoded.data instanceof Float32Array ? "nearest" : "linear" });
        if (signal?.aborted) {
          handle.dispose();
          throw textureOwnerClosed();
        }
        return handle;
      }
      if (/\.exr(?:[?#].*)?$/i.test(rawUrl)) {
        const { EXRLoader, LoadContext } = await awaitOwnedTextureWork(import("../lazy/exrTexture.js"), signal);
        ensureTextureOwnerActive(signal);
        const decoded = await awaitOwnedTextureWork(new EXRLoader()
          .setDataType(options.hdrType ?? "half")
          .setPart(options.exr?.part ?? 0)
          .setLayer(options.exr?.layer ?? "")
          .setLevel(options.exr?.level?.x ?? 0, options.exr?.level?.y)
          .setOutputFormat(options.exr?.outputFormat ?? "rgba").load({
          ...request, url,
          signal,
          onProgress: (event) => progress({
            url: event.url, item: event.url, loaded: event.loadedBytes,
            total: event.totalBytes ?? event.loadedBytes
          })
        }, new LoadContext({ ...request, signal })), signal);
        ensureTextureOwnerActive(signal);
        const data = decoded.channels === 4 ? decoded.data : expandExrChannels(decoded);
        const handle = new TextureHandle(new Texture({
          width: decoded.width,
          height: decoded.height,
          data: orientHdrRows(data, decoded.width, decoded.height, options.flipY),
          format: decoded.type === "half" ? "rgba16f" : "rgba32f",
          dynamic: false,
          colorSpace: "linear",
          flipY: false,
          generateMipmaps: false,
          label: `texture.load:${redactAssetUrl(url)}`
        }), { anisotropy: options.anisotropy ?? 1, minFilter: decoded.data instanceof Float32Array ? "nearest" : "linear", magFilter: decoded.data instanceof Float32Array ? "nearest" : "linear" });
        if (signal?.aborted) {
          handle.dispose();
          throw textureOwnerClosed();
        }
        return handle;
      }
      const manager = sharedTextureAssets();
      const pending = manager.load<TextureDescriptorAsset>(url, {
        ...request, type: "texture",
        signal,
        onProgress: (event) => progress({
          url,
          item: url,
          loaded: event.loadedBytes,
          total: event.totalBytes ?? event.loadedBytes
        })
      });
      const asset = await awaitOwnedTextureWork(pending, signal, (late) => {
        void textureLeaseRelease(manager, late)().catch(() => { /* No subscriber remains. */ });
      });
      const release = textureLeaseRelease(manager, asset);
      let backing: Texture | undefined;
      try {
        ensureTextureOwnerActive(signal);
        const image = asset.value;
        backing = new Texture({
          width: image.width,
          height: image.height,
          source: image.source,
          dynamic: false,
          colorSpace: options.colorSpace ?? image.colorSpace,
          flipY: options.flipY ?? true,
          generateMipmaps: true,
          label: `texture.load:${redactAssetUrl(url)}`
        });
        // The decoded source remains borrowed by the texture until disposal.
        // A returned handle belongs to the caller, not the app's pending work.
        backing.onDispose(() => { void release().catch(() => { /* dispose() is synchronous. */ }); });
        const handle = new TextureHandle(backing, { anisotropy: options.anisotropy ?? 1 });
        ensureTextureOwnerActive(signal);
        return handle;
      } catch (error) {
        backing?.dispose();
        void release().catch(() => { /* Preserve the load failure. */ });
        throw error;
      }
    } catch (error) {
      token?.fail(error, signal?.aborted);
      options.signal?.throwIfAborted();
      if (signal?.aborted) throw textureOwnerClosed();
      const safe = safeAssetError(error, url);
      fail({ url, error: safe, message: safe.message });
      throw safe;
    } finally {
      token?.done();
    }
  },

  /**
   * Load six Radiance faces in +X, -X, +Y, -Y, +Z, -Z order.
   * The base level retains linear radiance. Rougher levels use GGX filtering.
   */
  async loadHdrCube(urls: readonly string[], options: Pick<AuraTextureLoadOptions, "app" | "anisotropy" | "signal" | "request" | "onProgress"> = {}): Promise<TextureHandle> {
    if (!Array.isArray(urls) || urls.length !== 6 || CUBE_FACE_ORDER.some((_, index) => typeof urls[index] !== "string" || !urls[index]!.trim())) {
      throw new AuraRuntimeError("unsupported-texture", "texture.loadHdrCube requires six URLs in px, nx, py, ny, pz, nz order");
    }
    const scope = options.app ? assetEventScopeForApp(options.app) : undefined;
    if (options.app && !scope) throw textureOwnerClosed();
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    const signal = controller.signal;
    const resolvedFaces = urls.map((url) => resolveAppRequest(scope, url, options.request));
    let failedUrl = resolvedFaces[0]!.url;
    const token = scope && beginAppLoadingItem(scope, failedUrl);
    try {
      ensureTextureOwnerActive(scope?.signal);
      options.signal?.throwIfAborted();
      scope?.signal.addEventListener("abort", abort, { once: true });
      options.signal?.addEventListener("abort", abort, { once: true });
      // Fetch bytes directly. No image leases or device textures are allocated before all faces validate.
      let faceSize = 0;
      const faces = await Promise.all(resolvedFaces.map(async ({ url, request }, index) => {
        try {
          const bytes = await fetchBytes(url, signal, ({ loaded, total }) => {
            const event = { url, item: url, loaded, total: total ?? loaded };
            textureProgress(options, scope, event);
          }, request);
          signal.throwIfAborted();
          const { width, height, rgbe, exposure } = parseProductionRadianceHDR(bytes);
          if (width !== height || (faceSize && width !== faceSize)) {
            throw new Error(`HDR cube face ${CUBE_FACE_ORDER[index]} must be square and match every other face (${width}x${height})`);
          }
          faceSize = width;
          // The cube basis uses row zero at t = -1. Keep the parser's top row first.
          const { data } = decodeRgbeEnvironmentMap({ width, height, data: rgbe, exposure });
          return data instanceof Float32Array ? data : Float32Array.from(data);
        } catch (error) {
          if (!signal.aborted) {
            failedUrl = url;
            controller.abort(error);
          }
          throw error;
        }
      }));
      signal.throwIfAborted();
      const { levels } = prefilterCubeGGX({ faceSize, faces }, {
        mipFloor: Math.max(1, Math.min(PREFILTER_MIP_FLOOR, faceSize >> 1))
      });
      return new TextureHandle(new Texture({
        width: faceSize, height: faceSize, dimension: "cube", format: "rgba16f",
        colorSpace: "linear", flipY: false, generateMipmaps: false, label: "texture.loadHdrCube",
        cubeFaces: CUBE_FACE_ORDER.map((face, index) => ({
          face,
          mipLevels: levels.map((level) => ({
            width: level.faceSize, height: level.faceSize,
            data: Uint16Array.from(level.faces[index]!, hdrFloatToHalf)
          }))
        }))
      }), { anisotropy: options.anisotropy ?? 1, minFilter: levels.length > 1 ? "linear-mipmap-linear" : "linear" });
    } catch (error) {
      token?.fail(error, Boolean(scope?.signal.aborted || options.signal?.aborted));
      if (scope?.signal.aborted) throw textureOwnerClosed();
      options.signal?.throwIfAborted();
      const safe = safeAssetError(signal.reason ?? error, failedUrl);
      const event = { url: failedUrl, error: safe, message: safe.message };
      if (scope) scope.emitError(event);
      else emitAppAssetError(event);
      throw safe;
    } finally {
      token?.done();
      scope?.signal.removeEventListener("abort", abort);
      options.signal?.removeEventListener("abort", abort);
    }
  },

  /**
   * `new THREE.CubeTextureLoader().load([px, nx, py, ny, pz, nz])`: fetch six face images and build a cube texture.
   * Faces are given in the order +X, -X, +Y, -Y, +Z, -Z and must be square and of one size. Progress and error
   * events go to the owning app when `options.app` is set, as for `texture.load`.
   *
   * @example
   * import { texture } from "@aura3d/engine";
   *
   * const sky = await texture.loadCube([
   *   "/sky/px.png", "/sky/nx.png", "/sky/py.png", "/sky/ny.png", "/sky/pz.png", "/sky/nz.png"
   * ]);
   */
  async loadCube(urls: readonly string[], options: AuraTextureLoadOptions = {}): Promise<TextureHandle> {
    if (!Array.isArray(urls) || urls.length !== 6 || urls.some((url) => typeof url !== "string" || url.length === 0)) {
      throw new AuraRuntimeError("unsupported-texture", `texture.loadCube requires exactly six face URLs in the order px, nx, py, ny, pz, nz (got ${Array.isArray(urls) ? urls.length : typeof urls})`);
    }
    const eventScope = options.app ? assetEventScopeForApp(options.app) : undefined;
    if (options.app && !eventScope) throw textureOwnerClosed();
    const resolvedFaces = urls.map(url => resolveAppRequest(eventScope, url, options.request, options.signal));
    const signal = resolvedFaces[0]!.signal;
    const token = eventScope && beginAppLoadingItem(eventScope, resolvedFaces[0]!.url);
    const progress: typeof emitAppAssetProgress = (event) => textureProgress(options, eventScope, event);
    const fail: typeof emitAppAssetError = options.app ? (event) => eventScope?.emitError(event) : emitAppAssetError;
    const manager = sharedTextureAssets();
    const releases: (() => Promise<void>)[] = [];
    const releaseAll = (): void => { for (const release of releases.splice(0)) void release().catch(() => { /* No subscriber remains. */ }); };
    let failedUrl = resolvedFaces[0]!.url;
    try {
      ensureTextureOwnerActive(signal);
      // Wait for all six so a failure cannot leave a face lease behind.
      const settled = await Promise.allSettled(resolvedFaces.map(async ({ url, request }) => awaitOwnedTextureWork(manager.load<TextureDescriptorAsset>(url, {
        ...request,
        type: "texture",
        signal,
        onProgress: (event) => progress({ url, item: url, loaded: event.loadedBytes, total: event.totalBytes ?? event.loadedBytes })
      }), signal, (late) => { void textureLeaseRelease(manager, late)().catch(() => { /* No subscriber remains. */ }); })));
      const faces: unknown[] = [];
      let failure: { readonly reason: unknown } | undefined;
      settled.forEach((result, index) => {
        if (result.status === "fulfilled") {
          releases.push(textureLeaseRelease(manager, result.value));
          faces.push(result.value.value.source);
        } else if (!failure) {
          failure = { reason: result.reason };
          failedUrl = resolvedFaces[index]!.url;
        }
      });
      if (failure) throw failure.reason;
      ensureTextureOwnerActive(signal);
      // The face pixels are copied into the cube texture, so the decoded images can be released at once.
      const handle = this.cube({ faces, colorSpace: options.colorSpace });
      releaseAll();
      if (signal?.aborted) {
        handle.dispose();
        throw textureOwnerClosed();
      }
      token?.done();
      return handle;
    } catch (error) {
      releaseAll();
      token?.fail(error, Boolean(signal?.aborted));
      if (eventScope?.signal.aborted) throw textureOwnerClosed();
      options.signal?.throwIfAborted();
      const safe = safeAssetError(error, failedUrl);
      fail({ url: failedUrl, error: safe, message: safe.message });
      throw safe;
    }
  }
}));

function compressedHandle(options: AuraTextureCompressedOptions, layers?: number): TextureHandle {
  const format = normalizeCompressedFormat(options.format);
  const base = options.mipmaps[0];
  if (!base) throw new AuraRuntimeError("unsupported-texture", "texture.compressed requires at least one mipmap level");
  if (options.fallbackMipmaps && options.fallbackMipmaps.length !== options.mipmaps.length) {
    throw new AuraRuntimeError("unsupported-texture", "Decoded fallback must contain every authored mip level");
  }
  return new TextureHandle(new Texture({
    width: base.width, height: base.height, format, mipLevels: options.mipmaps,
    ...(layers === undefined ? {} : { dimension: "2d-array" as const, layers }),
    fallbackMipLevels: options.fallbackMipmaps, colorSpace: options.colorSpace ?? "linear",
    flipY: false, generateMipmaps: false, label: layers === undefined ? "texture.compressed" : "texture.compressedArray"
  }));
}
