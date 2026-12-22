import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PARALLAX_ROOM_ATLAS_GLSL,
  PARALLAX_ROOM_ATLAS_WGSL,
  PARALLAX_ROOM_GLSL,
  PARALLAX_ROOM_WGSL,
  createParallaxRoomShaderSpec,
  evaluateParallaxMidPlaneMask,
  intersectParallaxRoomRay,
  selectParallaxRoomCell
} from "../../../packages/rendering/src/world/urban/ParallaxInteriorRoom.js";
import {
  DEFAULT_CITY_BLOCK_WFC_TILES,
  DEFAULT_URBAN_FACADE_WFC_TILES,
  buildRoadSplineGeometry,
  generateProceduralCity,
  solveWfcGrid,
  type CityRoadStyle
} from "../../../packages/rendering/src/world/urban/ProceduralCityAndRoads.js";
import {
  OSM_CITY_MAGIC,
  OSM_CITY_VERSION,
  OsmCityChunkStreamer,
  decodeOsmCityBinary,
  encodeOsmCityBinary,
  extractOsmFrustumPlanes,
  testOsmAabbAgainstFrustum,
  type OsmCityDataset
} from "../../../packages/rendering/src/world/urban/OsmCityLoader.js";
import {
  LED_BILLBOARD_ATLAS_GLSL,
  LED_BILLBOARD_ATLAS_WGSL,
  LED_BILLBOARD_GLSL,
  LED_BILLBOARD_WGSL,
  NeonFlickerController,
  createLedBillboardShaderSpec,
  createNeonSignSpec,
  evaluateNeonFlicker
} from "../../../packages/rendering/src/world/urban/NeonAndLedSignage.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import type { AuraCustomUniformSpec } from "../../../packages/engine/src/agent-api/nodes/types.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  const validator = findGlslangValidator();
  if (!validator) {
    expect(source).toContain("#version 300 es");
    expect(source).toMatch(/void\s+main\s*\(\s*\)/);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "aura3d-urban-wp16-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
}

