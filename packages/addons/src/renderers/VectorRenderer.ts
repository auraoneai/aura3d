import { createTransformResolver, matrix, multiply, type ProjectionTransform } from "./projectionTransforms.js";
export type { ProjectionTransform } from "./projectionTransforms.js";

/** Flat vector styles; lighting, textures and shader effects are not reproduced. */
export interface VectorStyle {
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly opacity?: number;
  readonly pointSize?: number;
  readonly lineCap?: "butt" | "round" | "square";
  readonly lineJoin?: "miter" | "round" | "bevel";
}

interface VectorPositionBuffer {
  readonly vertexCount: number;
  getAttribute(index: number, semantic: "position"): readonly number[];
  getDecodedAttribute?(index: number, semantic: "position"): readonly number[];
}

/** Structurally compatible with Aura3D Geometry's readable CPU buffers. */
export interface VectorGeometry {
  readonly morphTargets?: readonly { readonly positions: Float32Array | readonly number[] }[];
  readonly vertexBuffer: VectorPositionBuffer;
  getAttributeBuffer?(semantic: "position"): VectorPositionBuffer;
  readonly indexBuffer?: { readonly data: ArrayLike<number> } | null;
  readonly topology: "triangles" | "lines" | "points";
  readonly drawRange?: { readonly start: number; readonly count: number };
}

/** Aura3D morph targets contain position deltas relative to the base vertex. */
export interface VectorMorphTarget {
  readonly positions?: readonly (readonly [number, number, number])[];
}

export interface VectorRenderItem {
  /** Parent of the local modelMatrix. An explicit MVP already includes this transform. */
  readonly parent?: ProjectionTransform;
  readonly geometry: VectorGeometry;
  /** Passed through to `resolveStyle`; GPU material behavior is not inferred. */
  readonly material?: unknown;
  readonly label?: string;
  readonly modelMatrix?: ArrayLike<number>;
  readonly geometryMatrix?: ArrayLike<number>;
  /** If supplied, this replaces viewProjectionMatrix × modelMatrix. */
  readonly modelViewProjectionMatrix?: ArrayLike<number>;
  /** Intersected with the geometry's draw range; offsets address indices when present. */
  readonly drawRange?: { readonly start: number; readonly count: number };
  readonly renderOrder?: number;
  /** Per-item fields override the defaults returned by `resolveStyle`. */
  readonly style?: VectorStyle;
  readonly skinning?: unknown;
  readonly morphTargets?: readonly VectorMorphTarget[];
  readonly morphWeights?: readonly number[];
  readonly instanceTransforms?: unknown;
}

export interface VectorViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface VectorView {
  /** Column-major world-to-clip matrix. */
  readonly viewProjectionMatrix: ArrayLike<number>;
  /** Top-left-origin viewport in output pixels; defaults to the whole output. */
  readonly viewport?: VectorViewport;
  readonly depthRange?: "minus-one-to-one" | "zero-to-one";
  /** Set for projections that map the near plane to larger NDC depth. */
  readonly depthOrder?: "standard" | "reversed";
}

export interface VectorRendererOptions {
  readonly width: number;
  readonly height: number;
  readonly background?: string;
  /** Upper bound on submitted primitives, before clipping; default 100,000. */
  readonly maxPrimitives?: number;
  /** Convert an item's material to the supported flat vector styles if desired. */
  readonly resolveStyle?: (item: VectorRenderItem) => VectorStyle;
}

type ClipPoint = readonly [number, number, number, number];
/** Clipped screen coordinates in CSS pixels and NDC depth. A triangle can
 * become a polygon with more than three vertices after clipping. */
export interface VectorPrimitive {
  readonly topology: VectorGeometry["topology"];
  readonly vertices: readonly (readonly [number, number, number])[];
  readonly order: number;
  readonly depth: number;
  readonly sequence: number;
  readonly itemIndex: number;
  readonly style: VectorStyle;
}

