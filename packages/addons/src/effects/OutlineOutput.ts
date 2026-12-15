import { writeOutlineVertices, type OutlineViewport } from "./OutlineDeformation";
import { cutoutMaterial, maskFormat, type OutlineMask } from "./OutlineCutout";
import {
  DEFAULT_INSTANCED_PBR_SHADER_NAME, DEFAULT_INSTANCED_UNLIT_SHADER_NAME,
  DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME, DEFAULT_PBR_SHADER_NAME,
  DEFAULT_TEXTURED_PBR_SHADER_NAME, DEFAULT_TEXTURED_UNLIT_SHADER_NAME,
  DEFAULT_SKINNED_LIT_SHADER_NAME, DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_SKINNED_UNLIT_SHADER_NAME, DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_UNLIT_SHADER_NAME, Geometry, IndexBuffer,
  UnlitMaterial, TextureBinding, VertexBuffer, VertexFormat, isTextureBinding,
  type CameraLike, type ShaderLibrary, type PortableShaderMaterial, type MaterialInstance, type RenderItem, type Renderer
} from "@aura3d/rendering";

export type { OutlineViewport } from "./OutlineDeformation";

export interface ToonHullProfile {
  readonly width?: number;
  readonly color?: readonly [number, number, number] | readonly [number, number, number, number];
  readonly opacity?: number;
}

export interface OutlineOutputOptions extends ToonHullProfile {
  /** Defaults to local units. World widths compensate for scaling. Screen widths use framebuffer pixels and require a viewport. */
  readonly widthSpace?: "local" | "world" | "screen";
  /** Live ink overrides. MaterialInstance entries win over base material entries.
   * Use width 0 on the output to ink only profiled materials. For independent
   * banding pair this with effects.toon({ outline: 0 }). */
  readonly profiles?: ReadonlyMap<NonNullable<RenderItem["material"]>, ToonHullProfile>;
  /** Pass the renderer's shader library for vertex or texture alpha cutouts. */
  readonly shaderLibrary?: ShaderLibrary;
  /**
   * The default rejects alpha-to-coverage, textured or vertex/
   * instance alpha on blended materials, unknown shaders or variants, custom
   * instance attributes, and scissor/stencil/color-write masks. An untextured
   * hull cannot reproduce these silhouettes. "geometry" explicitly opts into
   * that approximation (including unknown shader deformation and masks).
   * Uniform base-color alpha of blended materials is multiplied by outline
   * opacity in either mode. Opaque materials ignore their base-color alpha.
   */
  readonly alphaMode?: "strict" | "geometry";
  readonly maxVertices?: number;
  readonly maxIndices?: number;
  readonly maxItems?: number;
}

function validateProfile(width: number, opacity: number, color: NonNullable<ToonHullProfile["color"]>): void {
  if (!Number.isFinite(width) || width < 0) throw new RangeError("Outline width must be finite and non-negative");
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new RangeError("Outline opacity must be in [0, 1]");
  if (color.length < 3 || color.length > 4 || color.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) throw new RangeError("Outline color must contain three or four values in [0, 1]");
}

type ShellMaterial = UnlitMaterial | PortableShaderMaterial;
interface OwnedOutline { readonly geometry: Geometry; readonly material: ShellMaterial; }

// These built-in shaders expose the standard base color/alpha contract. An
// arbitrary shader may discard fragments or deform vertices without declaring
// either through the material's ordinary alpha parameters.
const KNOWN_OUTLINE_SHADERS = new Set([
  DEFAULT_SKINNED_LIT_SHADER_NAME, DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_SKINNED_UNLIT_SHADER_NAME, DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_UNLIT_SHADER_NAME, DEFAULT_PBR_SHADER_NAME,
  DEFAULT_INSTANCED_UNLIT_SHADER_NAME, DEFAULT_INSTANCED_PBR_SHADER_NAME,
  DEFAULT_TEXTURED_UNLIT_SHADER_NAME, DEFAULT_TEXTURED_PBR_SHADER_NAME,
  DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME
]);

/**
 * Each items() call snapshots the current morph and joint pose, then expands
 * the surface along its posed normals. Call once per animation frame. Local
 * widths follow object scaling. World widths still follow perspective. The caller
 * owns the source geometry/materials; the output owns its generated buffers
 * and materials, replacing them on the next items() call or dispose().
 */
export class OutlineOutput {
  private readonly widthSpace: NonNullable<OutlineOutputOptions["widthSpace"]>;
  private readonly profiles: OutlineOutputOptions["profiles"];
  private readonly library?: ShaderLibrary;
  private readonly width: number;
  private readonly color: readonly [number, number, number, number];
  private readonly opacity: number;
  private readonly alphaMode: "strict" | "geometry";
  private readonly maxVertices: number;
  private readonly maxIndices: number;
  private readonly maxItems: number;
  private owned: OwnedOutline[] = [];
  private readonly retiring = new Set<Geometry | ShellMaterial | VertexBuffer>();
  private readonly disposalInFlight = new Set<Geometry | ShellMaterial | VertexBuffer>();
  private disposed = false;
  private building = false;

