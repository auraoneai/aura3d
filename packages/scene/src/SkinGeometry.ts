import { Bounds3 } from "./Bounds.js";
import type { Vec3 } from "./MathTypes.js";
import type { Renderable } from "./Renderable.js";

/** Structural subset of @aura3d/animation Skeleton. The skeleton owns its inverse binds. */
export interface MeshSkeleton {
  readonly bones: readonly unknown[];
  calculateInverses(): void;
  matrixPaletteBuffer(): Float32Array;
  pose(): void;
}

type Semantic = "position" | "joints" | "joints1" | "weights" | "weights1";

/** Pass the same @aura3d/rendering Geometry that the renderable's geometry key resolves to. */
export interface SkinGeometry {
  readonly vertexBuffer: {
    readonly vertexCount: number;
    readonly format: {
      hasAttribute(name: Semantic): boolean;
      getAttribute(name: Semantic): { readonly type: string; readonly normalized: boolean; readonly components: number };
    };
  };
  getAttributeBuffer(name: Semantic): {
    getDecodedAttribute(vertex: number, name: Semantic): readonly number[];
    setAttribute(vertex: number, name: Semantic, values: readonly number[]): void;
  };
}

type Palette = NonNullable<Renderable["skinning"]>;

/** Borrow the geometry just like its renderable key. Clones share buffers, never the pose. */
export class SkinStreams {
  readonly #geometry: SkinGeometry;
  readonly extra: boolean;

  constructor(geometry: SkinGeometry) {
    this.#geometry = geometry;
    const { format } = geometry.vertexBuffer;
    this.extra = format.hasAttribute("weights1");
    if (this.extra !== format.hasAttribute("joints1")) throw new Error("Skin geometry requires both joints1 and weights1.");
    for (const name of ["position", "joints", "weights", "joints1", "weights1"] as const) {
      if (!this.extra && name.endsWith("1")) continue;
      if (!format.hasAttribute(name) || format.getAttribute(name).components !== (name === "position" ? 3 : 4)) {
        throw new Error(`Invalid skin attribute ${name}.`);
      }
    }
  }

  clone(): SkinStreams {
    return new SkinStreams(this.#geometry);
  }

  private read(vertex: number, name: Semantic): readonly number[] {
    return this.#geometry.getAttributeBuffer(name).getDecodedAttribute(vertex, name);
  }

  private weights(vertex: number): number[] {
    const weights = [...this.read(vertex, "weights")];
    if (this.extra) weights.push(...this.read(vertex, "weights1"));
    if (weights.some(value => !Number.isFinite(value) || value < 0)) throw new RangeError("Skin weights must be finite and nonnegative.");
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum === 0) weights[0] = 1;
    else for (let i = 0; i < weights.length; i++) weights[i] = weights[i]! / sum;
    return weights;
  }

  normalize(jointCount?: number): void {
    const geometry = this.#geometry;
    const format = geometry.vertexBuffer.format;
    const scale = (name: Semantic) => {
      const { type, normalized } = format.getAttribute(name);
      if (type === "float32" || type === "float16") return 1;
      if (normalized && type === "uint8") return 255;
      if (normalized && type === "uint16") return 65535;
      throw new Error("Skin weights require floats or normalized unsigned bytes or shorts.");
    };
    const units = scale("weights");
    if (this.extra && units !== scale("weights1")) throw new Error("Skin weights require matching precision.");
    const rows = Array.from({ length: geometry.vertexBuffer.vertexCount }, (_, vertex) => {
      const weights = this.weights(vertex);
      if (jointCount !== undefined) {
        const joints = [...this.read(vertex, "joints")];
        if (this.extra) joints.push(...this.read(vertex, "joints1"));
        if (joints.some((joint, i) => weights[i] && (!Number.isInteger(joint) || joint < 0 || joint >= jointCount))) {
          throw new RangeError("Skin joint outside palette.");
        }
      }
      return weights;
    });
    rows.forEach((weights, vertex) => {
      // Quantize cumulative endpoints so the raw integer sum is exactly the full range.
      if (units > 1) {
        let cumulative = 0, previous = 0;
        for (let i = 0; i < weights.length; i++) {
          cumulative += weights[i]!;
          const end = Math.round(cumulative * units);
          weights[i] = end - previous;
          previous = end;
        }
      }
      geometry.getAttributeBuffer("weights").setAttribute(vertex, "weights", weights.slice(0, 4));
      if (this.extra) geometry.getAttributeBuffer("weights1").setAttribute(vertex, "weights1", weights.slice(4));
    });
  }

  deform(vertex: number, palette: Palette, position?: Readonly<Vec3>): Vec3 {
    const [x, y, z] = position ?? this.read(vertex, "position");
    const joints = [...this.read(vertex, "joints")];
    if (this.extra) joints.push(...this.read(vertex, "joints1"));
    const weights = this.weights(vertex);
    const result: Vec3 = [0, 0, 0];
    const m = palette.matrices;
    for (let slot = 0; slot < weights.length; slot++) {
      const weight = weights[slot]!;
      if (!weight) continue;
      const joint = joints[slot]!;
      if (!Number.isInteger(joint) || joint < 0 || joint >= palette.jointCount) throw new RangeError("Skin joint outside palette.");
      for (let axis = 0; axis < 3; axis++) {
        const i = joint * 16 + axis;
        result[axis] = result[axis]! + weight * (m[i]! * x! + m[i + 4]! * y! + m[i + 8]! * z! + m[i + 12]!);
      }
    }
    return result;
  }

  bounds(palette: Palette): Bounds3 {
    const bounds = new Bounds3();
    for (let i = 0; i < this.#geometry.vertexBuffer.vertexCount; i++) bounds.includePoint(this.deform(i, palette));
    return bounds;
  }
}