export interface VectorProjection {
  readonly width: number;
  readonly height: number;
  readonly viewport: VectorViewport;
  readonly primitives: readonly VectorPrimitive[];
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
const CLIP_EPSILON = 1e-10;

/**
 * Produce a standalone SVG from CPU-readable Aura3D render geometry.
 * Triangles, lines and points are clipped in homogeneous space before the
 * perspective divide. `renderOrder` then far-to-near painter ordering is used;
 * intersecting polygons cannot be depth-tested per pixel. Vector styles are
 * flat and explicit; textures, lighting, shadows and post effects are not
 * exported. Position morph deltas are applied before geometry, model and parent
 * transforms. For skinned meshes supply CPU-baked positions. For instances
 * supply a separate item with a composed model matrix per instance. The renderer owns no geometry.
 */
export class VectorRenderer {
  private width: number;
  private height: number;
  private readonly background?: string;
  private readonly maxPrimitives: number;
  private readonly resolveStyle?: (item: VectorRenderItem) => VectorStyle;
  private disposed = false;

  constructor(options: VectorRendererOptions) {
    this.width = positive(options.width, "width");
    this.height = positive(options.height, "height");
    this.background = options.background;
    const maxPrimitives = options.maxPrimitives ?? 100_000;
    if (!Number.isSafeInteger(maxPrimitives) || maxPrimitives <= 0) throw new RangeError("maxPrimitives must be a positive safe integer.");
    this.maxPrimitives = maxPrimitives;
    this.resolveStyle = options.resolveStyle;
  }

  setSize(width: number, height: number): void {
    this.assertAlive();
    const nextWidth = positive(width, "width");
    const nextHeight = positive(height, "height");
    this.width = nextWidth;
    this.height = nextHeight;
  }

  render(items: readonly VectorRenderItem[], view: VectorView): string {
    return this.renderProjected(this.project(items, view));
  }

