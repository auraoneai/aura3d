import { describe, expect, it, vi } from "vitest";
import {
  createAuraTextGeometry,
  parseTypeface,
  type AuraTypefaceData,
} from "../../../packages/engine/src/public/geometry-tools";
import {
  buildMeshletHierarchy,
  buildWebGL2MeshletDrawCommands,
  drawMeshletsWebGL2,
  meshletConeBackfaceCulled,
  selectVisibleMeshlets,
} from "../../../packages/rendering/src/webgpu/MeshletHierarchy";
import {
  createShadowPassResolver,
  shadowViewer,
  type ShadowPassLike,
  type ShadowViewerWebGL2Context,
} from "../../../packages/engine/src/agent-api/nodes/shadowViewer";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { createXRInputRig } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import { nearestHandHit, type XRHandTarget } from "../../../packages/engine/src/agent-api/xr/XRHandPointer";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const FONT: AuraTypefaceData = {
  familyName: "ParityFont",
  resolution: 1000,
  boundingBox: { yMin: -200, yMax: 1000 },
  underlineThickness: 50,
  glyphs: {
    A: { ha: 600, o: "m 50 0 l 550 0 l 550 700 l 50 700 l 50 0" },
    B: { ha: 400, o: "m 50 0 l 350 0 l 350 700 l 50 700 l 50 0" },
    // Self-crossing figure-8 / bow-tie glyph (symmetric zero-net-area AND uneven)
    X: { ha: 500, o: "m 0 0 l 400 400 l 400 0 l 0 400 l 0 0" },
    Y: { ha: 500, o: "m 0 0 l 400 400 l 400 0 l 0 200 l 0 0" },
  },
};

function makeGridScene(cols: number, rows: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) {
      positions.push((x / cols) * 1.6 - 0.8, (y / rows) * 1.6 - 0.8, 0);
    }
  }
  const stride = cols + 1;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i0 = y * stride + x;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices.push(i0, i1, i3, i0, i3, i2);
    }
  }
  const triCount = indices.length / 3;
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    triangleMaterials: new Uint32Array(triCount),
    materials: [{ baseColor: [1, 1, 1, 1] as const }],
  };
}

function mockGL2() {
  const calls: string[] = [];
  const programs = new Set<object>();
  const vaos = new Set<object>();
  const buffers = new Set<object>();
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TRIANGLES: 0x0004,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    UNSIGNED_INT: 0x1405,
    UNSIGNED_SHORT: 0x1403,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    VIEWPORT: 0x0ba2,
    CURRENT_PROGRAM: 0x8b8d,
    VERTEX_ARRAY_BINDING: 0x85b5,
    drawingBufferHeight: 600,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn((_s: unknown, src: string) => { calls.push(`shader:${src.includes("sampler2DArray") ? "array" : src.includes("gl_VertexID") ? "vs" : "2d"}`); }),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ""),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => { const p = {}; programs.add(p); return p; }),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ""),
    deleteProgram: vi.fn((p: object) => { programs.delete(p); }),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn((_p: unknown, name: string) => ({ name })),
    uniform1i: vi.fn((loc: { name: string }, val: number) => { calls.push(`uniform:${loc.name}=${val}`); }),
    createVertexArray: vi.fn(() => { const v = {}; vaos.add(v); return v; }),
    bindVertexArray: vi.fn(),
    deleteVertexArray: vi.fn((v: object) => { vaos.delete(v); }),
    createBuffer: vi.fn(() => { const b = {}; buffers.add(b); return b; }),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    deleteBuffer: vi.fn((b: object) => { buffers.delete(b); }),
    activeTexture: vi.fn(),
    bindTexture: vi.fn((target: number) => { calls.push(`bindTexture:${target === 0x8c1a ? "2d_array" : "2d"}`); }),
    viewport: vi.fn((x: number, y: number, w: number, h: number) => { calls.push(`viewport:${x},${y},${w},${h}`); }),
    disable: vi.fn(),
    enable: vi.fn(),
    isEnabled: vi.fn(() => true),
    getParameter: vi.fn((p: number) => (p === 0x0ba2 ? [0, 0, 800, 600] : null)),
    drawArrays: vi.fn((_m: number, _f: number, count: number) => { calls.push(`drawArrays:${count}`); }),
    drawElements: vi.fn((_m: number, count: number) => { calls.push(`drawElements:${count}`); }),
  };
  return { gl, calls, programs, vaos, buffers };
}

