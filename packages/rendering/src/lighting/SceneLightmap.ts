import { Box3, Ray, Vector3 } from "@aura3d/math";
import { DirectionalLight, Light, PointLight, toMathMat4, type Scene, type SceneGeometrySource, type SceneNode } from "@aura3d/scene";
import type { NativeBakeAtlas, NativeBakeLight, NativeBakeLightmapOptions, NativeBakeVec3 } from "./NativeLightBaking.js";

export interface SceneLightmapOptions {
  readonly scene: Scene;
  /** A visible, static, uninstanced mesh whose geometry already has atlas UVs. */
  readonly receiver: SceneNode;
  readonly atlas: NativeBakeAtlas;
  /** Resolve packed local geometry using the render library's geometry key. */
  readonly geometry: (key: string, node: SceneNode) => SceneGeometrySource & {
    readonly uv1s?: ArrayLike<number>;
    readonly normals?: ArrayLike<number>;
  };
  /** Broad-phase mesh bounds tests before two-sided triangle tests. Defaults to true. */
  readonly accelerated?: boolean;
  readonly bias?: number;
  /** Radians. Progressive samples integrate directional emitters over this cone. */
  readonly angularRadius?: number;
  readonly signal?: AbortSignal;
  /** Supply a new revision when external lighting data changes. */
  readonly revision?: () => string | number;
  /** Sample index starts at zero and restarts when the scene changes. */
  readonly indirect?: (position: NativeBakeVec3, normal: NativeBakeVec3, sample: number) => NativeBakeVec3;
}

interface Blocker {
  readonly bounds: Box3;
  readonly vertices: Vector3[];
  readonly indices: Uint32Array;
}