  /** Snapshot a frame for independent SVG, hit testing or other vector consumers. */
  project(items: readonly VectorRenderItem[], view: VectorView): VectorProjection {
    this.assertAlive();
    const viewMatrix = matrix(view.viewProjectionMatrix, "viewProjectionMatrix");
    const { width, height } = this;
    const viewport = view.viewport ? { ...view.viewport } : { x: 0, y: 0, width, height };
    validateViewport(viewport, this.width, this.height);
    const depthRange = view.depthRange ?? "minus-one-to-one";
    if (depthRange !== "minus-one-to-one" && depthRange !== "zero-to-one") throw new RangeError("Unknown vector depth range.");
    const depthOrder = view.depthOrder ?? "standard";
    if (depthOrder !== "standard" && depthOrder !== "reversed") throw new RangeError("Unknown vector depth order.");
    const planes = clipPlanes(depthRange);
    const primitives: VectorPrimitive[] = [];
    let submitted = 0;
    let sequence = 0;

    const resolve = createTransformResolver();
    for (const [itemIndex, item] of items.entries()) {
      const parent = item.parent && resolve(item.parent);
      if (parent?.visible === false) continue;
      if (item.skinning !== undefined || item.instanceTransforms !== undefined) {
        throw new Error("VectorRenderer requires static, non-instanced geometry; bake skinning and instances first.");
      }
      const order = item.renderOrder ?? 0;
      if (!Number.isFinite(order)) throw new RangeError("Vector renderOrder must be finite.");
      const topology = item.geometry.topology;
      const step = topology === "triangles" ? 3 : topology === "lines" ? 2 : topology === "points" ? 1 : 0;
      if (!step) throw new Error(`Unsupported vector topology: ${String(topology)}`);
      const buffer = item.geometry.vertexBuffer;
      if (!Number.isSafeInteger(buffer.vertexCount) || buffer.vertexCount < 0) throw new RangeError("Geometry vertexCount must be a non-negative safe integer.");
      const targets = item.morphTargets;
      const packed = item.geometry.morphTargets;
      const weights = item.morphWeights ?? [];
      const targetCount = targets?.length ?? packed?.length ?? 0;
      if ((targets || item.morphWeights) && (targetCount !== weights.length || !weights.every(Number.isFinite))) {
        throw new RangeError("Vector morph targets require matching finite weights.");
      }
      for (let i = 0; i < weights.length; i++) {
        const deltas = targets ? targets[i].positions : packed![i].positions;
        if (deltas && deltas.length !== buffer.vertexCount * (targets ? 1 : 3)) throw new RangeError("Vector morph position count must match vertex count.");
      }
      const positions = item.geometry.getAttributeBuffer?.("position") ?? buffer;
      const indices = item.geometry.indexBuffer?.data;
      const count = indices?.length ?? buffer.vertexCount;
      // Both windows constrain the GPU draw. Replacing the geometry range
      // with an item override exports vertices the actual draw never submits.
      const geometryRange = drawWindow(item.geometry.drawRange, count);
      const itemRange = drawWindow(item.drawRange, count);
      const start = Math.max(geometryRange.start, itemRange.start);
      const end = Math.min(geometryRange.end, itemRange.end);
      const primitiveCount = Math.floor(Math.max(0, end - start) / step);
      submitted += primitiveCount;
      if (submitted > this.maxPrimitives) throw new RangeError(`VectorRenderer exceeds its ${this.maxPrimitives} primitive budget.`);
      const model = item.modelViewProjectionMatrix
        ? matrix(item.modelViewProjectionMatrix, "modelViewProjectionMatrix")
        : multiply(parent ? multiply(viewMatrix, parent.matrix) : viewMatrix, matrix(item.modelMatrix ?? IDENTITY, "modelMatrix"));
      const transform = multiply(model, matrix(item.geometryMatrix ?? IDENTITY, "geometryMatrix"));
      if (!transform.every(Number.isFinite)) throw new RangeError("Vector transformation overflowed.");
      const style = validateStyle({ ...this.resolveStyle?.(item), ...item.style });

      const pointAt = (streamIndex: number): ClipPoint => {
        const vertexIndex = indices ? indices[streamIndex] : streamIndex;
        if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= buffer.vertexCount) throw new RangeError(`Vector vertex index ${vertexIndex} is out of range.`);
        const position = positions.getDecodedAttribute
          ? positions.getDecodedAttribute(vertexIndex, "position")
          : positions.getAttribute(vertexIndex, "position");
        if (position.length < 3 || ![position[0], position[1], position[2]].every(Number.isFinite)) throw new RangeError("Vector positions must contain three finite numbers.");
        if (!weights.length) return transformPoint(transform, position);
        const morphed = position.slice(0, 3);
        for (let i = 0; i < weights.length; i++) {
          if (targets && !targets[i].positions) continue;
          const delta = targets ? targets[i].positions![vertexIndex] : packed![i].positions;
          const offset = targets ? 0 : vertexIndex * 3;
          for (let axis = 0; axis < 3; axis++) {
            const value = delta?.[offset + axis];
            if (!Number.isFinite(value)) throw new RangeError("Invalid vector morph position delta.");
            morphed[axis] += value * weights[i];
          }
        }
        return transformPoint(transform, morphed);
      };

      for (let index = start; index + step <= end; index += step) {
        const points: ClipPoint[] = [];
        for (let offset = 0; offset < step; offset++) points.push(pointAt(index + offset));
        const clipped = topology === "triangles" ? clipPolygon(points, planes)
          : topology === "lines" ? clipLine(points[0], points[1], planes)
          : planes.every((plane) => clipDistance(plane, points[0]) >= 0) ? points : [];
        if (clipped.length < step) continue;
        const vertices = clipped.map((point) => project(point, viewport));
        const depth = vertices.reduce((sum, vertex) => sum + vertex[2], 0) / vertices.length;
        primitives.push({ topology, vertices, style, itemIndex, order, depth, sequence: sequence++ });
      }
    }
    primitives.sort((a, b) => a.order - b.order || (depthOrder === "reversed" ? a.depth - b.depth : b.depth - a.depth) || a.sequence - b.sequence);
    return { width, height, viewport, primitives };
  }