describe("Workstream B2 Batch 5: TextGeometry, MeshletGeometryUtils, ShadowMapViewer, XRHandPointer closures", () => {
  it("#33 TextGeometry: supports rtl & tb layout directions and splits self-crossing glyph contours cleanly", () => {
    const font = parseTypeface(FONT);

    // RTL places first glyph 'A' on the RIGHT of second glyph 'B'
    const rtlShapes = font.generateShapes("AB", 1, { direction: "rtl" });
    expect(rtlShapes).toHaveLength(2);
    const rtlAX = rtlShapes[0]!.outline[0]![0];
    const rtlBX = rtlShapes[1]!.outline[0]![0];
    expect(rtlAX).toBeGreaterThan(rtlBX);

    // TB stacks characters vertically along -Y and columns along +X
    const tbShapes = font.generateShapes("AB\nA", 1, { direction: "tb" });
    expect(tbShapes).toHaveLength(3);
    const tbAY = tbShapes[0]!.outline[0]![1];
    const tbBY = tbShapes[1]!.outline[0]![1];
    const tbCol2X = tbShapes[2]!.outline[0]![0];
    expect(tbBY).toBeLessThan(tbAY);
    expect(tbCol2X).toBeGreaterThan(tbShapes[0]!.outline[0]![0]);
    const tbMeasure = font.measure("AB\nA", 1, { direction: "tb" });
    expect(tbMeasure.width).toBeCloseTo(1.2, 5);
    expect(tbMeasure.height).toBeCloseTo(2.5, 5);

    // Self-crossing figure-8 glyphs (both symmetric zero-net-area 'X' and uneven 'Y') extrude cleanly
    const builtX = createAuraTextGeometry("X", font, { size: 1, depth: 0.2 });
    expect(builtX.shapeCount).toBe(2);
    expect(builtX.geometry.positions.length).toBeGreaterThan(0);

    const builtY = createAuraTextGeometry("Y", font, { size: 1, depth: 0.2, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01 });
    expect(builtY.shapeCount).toBe(2);
    expect(builtY.geometry.positions.length).toBeGreaterThan(0);
  });

  it("#35 MeshletGeometryUtils: builds simplified LOD proxy geometry, backface normal-cone culling, and WebGL2 draw path", () => {
    // 16x16 grid = 512 triangles facing +Z -> multiple meshlets & hierarchy levels
    const grid = makeGridScene(16, 16);
    const tree = buildMeshletHierarchy(grid, { maxVertices: 64, maxTriangles: 126 });
    expect(tree.meshlets.length).toBeGreaterThan(2);
    const root = tree.roots[0]!;
    expect(root.proxyMeshlet?.isProxy).toBe(true);
    expect(root.proxyMeshlet?.proxyGeometry).toBeDefined();
    expect(root.proxyMeshlet!.proxyGeometry!.sourceTriangleCount).toBe(512);
    expect(root.proxyMeshlet!.proxyGeometry!.triangleCount).toBeLessThan(512);
    expect(root.proxyMeshlet!.proxyGeometry!.triangleCount).toBeGreaterThan(0);

    // Selecting with maxError >= root.geometricError selects simplified LOD proxy instead of first leaf
    const lodSelection = selectVisibleMeshlets(tree, IDENTITY, root.geometricError);
    expect(lodSelection.proxySelections).toBe(1);
    expect(lodSelection.visible).toHaveLength(1);
    expect(lodSelection.visible[0]!.isProxy).toBe(true);
    expect(lodSelection.visible[0]!.proxyGeometry!.sourceTriangleCount).toBe(512);

    // Backface normal-cone culling: all grid triangles face +Z
    // Camera in front (+Z): visible; Camera behind (-Z): culled!
    expect(meshletConeBackfaceCulled(root, [0, 0, 5])).toBe(false);
    expect(meshletConeBackfaceCulled(root, [0, 0, -5])).toBe(true);
    const front = selectVisibleMeshlets(tree, IDENTITY, 0, { cameraPosition: [0, 0, 5] });
    const back = selectVisibleMeshlets(tree, IDENTITY, 0, { cameraPosition: [0, 0, -5] });
    expect(front.visible.length).toBe(tree.meshlets.length);
    expect(back.visible.length).toBe(0);
    expect(back.coneCulledNodes).toBeGreaterThan(0);

    // WebGL2 draw command coalescing (adjacent leaves merge into 1 draw call) and GPU execution for both leaf & proxy cuts
    const leafCmds = buildWebGL2MeshletDrawCommands(front.visible);
    expect(leafCmds).toHaveLength(1);
    expect(leafCmds[0]!.isProxy).toBe(false);
    expect(leafCmds[0]!.indexCount).toBe(512 * 3);

    const { gl, buffers } = mockGL2();
    const leafRes = drawMeshletsWebGL2(gl as never, front.visible);
    expect(leafRes).toEqual({ drawCalls: 1, leafDraws: 1, proxyDraws: 0, trianglesDrawn: 512 });

    const proxyRes = drawMeshletsWebGL2(gl as never, lodSelection.visible);
    expect(proxyRes.proxyDraws).toBe(1);
    expect(proxyRes.trianglesDrawn).toBe(lodSelection.visible[0]!.triangleCount);
    expect(buffers.size).toBe(0); // Temporary proxy VBO/IBO deleted cleanly
  });

  it("#36 ShadowMapViewer: provides built-in ShadowPass resolver and WebGL2 GPU overlay pass with resource cleanup", () => {
    const fakeGlTex = { id: "shadow-tex" } as unknown as WebGLTexture;
    const pass: ShadowPassLike = {
      shadowMap: { size: 512 },
      getLastResult: () => ({ rendered: true, shadowTextureKind: "depth-texture" }),
      getForwardShadowOptions: () => ({
        lightId: "sun",
        texture: {
          texture: {
            width: 512,
            height: 512,
            depthOrArrayLayers: 4,
            glTexture: fakeGlTex,
            data: new Float32Array(512 * 512 * 4).fill(0.42),
          },
        },
      }),
    };

    // Built-in ShadowPass resolver works standalone and directly via shadowViewer(pass, ...)
    const resolver = createShadowPassResolver(pass);
    const resolved = resolver("sun");
    expect(resolved).toMatchObject({ width: 512, height: 512, encoding: "depth-texture", isArrayTexture: true, depthOrArrayLayers: 4 });

    const viewer = shadowViewer(pass, { light: "sun", viewport: [16, 24, 128, 128], layer: 2, flipY: true, invert: true });
    expect(viewer.sample(0.5, 0.5)).toBeCloseTo(1 - 0.42, 4);

    const { gl, calls, programs, vaos } = mockGL2();
    viewer.drawWebGL2(gl as unknown as ShadowViewerWebGL2Context, { outputHeight: 600, textureUnit: 3 });
    expect(calls).toContain("shader:array");
    expect(calls).toContain("bindTexture:2d_array");
    expect(calls).toContain("uniform:u_tile=3");
    expect(calls).toContain("uniform:u_layer=2");
    // Top-left y=24, h=128 in 600px target -> WebGL bottom-left y = 600 - (24 + 128) = 448
    expect(calls).toContain("viewport:16,448,128,128");
    expect(calls).toContain("drawArrays:3");
    expect(programs.size).toBe(1);
    expect(vaos.size).toBe(1);

    // Dispose releases WebGL2 program & VAO
    viewer.dispose();
    expect(programs.size).toBe(0);
    expect(vaos.size).toBe(0);
  });

  it("#56 OculusHandPointerModel: renders pointer ray mesh in hand mode and intersects mesh, sphere, and OBB targets", () => {
    const targets: XRHandTarget[] = [
      { id: "far-sphere", kind: "sphere", center: [0, 0, -4], radius: 0.5 },
      {
        id: "mid-obb",
        kind: "obb",
        center: [0, 0, -3],
        halfExtents: [0.5, 0.5, 0.25],
        axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      },
      {
        id: "near-mesh",
        kind: "mesh",
        // Triangle spanning z = -1.5 facing +Z
        positions: Float32Array.from([-1, -1, -1.5, 1, -1, -1.5, 0, 1, -1.5]),
        indices: Uint16Array.from([0, 1, 2]),
      },
    ];

    // Nearest hit selects the triangle mesh at z = -1.5
    const meshHit = nearestHandHit([0, 0, 0], [0, 0, -1], 5, targets);
    expect(meshHit?.id).toBe("near-mesh");
    expect(meshHit?.distance).toBeCloseTo(1.5, 5);
    expect(meshHit?.faceIndex).toBe(0);
    expect(meshHit?.normal?.[2]).toBeCloseTo(1, 5);

    // Excluding mesh hits the OBB at z = -2.75
    const obbHit = nearestHandHit([0, 0, 0], [0, 0, -1], 5, targets.slice(0, 2));
    expect(obbHit?.id).toBe("mid-obb");
    expect(obbHit?.distance).toBeCloseTo(2.75, 5);

    // Excluding OBB hits the sphere at z = -3.5
    const sphereHit = nearestHandHit([0, 0, 0], [0, 0, -1], 5, targets.slice(0, 1));
    expect(sphereHit?.id).toBe("far-sphere");
    expect(sphereHit?.distance).toBeCloseTo(3.5, 5);

    // In XRInputRig hand mode, both hand/cursor and rendered hand/pointer-ray are mounted, scaled to hit distance, and suppressed on setPointerAttached(true)
    const reg = createAuraRuntimeNodeRegistry(scene().toJSON());
    const rig = createXRInputRig({ nodes: reg, handModels: true, pointers: { mode: "hand", targets, length: 5 } });
    rig.update({
      mode: "immersive-vr",
      referenceSpace: "local-floor",
      active: true,
      controllerCount: 1,
      hitTestCount: 0,
      hitTests: [],
      planes: [],
      camera: { viewCount: 0, views: [] },
      controllers: [{
        id: 1,
        handedness: "right",
        targetRayMode: "tracked-pointer",
        gripMatrix: IDENTITY,
        targetRayMatrix: IDENTITY,
        triggerPressed: false,
        squeezePressed: false,
        primaryValue: 0,
        hapticActuatorCount: 0,
        profiles: [],
        buttons: [],
        axes: [],
      }],
      hands: [{
        id: 1,
        handedness: "right",
        tracked: true,
        jointCount: 2,
        joints: {
          "thumb-tip": { position: [0, 0.02, 0], orientation: [0, 0, 0, 1], radius: 0.008 },
          "index-finger-tip": { position: [0, -0.02, 0], orientation: [0, 0, 0, 1], radius: 0.008 },
        },
      }],
    } as unknown as Parameters<typeof rig.update>[0]);

    const cursor = reg.get("xr-input/0/hand/cursor")!;
    const ray = reg.get("xr-input/0/hand/pointer-ray")!;
    expect(cursor.visible).toBe(true);
    expect(ray.visible).toBe(true);
    expect(rig.slot(0).pointerHit?.id).toBe("near-mesh");
    // Ray midpoint sits at z = -0.75 and length = 1.5
    expect(ray.position[2]).toBeCloseTo(-0.75, 4);
    expect((ray.scale as readonly [number, number, number])[2]).toBeCloseTo(1.5, 4);

    // setPointerAttached(true) hides BOTH cursor and rendered hand pointer ray
    rig.slot(0).setPointerAttached(true);
    expect(cursor.visible).toBe(false);
    expect(ray.visible).toBe(false);
    rig.dispose();
  });
});