function assertValidWgslMaterialStage(source: string, kind: "vertex" | "fragment", label: string): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: missing @aura3d-bindings`).toContain("/* @aura3d-bindings */");
  expect(source, `${label}: leaked GLSL #version`).not.toContain("#version");
  expect(source, `${label}: leaked GLSL sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked GLSL gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked GLSL inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);
  if (kind === "vertex") {
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else {
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  }
}

/** Build a right-handed column-major perspective * lookAt matrix for frustum culling tests. */
function buildPerspectiveLookAt(
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  fovYRad: number,
  aspect: number,
  near: number,
  far: number
): Float32Array {
  // Forward (-Z in view space)
  let fx = target[0] - eye[0];
  let fy = target[1] - eye[1];
  let fz = target[2] - eye[2];
  const fLen = Math.hypot(fx, fy, fz);
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  // Right = normalize(f × up)
  let rx = fy * 0 - fz * 1;
  let ry = fz * 0 - fx * 0;
  let rz = fx * 1 - fy * 0;
  const rLen = Math.hypot(rx, ry, rz);
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // Up = r × f
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  // Column-major view matrix
  const v = new Float32Array(16);
  v[0] = rx; v[4] = ry; v[8] = rz; v[12] = -(rx * eye[0] + ry * eye[1] + rz * eye[2]);
  v[1] = ux; v[5] = uy; v[9] = uz; v[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
  v[2] = -fx; v[6] = -fy; v[10] = -fz; v[14] = fx * eye[0] + fy * eye[1] + fz * eye[2];
  v[3] = 0; v[7] = 0; v[11] = 0; v[15] = 1;

  // Column-major OpenGL [-1, 1] perspective projection
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  const p = new Float32Array(16);
  p[0] = f / aspect;
  p[5] = f;
  p[10] = (far + near) * nf;
  p[11] = -1;
  p[14] = 2 * far * near * nf;

  // VP = P * V
  const vp = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) {
        sum += p[k * 4 + row]! * v[col * 4 + k]!;
      }
      vp[col * 4 + row] = sum;
    }
  }
  return vp;
}

function allFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i += 1) {
    if (!Number.isFinite(arr[i]!)) return false;
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* 1. ParallaxInteriorRoom (Ray-Box Math + Mid-Plane + Dual WGSL/GLSL)        */
/* -------------------------------------------------------------------------- */

describe("WP-16 ParallaxInteriorRoom (1-Quad Ray-Box Interior Mapping)", () => {
  it("hits exact back wall, left/right walls, floor, ceiling & mid-room furniture plane strictly inside [0, 1]", () => {
    // Straight into back wall
    const backHit = intersectParallaxRoomRay([0.5, 0.5], [0, 0, 1], { depth: 1.5, midPlane: true, midPlaneDepth: 0.5 });
    expect(backHit.surface).toBe("back");
    expect(backHit.t).toBeCloseTo(1.5, 6);
    expect(backHit.hitPos[0]).toBeCloseTo(0.5, 6);
    expect(backHit.hitPos[1]).toBeCloseTo(0.5, 6);
    expect(backHit.hitPos[2]).toBeCloseTo(1.5, 6);
    expect(backHit.surfaceUv[0]).toBeCloseTo(0.5, 6);
    expect(backHit.surfaceUv[1]).toBeCloseTo(0.5, 6);
    expect(backHit.midPlane?.hit).toBe(true);
    expect(backHit.midPlane?.t).toBeCloseTo(0.75, 6);
    expect(backHit.midPlane?.uv[0]).toBeCloseTo(0.5, 6);
    expect(backHit.midPlane?.uv[1]).toBeCloseTo(0.5, 6);

    // Steep ray left -> hits left wall (x = 0)
    const leftHit = intersectParallaxRoomRay([0.2, 0.5], [-0.9, 0, 0.43589], { depth: 2.0, midPlane: true });
    expect(leftHit.surface).toBe("left");
    expect(leftHit.hitPos[0]).toBeCloseTo(0, 5);
    expect(leftHit.surfaceUv[0]).toBeGreaterThanOrEqual(0);
    expect(leftHit.surfaceUv[0]).toBeLessThanOrEqual(1);
    expect(leftHit.surfaceUv[1]).toBeCloseTo(0.5, 5);
    // Wall hit occurs before mid-plane depth, so mid-plane is occluded by side wall
    expect(leftHit.midPlane?.hit).toBe(false);

    // Steep ray right -> hits right wall (x = 1)
    const rightHit = intersectParallaxRoomRay([0.85, 0.5], [0.92, 0, 0.39192], { depth: 2.0 });
    expect(rightHit.surface).toBe("right");
    expect(rightHit.hitPos[0]).toBeCloseTo(1, 5);
    expect(rightHit.surfaceUv[0]).toBeGreaterThanOrEqual(0);
    expect(rightHit.surfaceUv[0]).toBeLessThanOrEqual(1);

    // Steep ray down -> hits floor (y = 0)
    const floorHit = intersectParallaxRoomRay([0.5, 0.15], [0, -0.9, 0.43589], { depth: 2.0 });
    expect(floorHit.surface).toBe("floor");
    expect(floorHit.hitPos[1]).toBeCloseTo(0, 5);
    expect(floorHit.surfaceUv[0]).toBeCloseTo(0.5, 5);
    expect(floorHit.surfaceUv[1]).toBeGreaterThanOrEqual(0);
    expect(floorHit.surfaceUv[1]).toBeLessThanOrEqual(1);

    // Steep ray up -> hits ceiling (y = 1)
    const ceilHit = intersectParallaxRoomRay([0.5, 0.85], [0, 0.9, 0.43589], { depth: 2.0 });
    expect(ceilHit.surface).toBe("ceiling");
    expect(ceilHit.hitPos[1]).toBeCloseTo(1, 5);
    expect(ceilHit.surfaceUv[0]).toBeCloseTo(0.5, 5);
    expect(ceilHit.surfaceUv[1]).toBeGreaterThanOrEqual(0);
    expect(ceilHit.surfaceUv[1]).toBeLessThanOrEqual(1);

    // Mid-plane furniture silhouette triggers for desk/monitor on variant 0
    expect(evaluateParallaxMidPlaneMask(0.5, 0.42, 0)).toBe(1);
    expect(evaluateParallaxMidPlaneMask(0.05, 0.95, 0)).toBe(0);
  });

  it("selects deterministic 4×4 atlas cells and respects nightLitRatio bounds", () => {
    const c1 = selectParallaxRoomCell(42, 1337, [4, 4], 0.65);
    const c2 = selectParallaxRoomCell(42, 1337, [4, 4], 0.65);
    expect(c1).toEqual(c2);
    expect(c1.col).toBeGreaterThanOrEqual(0);
    expect(c1.col).toBeLessThan(4);
    expect(c1.row).toBeGreaterThanOrEqual(0);
    expect(c1.row).toBeLessThan(4);
    expect(c1.uvSize).toEqual([0.25, 0.25]);

    let litZero = 0;
    let litOne = 0;
    let litHalf = 0;
    for (let i = 0; i < 200; i += 1) {
      if (selectParallaxRoomCell(i, 77, [4, 4], 0).lit) litZero += 1;
      if (selectParallaxRoomCell(i, 77, [4, 4], 1).lit) litOne += 1;
      if (selectParallaxRoomCell(i, 77, [4, 4], 0.5).lit) litHalf += 1;
    }
    expect(litZero).toBe(0);
    expect(litOne).toBe(200);
    expect(litHalf).toBeGreaterThan(60);
    expect(litHalf).toBeLessThan(140);
  });

  it("compiles dual GLSL ES 3.00 (glslangValidator) + WGSL stages and lowers cleanly via createCustomShaderMaterial", () => {
    const procSpec = createParallaxRoomShaderSpec({ grid: [4, 4], depth: 1.4, blinds: 0.3, nightLitRatio: 0.7, midPlane: true });
    const atlasSpec = createParallaxRoomShaderSpec({ grid: [4, 4], depth: 1.2, hasAtlas: true });

    expect(procSpec.glsl).toBe(PARALLAX_ROOM_GLSL);
    expect(procSpec.wgsl).toBe(PARALLAX_ROOM_WGSL);
    expect(atlasSpec.glsl).toBe(PARALLAX_ROOM_ATLAS_GLSL);
    expect(atlasSpec.wgsl).toBe(PARALLAX_ROOM_ATLAS_WGSL);

    validateGlslStage(procSpec.standaloneGlsl.vertex, "vert", "parallax-room-proc");
    validateGlslStage(procSpec.standaloneGlsl.fragment, "frag", "parallax-room-proc");
    validateGlslStage(atlasSpec.standaloneGlsl.vertex, "vert", "parallax-room-atlas");
    validateGlslStage(atlasSpec.standaloneGlsl.fragment, "frag", "parallax-room-atlas");

    assertValidWgslMaterialStage(procSpec.wgsl.vertex, "vertex", "parallax-room-proc.vs.wgsl");
    assertValidWgslMaterialStage(procSpec.wgsl.fragment, "fragment", "parallax-room-proc.fs.wgsl");
    assertValidWgslMaterialStage(atlasSpec.wgsl.vertex, "vertex", "parallax-room-atlas.vs.wgsl");
    assertValidWgslMaterialStage(atlasSpec.wgsl.fragment, "fragment", "parallax-room-atlas.fs.wgsl");

    // Verify Aura3D PortableShaderMaterial compilation compatibility
    const customUniforms: Record<string, AuraCustomUniformSpec> = {};
    for (const [k, u] of Object.entries(procSpec.uniforms)) {
      customUniforms[k] = { type: u.type, value: Array.isArray(u.value) ? [...u.value] : u.value } as AuraCustomUniformSpec;
    }
    const compiled = createCustomShaderMaterial({
      glsl: procSpec.glsl,
      wgsl: procSpec.wgsl,
      uniforms: customUniforms
    });
    expect(compiled.diagnostics).toHaveLength(0);
  });

  it("enforces RangeError guards on invalid ParallaxInteriorRoom inputs", () => {
    expect(() => createParallaxRoomShaderSpec({ depth: 0 })).toThrow(RangeError);
    expect(() => createParallaxRoomShaderSpec({ depth: -1 })).toThrow(RangeError);
    expect(() => createParallaxRoomShaderSpec({ blinds: 1.5 })).toThrow(RangeError);
    expect(() => createParallaxRoomShaderSpec({ nightLitRatio: -0.1 })).toThrow(RangeError);
    expect(() => createParallaxRoomShaderSpec({ grid: [0, 4] })).toThrow(RangeError);
    expect(() => createParallaxRoomShaderSpec({ midPlaneDepth: 0.99 })).toThrow(RangeError);
    expect(() => intersectParallaxRoomRay([-0.1, 0.5], [0, 0, 1])).toThrow(RangeError);
    expect(() => intersectParallaxRoomRay([0.5, 0.5], [0, 0, -1])).toThrow(RangeError);
    expect(() => intersectParallaxRoomRay([0.5, 0.5], [0, 0, 0])).toThrow(RangeError);
    expect(() => selectParallaxRoomCell(1.5, 42)).toThrow(RangeError);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. ProceduralCityAndRoads (WFC, City Graph, Banked Splines & Bridges)      */
/* -------------------------------------------------------------------------- */

describe("WP-16 ProceduralCityAndRoads (WFC, Procedural Cities & Banked Spline Roads)", () => {
  it("converges solveWfcGrid with zero contradictions and exact pairwise socket matching across facade and city tilesets", () => {
    for (const [label, tiles, w, h, seed] of [
      ["facade-6x5", DEFAULT_URBAN_FACADE_WFC_TILES, 6, 5, 101],
      ["facade-8x6", DEFAULT_URBAN_FACADE_WFC_TILES, 8, 6, 2026],
      ["city-6x6", DEFAULT_CITY_BLOCK_WFC_TILES, 6, 6, 777]
    ] as const) {
      const a = solveWfcGrid({ width: w, height: h, seed, tiles });
      const b = solveWfcGrid({ width: w, height: h, seed, tiles });
      expect(a.converged, `${label} converged`).toBe(true);
      expect(a.contradictions, `${label} contradictions`).toBe(0);
      expect(a.cells).toHaveLength(w * h);
      expect(a.cells.map((c) => c.tileId)).toEqual(b.cells.map((c) => c.tileId));

      // Verify every single adjacent socket pair matches strictly
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const cell = a.cells[y * w + x]!;
          if (x + 1 < w) {
            expect(cell.sockets.east).toBe(a.cells[y * w + (x + 1)]!.sockets.west);
          }
          if (y + 1 < h) {
            expect(cell.sockets.south).toBe(a.cells[(y + 1) * w + x]!.sockets.north);
          }
        }
      }
    }
  });

  it("generates deterministic cities across grid, organic, and wfc styles with fillets, sidewalks, lots, bridges, highways & traffic lanes", () => {
    const styles: readonly CityRoadStyle[] = ["grid", "organic", "wfc"];
    for (const roadStyle of styles) {
      const c1 = generateProceduralCity({
        seed: 4242,
        size: 240,
        roadStyle,
        highways: true,
        bridges: true,
        interiors: true,
        neon: true
      });
      const c2 = generateProceduralCity({
        seed: 4242,
        size: 240,
        roadStyle,
        highways: true,
        bridges: true,
        interiors: true,
        neon: true
      });

      // Exact determinism
      expect(c1.intersections.length).toBe(c2.intersections.length);
      expect(c1.roadSegments.length).toBe(c2.roadSegments.length);
      expect(c1.lots.length).toBe(c2.lots.length);
      expect(c1.lots.map((l) => [l.id, l.height, l.center])).toEqual(c2.lots.map((l) => [l.id, l.height, l.center]));

      expect(c1.intersections.length).toBeGreaterThan(8);
      expect(c1.intersections.some((i) => i.filletArcs.length > 0)).toBe(true);
      expect(c1.sidewalks.length).toBe(c1.blocks.length);
      expect(c1.lots.length).toBeGreaterThan(10);
      expect(c1.lots.every((l) => l.facadeWfc.converged && l.facadeWfc.contradictions === 0)).toBe(true);
      expect(c1.lots.every((l) => l.hasParallaxInteriors)).toBe(true);
      expect(c1.bridges.length).toBeGreaterThan(0);
      expect(c1.bridges.every((br) => br.clearance >= 4.5 && br.piers.length >= 2)).toBe(true);
      expect(c1.highwayLoop).not.toBeNull();
      expect(c1.trafficLanes.length).toBeGreaterThan(c1.roadSegments.length);
      expect(c1.trafficLanes.some((ln) => ln.nextLaneIds.length > 0)).toBe(true);
      expect(c1.neonAnchors.length).toBeGreaterThan(0);
      if (roadStyle === "wfc") {
        expect(c1.macroWfcGrid?.converged).toBe(true);
        expect(c1.macroWfcGrid?.contradictions).toBe(0);
      }
    }
  });

  it("keeps buildings off the roads and the elevated loop outside the street grid at every size", () => {
    for (const roadStyle of ["grid", "organic"] as const) for (const size of [120, 240, 1000]) {
      const city = generateProceduralCity({ seed: 4, size, roadStyle });
      const half = size / 2;
      // Distance outside the grid's square, corners included; the loop is 14 m wide.
      const outside = (x: number, z: number) => Math.hypot(Math.max(0, Math.abs(x) - half), Math.max(0, Math.abs(z) - half));
      expect(Math.min(...city.highwayLoop!.samples.map((p) => outside(p.position[0], p.position[2])))).toBeGreaterThan(14);
      let clearance = Infinity;
      for (const lot of city.lots) for (const corner of lot.footprint) for (const road of city.roadSegments) {
        const a = road.centerline[0]!, b = road.centerline.at(-1)!;
        const dx = b[0] - a[0], dz = b[2] - a[2];
        const t = Math.max(0, Math.min(1, ((corner[0] - a[0]) * dx + (corner[1] - a[2]) * dz) / (dx * dx + dz * dz)));
        clearance = Math.min(clearance, Math.hypot(corner[0] - a[0] - dx * t, corner[1] - a[2] - dz * t) - road.width / 2);
      }
      expect(clearance).toBeGreaterThan(0);
    }
  });

  it("extrudes banked multi-lane road splines with unit upward normals, auto-detected bridge piers, guardrails, streetlights & lane graphs", () => {
    const road = buildRoadSplineGeometry({
      points: [
        [0, 0, 0],
        [30, 0, -10],
        [65, 6.5, -35],
        [105, 6.5, -20],
        [140, 0, 15],
        [170, 0, 55]
      ],
      lanes: 4,
      banking: true,
      guardrails: true,
      bridges: "auto",
      streetlights: 25
    });

    expect(road.lanes).toBe(4);
    expect(road.width).toBeCloseTo(14.0, 5);
    expect(road.totalLength).toBeGreaterThan(170);
    expect(road.roadMesh.vertexCount).toBeGreaterThan(100);
    expect(road.roadMesh.triangleCount).toBeGreaterThan(100);
    expect(allFinite(road.roadMesh.positions)).toBe(true);
    expect(allFinite(road.roadMesh.normals)).toBe(true);
    expect(allFinite(road.roadMesh.uvs)).toBe(true);

    // Every single vertex normal is unit-length, non-degenerate, and points upward (ny > 0.7)
    for (let i = 0; i < road.roadMesh.vertexCount; i += 1) {
      const nx = road.roadMesh.normals[i * 3]!;
      const ny = road.roadMesh.normals[i * 3 + 1]!;
      const nz = road.roadMesh.normals[i * 3 + 2]!;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1.0, 4);
      expect(ny).toBeGreaterThan(0.7);
    }

    // Banking reacts smoothly to corners (non-zero bank angle on curved middle samples)
    const maxAbsBank = Math.max(...road.samples.map((s) => Math.abs(s.bankAngleRad)));
    expect(maxAbsBank).toBeGreaterThan(0.01);
    expect(maxAbsBank).toBeLessThanOrEqual((12 * Math.PI) / 180 + 1e-6);

    // Auto-detected elevated bridge span with piers & positive clearance
    expect(road.bridges.length).toBeGreaterThanOrEqual(1);
    expect(road.bridges[0]!.minClearance).toBeGreaterThanOrEqual(1.25);
    expect(road.bridges[0]!.piers.length).toBeGreaterThanOrEqual(1);
    expect(road.bridgePierMesh.triangleCount).toBeGreaterThan(0);

    // Guardrails & streetlights populated
    expect(road.guardrailMesh.triangleCount).toBeGreaterThan(0);
    expect(road.streetlights.length).toBeGreaterThan(3);

    // 4-lane right-hand traffic lane graph (2 reverse + 2 forward)
    expect(road.laneGraph).toHaveLength(4);
    expect(road.laneGraph.filter((l) => l.direction === 1)).toHaveLength(2);
    expect(road.laneGraph.filter((l) => l.direction === -1)).toHaveLength(2);
  });

  it("enforces RangeError guards on invalid city, WFC, and road spline options", () => {
    expect(() => generateProceduralCity({ seed: Number.NaN })).toThrow(RangeError);
    expect(() => generateProceduralCity({ seed: 1, size: 10 })).toThrow(RangeError);
    expect(() => generateProceduralCity({ seed: 1, roadStyle: "hex" as CityRoadStyle })).toThrow(RangeError);
    expect(() => solveWfcGrid({ width: 0, height: 4 })).toThrow(RangeError);
    expect(() => solveWfcGrid({ width: 4, height: 4, tiles: [] })).toThrow(RangeError);
    expect(() => buildRoadSplineGeometry({ points: [[0, 0, 0]] })).toThrow(RangeError);
    expect(() => buildRoadSplineGeometry({ points: [[0, 0, 0], [10, 0, 0]], lanes: 0 })).toThrow(RangeError);
    expect(() => buildRoadSplineGeometry({ points: [[0, 0, 0], [10, 0, 0]], closed: true })).toThrow(RangeError);
    expect(() => buildRoadSplineGeometry({ points: [[0, 0, 0], [10, 0, 0]], streetlights: -5 })).toThrow(RangeError);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. OsmCityLoader (Binary Encode/Decode Round-Trip & Chunk Frustum Culling) */
/* -------------------------------------------------------------------------- */

describe("WP-16 OsmCityLoader (Binary Packager & Frustum-Culled Chunk Streamer)", () => {
  const sampleDataset: OsmCityDataset = {
    originLon: -122.4194,
    originLat: 37.7749,
    quantScaleMeters: 0.05,
    buildings: [
      {
        id: 1001,
        // Non-convex L-shaped OSM footprint in chunk (0, 0)
        footprint: [
          [10, -10],
          [32, -10],
          [32, -20],
          [20, -20],
          [20, -34],
          [10, -34]
        ],
        height: 42.5,
        baseElevation: 1.2,
        decade: 1930,
        archetype: "historic",
        interiors: true,
        landmark: true
      },
      {
        id: 1002,
        // Rectangular tower in chunk (0, -1) directly ahead of camera
        footprint: [
          [-12, -80],
          [12, -80],
          [12, -104],
          [-12, -104]
        ],
        height: 95.0,
        baseElevation: 0,
        decade: 2010,
        archetype: "tower",
        interiors: true
      },
      {
        id: 1003,
        // Building far behind the camera (+Z = +320) -> must be frustum culled
        footprint: [
          [-15, 310],
          [15, 310],
          [15, 340],
          [-15, 340]
        ],
        height: 28.0,
        baseElevation: 0,
        decade: 1970,
        archetype: "residential",
        interiors: true
      },
      {
        id: 1004,
        // Building far to the right (+X = +520) -> outside frustum cone
        footprint: [
          [510, -40],
          [530, -40],
          [530, -60],
          [510, -60]
        ],
        height: 36.0,
        baseElevation: 0,
        decade: 1990,
        archetype: "office",
        interiors: true
      }
    ],
    trees: [
      { x: 5, y: 0, z: -25, height: 8.5, species: "plane" },
      { x: -8, y: 0, z: -85, height: 11.25, species: "oak" },
      { x: 0, y: 0, z: 325, height: 7.0, species: "maple" }
    ]
  };

  it("round-trips binary AOSM payload accurately and rejects corrupted headers/checksums", () => {
    const bin = encodeOsmCityBinary(sampleDataset);
    const headerView = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    expect(headerView.getUint32(0, true)).toBe(OSM_CITY_MAGIC);
    expect(headerView.getUint16(4, true)).toBe(OSM_CITY_VERSION);

    const decoded = decodeOsmCityBinary(bin);
    expect(decoded.originLon).toBeCloseTo(-122.4194, 6);
    expect(decoded.originLat).toBeCloseTo(37.7749, 6);
    expect(decoded.buildings).toHaveLength(sampleDataset.buildings.length);
    expect(decoded.trees).toHaveLength(sampleDataset.trees.length);

    for (let i = 0; i < sampleDataset.buildings.length; i += 1) {
      const src = sampleDataset.buildings[i]!;
      const dst = decoded.buildings[i]!;
      expect(dst.id).toBe(src.id);
      expect(dst.height).toBeCloseTo(src.height, 1);
      expect(dst.baseElevation).toBeCloseTo(src.baseElevation ?? 0, 1);
      expect(dst.decade).toBe(src.decade);
      expect(dst.archetype).toBe(src.archetype);
      expect(dst.landmark).toBe(src.landmark ?? false);
      expect(dst.footprint).toHaveLength(src.footprint.length);
      for (let v = 0; v < src.footprint.length; v += 1) {
        expect(dst.footprint[v]![0]).toBeCloseTo(src.footprint[v]![0], 1);
        expect(dst.footprint[v]![1]).toBeCloseTo(src.footprint[v]![1], 1);
      }
    }

    for (let i = 0; i < sampleDataset.trees.length; i += 1) {
      const src = sampleDataset.trees[i]!;
      const dst = decoded.trees[i]!;
      expect(dst.x).toBeCloseTo(src.x, 1);
      expect(dst.z).toBeCloseTo(src.z, 1);
      expect(dst.height).toBeCloseTo(src.height, 2);
      expect(dst.species).toBe(src.species);
    }

    // Corrupting a payload byte triggers checksum RangeError
    const corrupted = bin.slice();
    corrupted[80] = corrupted[80]! ^ 0xff;
    expect(() => decodeOsmCityBinary(corrupted)).toThrow(RangeError);

    // Corrupting magic triggers RangeError
    const badMagic = bin.slice();
    badMagic[0] = 0x00;
    expect(() => decodeOsmCityBinary(badMagic)).toThrow(RangeError);
  });

  it("streams frustum-culled chunks with batched outward-normal building geometry and tree instances", () => {
    const decoded = decodeOsmCityBinary(encodeOsmCityBinary(sampleDataset));
    const streamer = new OsmCityChunkStreamer(decoded, {
      chunkSizeMeters: 128,
      maxResidentChunks: 16,
      maxDrawDistance: 800,
      includeTrees: true,
      interiors: true
    });

    // Camera at (0, 20, 10) looking straight down -Z toward (0, 20, -100)
    const vp = buildPerspectiveLookAt([0, 20, 10], [0, 20, -100], Math.PI / 3, 16 / 9, 1, 600);
    const planes = extractOsmFrustumPlanes(vp, false);
    expect(planes).toHaveLength(6);

    // Sanity check frustum plane test directly
    expect(testOsmAabbAgainstFrustum({ minX: -12, minY: 0, minZ: -104, maxX: 12, maxY: 95, maxZ: -80 }, planes)).toBe(true);
    expect(testOsmAabbAgainstFrustum({ minX: -15, minY: 0, minZ: 310, maxX: 15, maxY: 28, maxZ: 340 }, planes)).toBe(false);

    const visible = streamer.update(vp, [0, 20, 10]);
    const stats = streamer.getStats();

    // 4 spatial chunks: (0,-1) [2 buildings + 1 tree], (-1,-1) [1 tree], (0,2) [behind], (4,-1) [far right]
    expect(stats.totalChunks).toBe(4);
    expect(stats.visibleChunks).toBe(2);
    expect(stats.culledChunks).toBe(2);
    expect(stats.visibleBuildings).toBe(2);
    expect(stats.visibleTrees).toBe(2);
    expect(stats.visibleTriangles).toBeGreaterThan(20);

    const buildingChunk = visible.find((c) => c.buildingCount > 0)!;
    expect(buildingChunk).toBeDefined();
    const mesh = buildingChunk.buildingsMesh;
    expect(allFinite(mesh.positions)).toBe(true);
    expect(allFinite(mesh.normals)).toBe(true);
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const len = Math.hypot(mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!);
      expect(len).toBeCloseTo(1.0, 4);
    }
    const totalVisibleTreeFloats = visible.reduce((sum, c) => sum + c.treeInstances.length, 0);
    expect(totalVisibleTreeFloats).toBe(2 * 5);

    // LRU resident chunk cap evicts least-recently-used chunks without throwing
    const lruStreamer = new OsmCityChunkStreamer(decoded, { chunkSizeMeters: 128, maxResidentChunks: 1 });
    lruStreamer.update(vp, [0, 20, 10]);
    expect(lruStreamer.getStats().residentChunks).toBe(1);
  });

  it("enforces RangeError guards on invalid OsmCityLoader inputs", () => {
    expect(() =>
      encodeOsmCityBinary({
        buildings: [{ id: 1, footprint: [[0, 0], [1, 1]], height: 10 }],
        trees: []
      })
    ).toThrow(RangeError);
    expect(() =>
      encodeOsmCityBinary({
        buildings: [{ id: 1, footprint: [[0, 0], [10, 0], [10, 10]], height: -5 }],
        trees: []
      })
    ).toThrow(RangeError);
    expect(() => decodeOsmCityBinary(new Uint8Array(12))).toThrow(RangeError);
    expect(() => extractOsmFrustumPlanes([1, 2, 3])).toThrow(RangeError);
    expect(() => new OsmCityChunkStreamer({ buildings: [], trees: [] }, { chunkSizeMeters: 0 })).toThrow(RangeError);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. NeonAndLedSignage (Neon Tube Geometry, Flicker & LED Billboard Shaders) */
/* -------------------------------------------------------------------------- */

describe("WP-16 NeonAndLedSignage (Hanging Neon Signs & LED Billboards)", () => {
  it("builds 3D neon tube geometry, backing frame, LTC tube-light descriptor & deterministic flicker states", () => {
    const sign = createNeonSignSpec({
      text: "RAMEN 24H!",
      color: "#ff2a85",
      flicker: "misfire",
      emissive: 6.0,
      tubeLight: true,
      seed: 2026
    });

    expect(sign.normalizedText).toBe("RAMEN 24H!");
    expect(sign.tubeGeometry.vertexCount).toBeGreaterThan(200);
    expect(sign.tubeGeometry.triangleCount).toBeGreaterThan(200);
    expect(sign.tubeGeometry.strokeCount).toBeGreaterThan(8);
    expect(allFinite(sign.tubeGeometry.positions)).toBe(true);
    expect(allFinite(sign.tubeGeometry.normals)).toBe(true);

    // Every tube vertex normal must be unit length
    for (let i = 0; i < sign.tubeGeometry.vertexCount; i += 1) {
      const len = Math.hypot(
        sign.tubeGeometry.normals[i * 3]!,
        sign.tubeGeometry.normals[i * 3 + 1]!,
        sign.tubeGeometry.normals[i * 3 + 2]!
      );
      expect(len).toBeCloseTo(1.0, 4);
    }

    expect(sign.backingGeometry).not.toBeNull();
    expect(sign.tubeLight).not.toBeNull();
    expect(sign.tubeLight?.shape).toBe("tube");
    expect(sign.tubeLight?.length).toBeGreaterThan(2.0);
    expect(sign.tubeLight?.intensity).toBeCloseTo(6.0 * 0.65, 5);

    // Deterministic flicker state across all 3 modes
    const steadyA = evaluateNeonFlicker("steady", 1.25, 5.0, 77);
    const steadyB = evaluateNeonFlicker("steady", 1.25, 5.0, 77);
    expect(steadyA).toEqual(steadyB);
    expect(steadyA.intensityMultiplier).toBeGreaterThan(0.95);
    expect(steadyA.buzzing).toBe(false);
    expect(steadyA.misfiring).toBe(false);

    // Verify buzz mode enters buzzing state and varies intensity deterministically
    let sawBuzz = false;
    for (let t = 0; t < 12; t += 0.05) {
      const s = evaluateNeonFlicker("buzz", t, 5.0, 77);
      expect(s.intensityMultiplier).toBeGreaterThan(0.4);
      if (s.buzzing) sawBuzz = true;
    }
    expect(sawBuzz).toBe(true);

    // Verify misfire mode triggers sharp dropouts and controller matches direct evaluator
    const ctrl = new NeonFlickerController("misfire", 6.0, 2026);
    let minMult = 1.0;
    let sawMisfire = false;
    for (let step = 0; step < 240; step += 1) {
      const s = ctrl.step(0.05);
      if (s.intensityMultiplier < minMult) minMult = s.intensityMultiplier;
      if (s.misfiring) sawMisfire = true;
    }
    expect(sawMisfire).toBe(true);
    expect(minMult).toBeLessThan(0.35);
    expect(ctrl.sample(3.75)).toEqual(sign.sampleFlicker(3.75));
  });

  it("compiles dual LED_BILLBOARD_GLSL (glslangValidator) + LED_BILLBOARD_WGSL for both procedural and atlas modes", () => {
    const procSpec = createLedBillboardShaderSpec({ scanlines: 0.4, pixelPitch: 6, glitch: 0.25, accentColor: "#00e5ff" });
    const atlasSpec = createLedBillboardShaderSpec({ scanlines: 0.5, pixelPitch: 4, glitch: 0.35, hasAtlas: true });

    expect(procSpec.glsl).toBe(LED_BILLBOARD_GLSL);
    expect(procSpec.wgsl).toBe(LED_BILLBOARD_WGSL);
    expect(atlasSpec.glsl).toBe(LED_BILLBOARD_ATLAS_GLSL);
    expect(atlasSpec.wgsl).toBe(LED_BILLBOARD_ATLAS_WGSL);

    // Finer pixel pitch produces higher LED grid cell density
    expect(atlasSpec.metadata.ledGrid[0]).toBeGreaterThan(procSpec.metadata.ledGrid[0]);

    validateGlslStage(procSpec.standaloneGlsl.vertex, "vert", "led-billboard-proc");
    validateGlslStage(procSpec.standaloneGlsl.fragment, "frag", "led-billboard-proc");
    validateGlslStage(atlasSpec.standaloneGlsl.vertex, "vert", "led-billboard-atlas");
    validateGlslStage(atlasSpec.standaloneGlsl.fragment, "frag", "led-billboard-atlas");

    assertValidWgslMaterialStage(procSpec.wgsl.vertex, "vertex", "led-billboard-proc.vs.wgsl");
    assertValidWgslMaterialStage(procSpec.wgsl.fragment, "fragment", "led-billboard-proc.fs.wgsl");
    assertValidWgslMaterialStage(atlasSpec.wgsl.vertex, "vertex", "led-billboard-atlas.vs.wgsl");
    assertValidWgslMaterialStage(atlasSpec.wgsl.fragment, "fragment", "led-billboard-atlas.fs.wgsl");

    // Verify RGB subpixel grille + scanline + glitch tokens appear in both backends
    for (const frag of [procSpec.glsl.fragment, procSpec.wgsl.fragment]) {
      expect(frag).toContain("subpixelMask");
      expect(frag).toContain("scanFactor");
      expect(frag).toContain("chromaShift");
    }

    // Verify Aura3D PortableShaderMaterial compilation compatibility
    const customUniforms: Record<string, AuraCustomUniformSpec> = {};
    for (const [k, u] of Object.entries(procSpec.uniforms)) {
      customUniforms[k] = { type: u.type, value: Array.isArray(u.value) ? [...u.value] : u.value } as AuraCustomUniformSpec;
    }
    const compiled = createCustomShaderMaterial({
      glsl: procSpec.glsl,
      wgsl: procSpec.wgsl,
      uniforms: customUniforms
    });
    expect(compiled.diagnostics).toHaveLength(0);
  });

  it("enforces RangeError guards on invalid NeonSign and LedBillboard options", () => {
    expect(() => createNeonSignSpec({ text: "   " })).toThrow(RangeError);
    expect(() => createNeonSignSpec({ text: "OPEN", emissive: 0 })).toThrow(RangeError);
    expect(() => createNeonSignSpec({ text: "OPEN", color: "not-a-color" })).toThrow(RangeError);
    expect(() => evaluateNeonFlicker("steady", Number.NaN)).toThrow(RangeError);
    expect(() => createLedBillboardShaderSpec({ scanlines: 1.5 })).toThrow(RangeError);
    expect(() => createLedBillboardShaderSpec({ pixelPitch: 0 })).toThrow(RangeError);
    expect(() => createLedBillboardShaderSpec({ glitch: -0.2 })).toThrow(RangeError);
    expect(() => createLedBillboardShaderSpec({ resolution: [4, 4] })).toThrow(RangeError);
  });
});