  constructor(options: OutlineOutputOptions = {}) {
    if (options.widthSpace !== undefined && !["local", "world", "screen"].includes(options.widthSpace)) throw new Error("Invalid outline widthSpace");
    this.widthSpace = options.widthSpace ?? "local";
    this.profiles = options.profiles;
    this.library = options.shaderLibrary;
    this.width = options.width ?? (this.widthSpace === "screen" ? 1 : 0.03);
    this.opacity = options.opacity ?? 1;
    this.alphaMode = options.alphaMode ?? "strict";
    this.maxVertices = options.maxVertices ?? 1_000_000;
    this.maxIndices = options.maxIndices ?? 3_000_000;
    this.maxItems = options.maxItems ?? 16_384;
    const color = options.color ?? [0, 0, 0, 1];
    validateProfile(this.width, this.opacity, color);
    if (this.alphaMode !== "strict" && this.alphaMode !== "geometry") throw new RangeError("Invalid outline alphaMode");
    if (!Number.isSafeInteger(this.maxVertices) || this.maxVertices < 1 || this.maxVertices > 1_000_000) throw new RangeError("Outline maxVertices must be in [1, 1000000]");
    if (!Number.isSafeInteger(this.maxIndices) || this.maxIndices < 1 || this.maxIndices > 3_000_000) throw new RangeError("Outline maxIndices must be in [1, 3000000]");
    if (!Number.isSafeInteger(this.maxItems) || this.maxItems < 1 || this.maxItems > 16_384) throw new RangeError("Outline maxItems must be in [1, 16384]");
    this.color = [color[0], color[1], color[2], color[3] ?? 1];
  }

  /** Returned shell resources stay live until the next items() call or disposal. */
  items(source: Iterable<RenderItem>): readonly RenderItem[];
  items(source: Iterable<RenderItem>, viewport?: OutlineViewport): readonly RenderItem[];
  items(source: Iterable<RenderItem>, viewport: OutlineViewport | undefined = undefined): readonly RenderItem[] {
    this.assertAlive();
    if (this.building) throw new Error("Outline output is already building items");
    this.building = true;
    try {
      return this.buildItems(source, viewport);
    } finally {
      this.building = false;
    }
  }

