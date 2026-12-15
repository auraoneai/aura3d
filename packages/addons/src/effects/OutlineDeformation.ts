import type { OutlineMask } from "./OutlineCutout";
import { identityMat4, invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import { applyMorphTargets, MAX_SKINNING_JOINTS, type Geometry, type RenderItem, type VertexBuffer } from "@aura3d/rendering";

function affine(values: RenderItem["modelMatrix"]): Mat4 {
  if (!values) return identityMat4();
  if (values.length !== 16 || !values.every(Number.isFinite) || values[3] !== 0 || values[7] !== 0 || values[11] !== 0 || values[15] !== 1) {
    throw new Error("World-space outline width requires finite affine matrices");
  }
  return Array.from(values) as Mat4;
}

export interface OutlineViewport {
  /** Dimensions in framebuffer pixels. Supply the current raster matrix unless
   * each item overrides its modelViewProjectionMatrix. */
  readonly width: number;
  readonly height: number;
  readonly viewProjectionMatrix?: Float32Array | readonly number[];
}

function screenProjection(item: RenderItem, viewport: OutlineViewport) {
  const { width, height, viewProjectionMatrix } = viewport;
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid outline viewport dimensions");
  const matrix = item.modelViewProjectionMatrix ?? viewProjectionMatrix;
  if (!matrix || matrix.length !== 16 || !matrix.every(Number.isFinite)) throw new Error("Screen outline requires a finite projection");
  const projection = Array.from(matrix) as Mat4;
  const mvp = item.modelViewProjectionMatrix ? projection : multiplyMat4(projection, affine(item.modelMatrix));
  const clip = multiplyMat4(mvp, affine(item.geometryMatrix));
  return { width, height, clip, inverse: invertMat4(clip) };
}

function vertexBuffer(geometry: Geometry, semantic: "position" | "normal" | "joints" | "weights" | "joints1" | "weights1" | "uv" | "uv1" | "color"): VertexBuffer {
  const buffer = geometry.getAttributeBuffer(semantic);
  if (buffer.format.streams.find((stream) => stream.slot === buffer.bufferSlot)?.stepMode !== "vertex") {
    throw new Error(`Outline requires per-vertex ${semantic} data`);
  }
  return buffer;
}

function skinStreams(geometry: Geometry, skin: RenderItem["skinning"]) {
  if (!skin) return [];
  if (!Number.isSafeInteger(skin.jointCount) || skin.jointCount < 1 || skin.jointCount > MAX_SKINNING_JOINTS ||
      skin.matrices.length !== skin.jointCount * 16 || !skin.matrices.every(Number.isFinite)) {
    throw new Error("Invalid outline skinning palette");
  }
  const attributes = geometry.vertexBuffer.format;
  if (attributes.hasAttribute("joints1") !== !!skin.extraInfluences || attributes.hasAttribute("weights1") !== !!skin.extraInfluences) {
    throw new Error("Outline skinning influence count does not match geometry");
  }
  const sets = [{ joints: "joints", weights: "weights" }, { joints: "joints1", weights: "weights1" }] as const;
  return sets.slice(0, skin.extraInfluences ? 2 : 1).map(({ joints, weights }) => {
    if (!attributes.hasAttribute(joints) || !attributes.hasAttribute(weights) ||
        attributes.getAttribute(joints).components !== 4 || attributes.getAttribute(weights).components !== 4) {
      throw new Error("Outline skinning requires four joint indices and weights per set");
    }
    return { joints, weights, indices: vertexBuffer(geometry, joints), factors: vertexBuffer(geometry, weights) };
  });
}

/**
 * CPU snapshot of the same morph → skin order as the shared forward and depth shaders.
 * The shell keeps the model and geometry matrices but no second deformation binding.
 */
export function writeOutlineVertices(item: RenderItem, output: VertexBuffer, width: number, world: boolean, mask?: OutlineMask, viewport?: OutlineViewport): void {
  const { morphTargets, morphWeights, skinning } = item;
  if ((world || viewport) && item.instanceTransforms) throw new Error("World and screen outline widths need separate draws for instance transforms");
  const screen = viewport && screenProjection(item, viewport);
  const inverse = world ? invertMat4(multiplyMat4(affine(item.modelMatrix), affine(item.geometryMatrix))) : undefined;
  if ((morphTargets || morphWeights) && (!morphWeights || !morphTargets || morphTargets.length !== morphWeights.length || !morphWeights.every(Number.isFinite))) {
    throw new Error("Outline morph targets require matching finite weights");
  }
  const count = output.vertexCount;
  morphTargets?.forEach((target, i) => {
    if (!morphWeights![i]) return;
    for (const channel of [target.positions, target.normals]) {
      if (channel?.length && (channel.length !== count || channel.some((delta) => delta.length !== 3 || !delta.every(Number.isFinite)))) {
        throw new Error("Outline morph positions and normals require a finite vec3 per vertex");
      }
    }
  });
  const posed = morphTargets?.length && morphWeights?.some((weight) => weight !== 0)
    ? applyMorphTargets(item.geometry, morphTargets, morphWeights) : undefined;
  try {
    const geometry = posed ?? item.geometry;
    const positions = vertexBuffer(geometry, "position");
    const normals = vertexBuffer(geometry, "normal");
    const uv = mask?.uv;
    const uvs = uv && vertexBuffer(geometry, uv);
    const colors = mask?.vertexAlpha && vertexBuffer(geometry, "color");
    const streams = skinStreams(geometry, skinning);
    for (let i = 0; i < count; i++) {
      const p = positions.getDecodedAttribute(i, "position");
      const n = normals.getDecodedAttribute(i, "normal");
      let x = p[0]!, y = p[1]!, z = p[2]!, nx = n[0]!, ny = n[1]!, nz = n[2]!;
      if (skinning) {
        let total = 0, sx = 0, sy = 0, sz = 0, dx = 0, dy = 0, dz = 0;
        const m = skinning.matrices;
        for (const set of streams) {
          const joints = set.indices.getDecodedAttribute(i, set.joints);
          const weights = set.factors.getDecodedAttribute(i, set.weights);
          for (let slot = 0; slot < 4; slot++) {
            const joint = joints[slot]!, weight = weights[slot]!;
            if (!Number.isInteger(joint) || joint < 0 || joint >= skinning.jointCount || !Number.isFinite(weight) || weight < 0) {
              throw new Error(`Invalid outline joint or weight at vertex ${i}`);
            }
            if (!weight) continue;
            const j = joint * 16;
            total += weight;
            sx += weight * (m[j]! * x + m[j + 4]! * y + m[j + 8]! * z + m[j + 12]!);
            sy += weight * (m[j + 1]! * x + m[j + 5]! * y + m[j + 9]! * z + m[j + 13]!);
            sz += weight * (m[j + 2]! * x + m[j + 6]! * y + m[j + 10]! * z + m[j + 14]!);
            dx += weight * (m[j]! * nx + m[j + 4]! * ny + m[j + 8]! * nz);
            dy += weight * (m[j + 1]! * nx + m[j + 5]! * ny + m[j + 9]! * nz);
            dz += weight * (m[j + 2]! * nx + m[j + 6]! * ny + m[j + 10]! * nz);
          }
        }
        // Match a3dDeform's zero-weight guard and unnormalized quantized skin weights.
        if (total > 0.0001) {
          x = sx; y = sy; z = sz;
          nx = dx; ny = dy; nz = dz;
        }
      }
      // Transform the normal by inverse-transpose, then pull just the world
      // displacement back through the inverse. This also handles shear.
      const m = inverse;
      if (m) {
        const wx = m[0] * nx + m[1] * ny + m[2] * nz;
        const wy = m[4] * nx + m[5] * ny + m[6] * nz;
        nz = m[8] * nx + m[9] * ny + m[10] * nz;
        nx = wx; ny = wy;
      }
      const length = Math.hypot(nx, ny, nz);
      if (!Number.isFinite(length) || length < 1e-12) throw new Error(`Outline vertex ${i} has a zero or non-finite normal`);
      if (screen) {
        // Transform the posed tangent plane by inverse transpose. Its XY
        // coefficients are the normal in NDC. Normalize in the pixel grid,
        // then pull the offset through the inverse at the same clip depth.
        const { clip, inverse: inv } = screen;
        const plane = -(nx * x + ny * y + nz * z);
        const dx = (inv[0] * nx + inv[1] * ny + inv[2] * nz + inv[3] * plane) / screen.width;
        const dy = (inv[4] * nx + inv[5] * ny + inv[6] * nz + inv[7] * plane) / screen.height;
        const projected = Math.hypot(dx, dy);
        const w = clip[3] * x + clip[7] * y + clip[11] * z + clip[15];
        if (projected > 1e-12) {
          const scale = 2 * width * w / projected;
          const u = dx * scale / screen.width, v = dy * scale / screen.height;
          const divisor = 1 + inv[3] * u + inv[7] * v;
          x = (x + inv[0] * u + inv[4] * v) / divisor;
          y = (y + inv[1] * u + inv[5] * v) / divisor;
          z = (z + inv[2] * u + inv[6] * v) / divisor;
        }
      } else {
        const d = width / length;
        x += d * (m ? m[0] * nx + m[4] * ny + m[8] * nz : nx);
        y += d * (m ? m[1] * nx + m[5] * ny + m[9] * nz : ny);
        z += d * (m ? m[2] * nx + m[6] * ny + m[10] * nz : nz);
      }
      if (![x, y, z].every(Number.isFinite)) throw new Error(`Invalid outline position at vertex ${i}`);
      output.setAttribute(i, "position", [x, y, z]);
      if (uv && uvs && mask?.texture) {
        const source = uvs.getDecodedAttribute(i, uv);
        output.setAttribute(i, "uv", mask.texture.transformUV([source[0]!, source[1]!]));
      }
      if (mask) output.setAttribute(i, "color", [1, 1, 1, colors ? colors.getDecodedAttribute(i, "color")[3]! : 1]);
    }
  } finally {
    posed?.dispose();
  }
}