  /** Serialize an existing snapshot without reading the source geometry again. */
  renderProjected(frame: VectorProjection): string {
    this.assertAlive();
    const { width, height, viewport, primitives } = frame;
    const bg = this.background === undefined ? "" : `<rect width="100%" height="100%" fill="${escapeAttribute(this.background)}"/>`;
    const shapes = primitives.map((primitive) => {
      const { tag, attributes } = shape(primitive);
      const fields = Object.entries(attributes).map(([key, value]) => `${key}="${escapeAttribute(value)}"`);
      return `<${tag} ${fields.join(" ")}/>`;
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}" height="${number(height)}" viewBox="0 0 ${number(width)} ${number(height)}">${bg}<svg x="${number(viewport.x)}" y="${number(viewport.y)}" width="${number(viewport.width)}" height="${number(viewport.height)}" viewBox="${viewBox(viewport)}" overflow="hidden">${shapes.join("")}</svg></svg>`;
  }

  /** Replace a dedicated caller-owned SVG's content. The surface itself and
   * its event listeners survive updates. Build off-tree before publishing. */
  updateSurface(surface: SVGSVGElement, frame: VectorProjection): void {
    this.assertAlive();
    const { width, height, viewport } = frame;
    const node = (tag: string, attributes: Record<string, string>) => {
      const element = surface.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key, value] of Object.entries(attributes)) {
        validateXML(value);
        element.setAttribute(key, value);
      }
      return element;
    };
    const layer = node("svg", {
      x: number(viewport.x), y: number(viewport.y), width: number(viewport.width), height: number(viewport.height),
      viewBox: viewBox(viewport), overflow: "hidden"
    });
    for (const primitive of frame.primitives) {
      const { tag, attributes } = shape(primitive);
      layer.appendChild(node(tag, attributes));
    }
    const children = this.background === undefined ? [layer] : [node("rect", { width: "100%", height: "100%", fill: this.background }), layer];
    surface.setAttribute("width", number(width));
    surface.setAttribute("height", number(height));
    surface.setAttribute("viewBox", `0 0 ${number(width)} ${number(height)}`);
    surface.replaceChildren(...children);
  }

  dispose(): void { this.disposed = true; }
  private assertAlive(): void { if (this.disposed) throw new Error("VectorRenderer is disposed."); }
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive and finite.`);
  return value;
}

function validateViewport(view: VectorViewport, width: number, height: number): void {
  if (![view.x, view.y, view.width, view.height].every(Number.isFinite) || view.x < 0 || view.y < 0 || view.width <= 0 || view.height <= 0 || view.x + view.width > width || view.y + view.height > height) throw new RangeError("Vector viewport must fit within the renderer size.");
}

function drawWindow(range: VectorGeometry["drawRange"], available: number): { start: number; end: number } {
  if (!Number.isSafeInteger(available) || available < 0) throw new RangeError("Geometry index count must be a non-negative safe integer.");
  if (!range) return { start: 0, end: available };
  if (!Number.isSafeInteger(range.start) || range.start < 0 || !Number.isSafeInteger(range.count) || range.count < 0) throw new RangeError("Vector draw range must contain non-negative safe integers.");
  // Avoid adding two safe integers whose sum is no longer exactly representable.
  const start = Math.min(available, range.start);
  return { start, end: start + Math.min(range.count, available - start) };
}

function transformPoint(m: readonly number[], p: readonly number[]): ClipPoint {
  const [x, y, z] = p;
  const result: ClipPoint = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  if (!result.every(Number.isFinite)) throw new RangeError("Transformed vector position is not finite.");
  return result;
}

type ClipPlane = (point: ClipPoint) => number;
function clipPlanes(depthRange: NonNullable<VectorView["depthRange"]>): readonly ClipPlane[] {
  return [(p) => p[3] - CLIP_EPSILON, (p) => p[3] + p[0], (p) => p[3] - p[0], (p) => p[3] + p[1], (p) => p[3] - p[1], (p) => depthRange === "zero-to-one" ? p[2] : p[3] + p[2], (p) => p[3] - p[2]];
}

function interpolate(a: ClipPoint, b: ClipPoint, t: number): ClipPoint {
  const s = 1 - t;
  return [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t, a[3] * s + b[3] * t];
}

function clipDistance(plane: ClipPlane, point: ClipPoint): number {
  const distance = plane(point);
  if (!Number.isFinite(distance)) throw new RangeError("Vector clipping overflowed.");
  return distance;
}

// Endpoints straddle the plane. Scaling first avoids overflowing the sum of
// large finite signed distances while computing their intersection fraction.
function intersectionFraction(first: number, second: number): number {
  const a = Math.abs(first), b = Math.abs(second);
  const scale = Math.max(a, b);
  return (a / scale) / (a / scale + b / scale);
}

function clipPolygon(input: readonly ClipPoint[], planes: readonly ClipPlane[]): ClipPoint[] {
  let result = [...input];
  for (const plane of planes) {
    if (result.length === 0) break;
    const next: ClipPoint[] = [];
    let previous = result[result.length - 1];
    let previousDistance = clipDistance(plane, previous);
    for (const current of result) {
      const distance = clipDistance(plane, current);
      if ((distance >= 0) !== (previousDistance >= 0)) next.push(interpolate(previous, current, intersectionFraction(previousDistance, distance)));
      if (distance >= 0) next.push(current);
      previous = current;
      previousDistance = distance;
    }
    result = next;
  }
  return result;
}

function clipLine(first: ClipPoint, second: ClipPoint, planes: readonly ClipPlane[]): ClipPoint[] {
  let a = first, b = second;
  for (const plane of planes) {
    const da = clipDistance(plane, a), db = clipDistance(plane, b);
    if (da < 0 && db < 0) return [];
    if (da < 0) a = interpolate(a, b, intersectionFraction(da, db));
    else if (db < 0) b = interpolate(a, b, intersectionFraction(da, db));
  }
  return [a, b];
}

function project(point: ClipPoint, view: VectorViewport): readonly [number, number, number] {
  return [view.x + (point[0] / point[3] * 0.5 + 0.5) * view.width, view.y + (0.5 - point[1] / point[3] * 0.5) * view.height, point[2] / point[3]];
}

function validateStyle(style: VectorStyle): VectorStyle {
  if (style.opacity !== undefined && (!Number.isFinite(style.opacity) || style.opacity < 0 || style.opacity > 1)) throw new RangeError("Vector opacity must be in [0, 1].");
  if (style.strokeWidth !== undefined && (!Number.isFinite(style.strokeWidth) || style.strokeWidth < 0)) throw new RangeError("Vector strokeWidth must be finite and non-negative.");
  if (style.pointSize !== undefined) positive(style.pointSize, "pointSize");
  if (style.lineCap !== undefined && !["butt", "round", "square"].includes(style.lineCap)) throw new RangeError("Unknown vector line cap.");
  if (style.lineJoin !== undefined && !["miter", "round", "bevel"].includes(style.lineJoin)) throw new RangeError("Unknown vector line join.");
  return style;
}

function viewBox(viewport: VectorViewport): string {
  return [viewport.x, viewport.y, viewport.width, viewport.height].map(number).join(" ");
}

function shape({ topology, vertices, style }: VectorPrimitive): { tag: string; attributes: Record<string, string> } {
  validateStyle(style);
  const tag = topology === "points" ? "circle" : topology === "triangles" ? "polygon" : "polyline";
  const coordinates: Record<string, string> = topology === "points"
    ? { cx: number(vertices[0][0]), cy: number(vertices[0][1]), r: number((style.pointSize ?? 4) / 2) }
    : { points: vertices.map(([x, y]) => `${number(x)},${number(y)}`).join(" ") };
  return { tag, attributes: {
    ...coordinates,
    fill: style.fill ?? (topology === "lines" ? "none" : "#fff"),
    stroke: style.stroke ?? (topology === "lines" ? "#fff" : "none"),
    "stroke-width": number(style.strokeWidth ?? 1), opacity: number(style.opacity ?? 1),
    "stroke-linecap": style.lineCap ?? "butt", "stroke-linejoin": style.lineJoin ?? "miter"
  } };
}

function validateXML(value: string): void {
  // XML cannot represent NUL, most controls or unpaired UTF-16 surrogates,
  // even as character references. Reject them instead of returning a broken SVG.
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (!(code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) {
      throw new RangeError("Vector SVG attributes must contain valid XML characters.");
    }
  }
}

function escapeAttribute(value: string): string {
  validateXML(value);
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Fixed decimal places round sufficiently small valid dimensions to zero.
function number(value: number): string { return String(Number(value.toPrecision(12))); }