  private buildItems(source: Iterable<RenderItem>, viewport?: OutlineViewport): readonly RenderItem[] {
    this.cleanupRetired();
    const allocated: OwnedOutline[] = [];
    const result: RenderItem[] = [];
    let count = 0;
    let indices = 0;
    let itemCount = 0;
    try {
      for (const item of source) {
        this.assertAlive();
        itemCount += 1;
        if (itemCount > this.maxItems) throw new RangeError("Outline item budget exceeded");
        const sourceMaterial = item.material;
        const profile = sourceMaterial && this.profiles && (this.profiles.get(sourceMaterial) ??
          ("baseMaterial" in sourceMaterial ? this.profiles.get(sourceMaterial.baseMaterial) : undefined));
        const width = profile?.width ?? this.width;
        const opacity = profile?.opacity ?? this.opacity;
        const ink = profile?.color ?? this.color;
        if (profile) validateProfile(width, opacity, ink);
        // Profile selection can opt individual items out. Legacy local/world
        // calls still validate their source material even for an invisible shell.
        const disabled = !width || !opacity || ink[3] === 0;
        if (disabled && (this.profiles || this.widthSpace === "screen")) continue;
        if (this.widthSpace === "screen" && !viewport) throw new Error("Screen outline width requires a viewport");
        const coverage = materialAlpha(item, this.alphaMode, this.library);
        const alpha = coverage.alpha * opacity * (ink[3] ?? 1);
        if (disabled || alpha === 0) continue;
        const geometry = item.geometry;
        if (geometry.topology !== "triangles") throw new Error("Object-space outlines require triangle geometry");
        const vertices = geometry.vertexBuffer;
        if (!vertices.format.hasAttribute("normal")) throw new Error("Object-space outlines require vertex normals");
        const normalSlot = vertices.format.getAttribute("normal").bufferSlot;
        if (vertices.format.streams.find((stream) => stream.slot === normalSlot)?.stepMode !== "vertex") {
          throw new Error("Object-space outlines require per-vertex normals");
        }
        count += vertices.vertexCount;
        if (count > this.maxVertices) throw new RangeError("Outline vertex budget exceeded");
        indices += geometry.indexBuffer?.count ?? 0;
        if (indices > this.maxIndices) throw new RangeError("Outline index budget exceeded");
        const expanded = new VertexBuffer(coverage.mask ? maskFormat : VertexFormat.P3, vertices.vertexCount);
        let shell: Geometry | undefined;
        let material: ShellMaterial | undefined;
        try {
          writeOutlineVertices(item, expanded, width, this.widthSpace === "world", coverage.mask, this.widthSpace === "screen" ? viewport : undefined);
          shell = new Geometry(expanded, geometry.indexBuffer ? new IndexBuffer(geometry.indexBuffer.data, vertices.vertexCount) : null);
          shell.drawRange = geometry.drawRange;
          shell.groups = geometry.groups;
          const color = [ink[0], ink[1], ink[2], alpha] as const;
          material = coverage.mask ? cutoutMaterial(coverage.mask, color) : new UnlitMaterial({ color, renderState: { cullMode: "front", depthTest: true, depthWrite: alpha >= 1, blend: alpha < 1 } });
          allocated.push({ geometry: shell, material });
        } catch (error) {
          this.retiring.add(shell ?? expanded);
          if (material) this.retiring.add(material);
          throw this.cleanupAfterFailure(error);
        }
        result.push({
          geometry: shell,
          material,
          materialClipping: item.materialClipping,
          globalClipping: item.globalClipping,
          label: item.label ? `${item.label}:outline` : "outline",
          drawRange: item.drawRange,
          modelMatrix: item.modelMatrix,
          geometryMatrix: item.geometryMatrix,
          modelViewProjectionMatrix: item.modelViewProjectionMatrix,
          instanceTransforms: item.instanceTransforms,
          renderOrder: item.renderOrder,
          layerMask: item.layerMask,
          frustumCulled: item.frustumCulled,
          castShadow: false,
          receiveShadow: false,
          includeInAutoFrame: false
        });
      }
      this.assertAlive();
    } catch (error) {
      this.retireOwned(allocated);
      throw this.cleanupAfterFailure(error);
    }
    this.retireOwned(this.owned);
    this.owned = [];
    try {
      this.cleanupRetired();
      this.assertAlive();
    } catch (error) {
      this.retireOwned(allocated);
      throw this.cleanupAfterFailure(error);
    }
    this.owned = allocated;
    return result;
  }

  /** Render the source and its shells in a single ordinary renderer frame. */
  render(renderer: Pick<Renderer, "render">, source: Iterable<RenderItem>, camera?: CameraLike): ReturnType<Renderer["render"]>;
  render(renderer: Pick<Renderer, "render">, source: Iterable<RenderItem>, camera?: CameraLike, viewport?: OutlineViewport): ReturnType<Renderer["render"]>;
  render(renderer: Pick<Renderer, "render">, source: Iterable<RenderItem>, camera?: CameraLike, viewport: OutlineViewport | undefined = undefined): ReturnType<Renderer["render"]> {
    this.assertAlive();
    const originals: RenderItem[] = [];
    for (const item of source) {
      if (originals.length >= this.maxItems) throw new RangeError("Outline item budget exceeded");
      originals.push(item);
    }
    return renderer.render([...originals, ...this.items(originals, viewport)], camera);
  }

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.retireOwned(this.owned);
      this.owned = [];
    }
    this.cleanupRetired();
  }

  private retireOwned(items: readonly OwnedOutline[]): void {
    for (const item of items) {
      this.retiring.add(item.geometry);
      this.retiring.add(item.material);
    }
  }

  private cleanupRetired(): void {
    const errors: unknown[] = [];
    for (const resource of [...this.retiring]) {
      if (this.disposalInFlight.has(resource)) continue;
      this.disposalInFlight.add(resource);
      try {
        if (!resource.disposed) resource.dispose();
        if (!resource.disposed) throw new Error("Outline resource disposal did not complete");
      } catch (error) {
        errors.push(error);
      } finally {
        if (resource.disposed) this.retiring.delete(resource);
        this.disposalInFlight.delete(resource);
      }
    }
    if (errors.length) throw new AggregateError(errors, "Outline resource cleanup failed");
  }

  private cleanupAfterFailure(error: unknown): unknown {
    try {
      this.cleanupRetired();
      return error;
    } catch (cleanup) {
      return new AggregateError([error, cleanup], "Outline operation and cleanup failed");
    }
  }
  private assertAlive(): void { if (this.disposed) throw new Error("Outline output is disposed"); }
}