function same(a?: ArrayLike<number>, b?: ArrayLike<number>): boolean {
  if (!a || !b || a.length !== b.length) return a === b;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Equal solid angle low-discrepancy samples around a directional light. */
function sampleSun(light: NativeBakeLight, radius: number, index: number): NativeBakeLight {
  if (!radius || light.type !== "directional") return light;
  const axis = new Vector3(...light.directionToLight);
  const tangent = axis.cross(Math.abs(axis.y) < 0.9 ? new Vector3(0,1,0) : new Vector3(1,0,0)).normalize();
  const bitangent = axis.cross(tangent);
  let u = 0;
  for (let bits = Math.floor(index / 2) + 1, scale = 0.5; bits; bits = Math.floor(bits / 2), scale *= 0.5) u += (bits % 2) * scale;
  // Pair complementary radii to preserve the cone mean on unoccluded axial surfaces.
  if (index % 2) u = 1 - u;
  const z = 1 - u * (1 - Math.cos(radius));
  const r = Math.sqrt(1 - z*z);
  const angle = index * Math.PI * (3 - Math.sqrt(5));
  const direction = axis.multiplyScalar(z)
    .add(tangent.multiplyScalar(r * Math.cos(angle)))
    .add(bitangent.multiplyScalar(r * Math.sin(angle)));
  return { ...light, directionToLight: direction.toArray() };
}

/** Snapshot the rendered geometry and current direct lighting. */
export function snapshotLightmap(options: SceneLightmapOptions) {
  const { scene, receiver, atlas, accelerated = true, bias = 1e-5, angularRadius = 0 } = options;
  if (atlas.uvChannel !== 1) throw new RangeError("A scene lightmap requires secondary UV1");
  if (!(bias >= 0 && Number.isFinite(bias))) throw new RangeError("Invalid lightmap ray bias");
  if (!(angularRadius >= 0 && angularRadius <= Math.PI / 2)) throw new RangeError("Invalid lightmap angular radius");
  const blockers: Blocker[] = [];
  const lights: NativeBakeLight[] = [];
  const shadows: boolean[] = [];
  const buffers: ArrayLike<number>[] = [];
  let mesh: NativeBakeLightmapOptions["mesh"] | undefined;
  let triangles = 0;
  scene.update();
  scene.root.traverseVisible(node => {
    if (node instanceof Light) {
      const color: NativeBakeVec3 = node.color instanceof Vector3 ? node.color.toArray() : node.color;
      const intensity = node.intensity;
      if (node instanceof DirectionalLight) {
        const [x, y, z] = node.getDirection();
        lights.push({ type: "directional", color, intensity, directionToLight: [-x, -y, -z] });
      } else if (node instanceof PointLight && node.decay === 2) {
        lights.push({ type: "point", color, intensity, position: node.getWorldPosition(), range: node.range });
      } else {
        throw new RangeError("Scene baking supports directional and inverse-square point lights");
      }
      shadows.push(node.castsShadow && receiver.renderable?.receiveShadow === true);
    }
    const draw = node.renderable;
    if (!draw || (node !== receiver && !draw.castShadow)) return;
    if (draw.skinning || draw.instanceTransforms || draw.morphWeights.some(weight => weight !== 0)) {
      throw new RangeError("Scene lightmaps require static, uninstanced geometry");
    }
    const source = options.geometry(draw.geometry, node);
    const count = source.positions.length / 3;
    const length = source.indices?.length ?? count;
    triangles += length / 3;
    if (!Number.isInteger(count) || count < 3 || count > 786432 || length < 3 || length % 3 || triangles > 262144) {
      throw new RangeError("Invalid or oversized lightmap geometry");
    }
    const world = toMathMat4(node.transform.worldMatrix);
    const vertices: Vector3[] = [];
    const positions = new Float64Array(count * 3);
    for (let i = 0; i < count; i++) {
      const point = world.transformPoint(Vector3.fromArray(source.positions, i * 3));
      if (![point.x, point.y, point.z].every(Number.isFinite)) throw new RangeError("Invalid lightmap position");
      vertices.push(point);
      positions.set(point.toArray(), i * 3);
    }
    const indices = new Uint32Array(length);
    for (let i = 0; i < length; i++) {
      const index = source.indices ? source.indices[i]! : i;
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError("Invalid lightmap index");
      indices[i] = index;
    }
    buffers.push(positions, indices);
    if (draw.castShadow) blockers.push({ vertices, indices, bounds: Box3.fromPoints(vertices) });
    if (node === receiver) {
      if (!source.uv1s || source.uv1s.length !== count * 2) throw new RangeError("Missing or incomplete secondary UV1");
      const uvs = Float64Array.from(source.uv1s);
      let normals: Float64Array | undefined;
      if (source.normals) {
        if (source.normals.length !== positions.length) throw new RangeError("Incomplete lightmap normals");
        const inv = node.transform.inverseWorldMatrix;
        normals = new Float64Array(positions.length);
        for (let i = 0; i < positions.length; i += 3) {
          const { x, y, z } = Vector3.fromArray(source.normals, i);
          const n = new Vector3(
            inv[0]*x + inv[1]*y + inv[2]*z, inv[4]*x + inv[5]*y + inv[6]*z, inv[8]*x + inv[9]*y + inv[10]*z
          ).normalize();
          normals.set(n.toArray(), i);
        }
        buffers.push(normals);
      }
      buffers.push(uvs);
      mesh = { positions, indices, uvs, normals };
    }
  });
  if (!mesh) throw new RangeError("Lightmap receiver must be a visible mesh in the scene");
  const receiverMesh: NativeBakeLightmapOptions["mesh"] = mesh;
  const signature = JSON.stringify([lights, shadows, atlas, bias, angularRadius, receiver.renderable?.castShadow, options.revision?.()]);
  const visibility: NonNullable<NativeBakeLightmapOptions["visibility"]> = (position, direction, distance, index) => {
    if (!shadows[index]) return 1;
    const ray = new Ray(new Vector3(...position), new Vector3(...direction));
    for (const { vertices, bounds, indices } of blockers) {
      if (accelerated && !ray.intersectsBox(bounds)) continue;
      for (let i = 0; i < indices.length; i += 3) {
        const hit = ray.intersectTriangle(vertices[indices[i]!]!, vertices[indices[i+1]!]!, vertices[indices[i+2]!]!);
        if (!hit) continue;
        const t = hit.subtract(ray.origin).dot(ray.direction);
        if (t > bias && t < distance) return 0;
      }
    }
    return 1;
  };
  return {
    signature, buffers, blockers,
    matches(previous: { signature: string; buffers: ArrayLike<number>[]; blockers: Blocker[] }) {
      return previous.signature === signature && previous.buffers.length === buffers.length &&
        buffers.every((b, i) => same(b, previous.buffers[i])) && previous.blockers.length === blockers.length;
    },
    sample(index: number): NativeBakeLightmapOptions {
      const indirect = options.indirect;
      return { mesh: receiverMesh, atlas, lights: lights.map(light => sampleSun(light, angularRadius, index)), visibility, signal: options.signal,
        indirect: indirect ? (p, n) => indirect(p, n, index) : undefined };
    }
  };
}