function materialAlpha(item: RenderItem, mode: "strict" | "geometry", library?: ShaderLibrary): { alpha: number; mask?: OutlineMask } {
  if (mode === "strict" && item.instanceAttributes?.length) {
    throw new Error("Outline cannot reproduce source scissor, stencil, color-write masks or custom instance attributes; use alphaMode: geometry for an approximate silhouette");
  }
  const material = item.material;
  if (!material) return { alpha: 1 };
  // Package consumers may provide a MaterialInstance from another copy of the
  // rendering package, where a local instanceof check would not recognize it.
  const base = "baseMaterial" in material ? (material as MaterialInstance).baseMaterial : material;
  if (base.disposed) throw new Error("Cannot outline a disposed material");
  if (mode === "strict" && (!KNOWN_OUTLINE_SHADERS.has(base.shaderKey) || base.shaderVariant !== undefined)) {
    throw new Error("Outline cannot determine custom shader alpha or deformation; use alphaMode: geometry for an approximate silhouette");
  }
  const state = base.renderState;
  if (mode === "strict" && (state.scissor || state.stencil || state.colorWrite.some((enabled) => !enabled))) {
    throw new Error("Outline cannot reproduce source scissor, stencil, color-write masks or custom instance attributes; use alphaMode: geometry for an approximate silhouette");
  }
  const cutoff = material.getParameter("u_alphaCutoff");
  if (typeof cutoff === "number" && (!Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1)) throw new RangeError("Source material alpha cutoff must be in [0, 1]");
  // Named blendMode has precedence over the legacy blend boolean.
  const isBlend = state.blendMode === undefined ? state.blend : state.blendMode !== "opaque";
  const binding = material.getParameter("u_baseColorTexture");
  // Some generated shader paths sample a bound map regardless of the legacy
  // texture-enabled uniform, so a present map must be treated conservatively.
  const texturedAlpha = isBlend && isTextureBinding(binding) && binding.texture !== null;
  const format = item.geometry.vertexBuffer.format;
  const vertexAlpha = base.requiredAttributes.includes("a_color") && format.hasAttribute("color") && format.getAttribute("color").components === 4;
  const instanceAlpha = isBlend && item.instanceTransforms !== undefined && item.instanceColors !== undefined;
  if (mode === "strict" && (state.alphaToCoverage || texturedAlpha || (isBlend && vertexAlpha) || instanceAlpha)) {
    throw new Error("Outline alpha cutouts, coverage, or per-pixel/instance alpha require alphaMode: geometry for an approximate silhouette");
  }
  const factor = material.getParameter("u_baseColor");
  const masked = mode === "strict" && typeof cutoff === "number" && cutoff > 0;
  if (!isBlend && !masked) return { alpha: 1 };
  if (!(Array.isArray(factor) || ArrayBuffer.isView(factor))) throw new Error("Outline requires source base color");
  if ((factor as ArrayLike<number>).length !== 4) throw new RangeError("Source material base color must contain four channels");
  const alpha = (factor as ArrayLike<number>)[3]!;
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new RangeError("Source material alpha must be in [0, 1]");
  if (!masked) return { alpha };
  const texture = isTextureBinding(binding) && binding.texture ? cutoutTexture(material, binding) : undefined;
  if (item.instanceTransforms && (texture || vertexAlpha || item.instanceColors)) throw new Error("Instanced alpha cutouts need separate outline draws");
  if (!texture && !vertexAlpha) return { alpha: alpha < cutoff ? 0 : isBlend ? alpha : 1 };
  if (!library) throw new Error("Outline alpha cutouts require the renderer's shaderLibrary");
  const uv = texture ? material.getParameter("u_baseColorTextureTexCoord") === 1 ? "uv1" : "uv" : undefined;
  return { alpha: 1, mask: { library, texture, vertexAlpha, uv, alpha, cutoff } };
}

// Skinned materials and MaterialInstance overrides can move the UV transform
// without changing the source TextureBinding. Resolve the same draw uniforms.
function cutoutTexture(material: NonNullable<RenderItem["material"]>, binding: TextureBinding): TextureBinding {
  const vector = (name: string, fallback: readonly [number, number]): readonly [number, number] => {
    const value = material.getParameter(name);
    if (value === undefined) return fallback;
    if (typeof value === "number" || isTextureBinding(value) || value.length !== 2) {
      throw new Error(`Invalid outline cutout transform: ${name}`);
    }
    return [value[0]!, value[1]!];
  };
  const rotation = material.getParameter("u_baseColorTextureRotation") ?? binding.rotation;
  if (typeof rotation !== "number") throw new Error("Invalid outline cutout rotation");
  const texture = new TextureBinding({
    name: "u_cutout", texture: binding.texture, sampler: binding.sampler, ready: binding.ready,
    expectedColorSpace: binding.expectedColorSpace, expectedDimension: "2d",
    transform: {
      offset: vector("u_baseColorTextureOffset", binding.offset),
      scale: vector("u_baseColorTextureScale", binding.scale),
      rotation
    }
  });
  const result = texture.validate();
  if (!result.ok) throw new Error(result.diagnostics.join(", "));
  return texture;
}
