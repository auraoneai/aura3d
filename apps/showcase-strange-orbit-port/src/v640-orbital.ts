/**
 * Aura3D 6.4.1 Orbital Enhancement Layer for Craterline GP (`apps/showcase-strange-orbit-port/`).
 * Streams secondary orbital props after the first rendered frame via `app.nodes.add` to cut
 * cold-load startup under 2.5 s while genuinely mounting and driving all 7 requested subsystems:
 *  - `lod.meshlets`: virtual geometry meshlet LOD for flanking cratered cryo-asteroid monoliths
 *  - `material.iceCrystal`: comet & cryo-asteroid crystalline fracture shading
 *  - `material.bioluminescent`: deep-space energy cores nested inside flanking orbital pylons
 *  - `material.gemstone`: faceted sapphire & amethyst mineral crystal pickups along track verges
 *  - `material.blueprintWireframe`: barycentric-attributed orbital HUD/station holographic ring
 *  - `audio.acoustics`: cockpit & orbital station metallic/glass spatial reverb & Doppler solver
 *  - `text.gpu`: forward-facing 3D orbital sector telemetry readout reshaped live on lap/sector changes
 */
import {
  audio,
  geometry,
  group,
  lod,
  material,
  primitives,
  text,
  text3D,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode
} from "@aura3d/engine";
import { COURSE_LENGTH } from "../../../examples/strange-orbit-port/course";
import type { RaceState } from "../../../examples/strange-orbit-port/race";
import { mainFrame } from "../../../examples/strange-orbit-port/track";

/**
 * Light of the ice rocks in a wide frame, 1 as the engine draws it. The ice shader paints them almost flat white whatever the sun
 * does, and beside the start straight they passed dark hills, lamps and rocks at the edge of the view as a flash (WCAG 2.3.1).
 * A portrait frame keeps 1: its picture is measured with them as they are.
 */
export const WIDE_ICE_LIGHT = 0.4;
export const iceLightFor = (aspect: number): number => (aspect < 1 ? 1 : WIDE_ICE_LIGHT);

/** The engine's ice with one more uniform, `u_iceLight`. If its source no longer fits, it is used as it is (ice-rocks.test.ts notices). */
export function dimmableIce(source: AuraMaterialSpec): AuraMaterialSpec {
  type Stages = { readonly vertex: string; readonly fragment: string };
  const { custom } = source as { readonly custom?: { readonly glsl?: Stages; readonly wgsl?: Stages; readonly uniforms?: object } }, glsl = custom?.glsl, wgsl = custom?.wgsl;
  const out = /outColor = vec4\(max\(col, vec3\(0\.0\)\), 1\.0\);/, end = /return vec4<f32>\(max\(col, vec3<f32>\(0\.0\)\), 1\.0\);/;
  if (!glsl || !wgsl || !out.test(glsl.fragment) || !end.test(wgsl.fragment)) return source;
  return {
    ...source,
    custom: {
      ...custom,
      glsl: { ...glsl, fragment: glsl.fragment.replace(out, "outColor = vec4(max(col, vec3(0.0)) * u_iceLight, 1.0);") },
      wgsl: { ...wgsl, fragment: wgsl.fragment.replace(end, "return vec4<f32>(max(col, vec3<f32>(0.0)) * aura.u_iceLight, 1.0);") },
      uniforms: { ...custom.uniforms, u_iceLight: { type: "f32", value: 1 } }
    }
  } as AuraMaterialSpec;
}

/** Sculpted faceted cryo-asteroid boulder geometry for `lod.meshlets` DAG partitioning. */
function buildCryoAsteroidGeometry(): AuraCustomGeometrySpec {
  const latBands = 10;
  const lonBands = 14;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let lat = 0; lat <= latBands; lat++) {
    const v = lat / latBands;
    const theta = v * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon++) {
      const u = lon / lonBands;
      const phi = u * Math.PI * 2;
      const x0 = Math.cos(phi) * sinT;
      const y0 = cosT;
      const z0 = Math.sin(phi) * sinT;
      const crag =
        1.0 +
        0.19 * Math.sin(x0 * 3.8 + y0 * 2.7) +
        0.12 * Math.cos(z0 * 4.5 - x0 * 3.1) +
        0.07 * Math.sin(y0 * 6.2 + z0 * 5.4);
      const r = 4.6 * crag;
      pos.push(x0 * r, y0 * r * 0.84, z0 * r);
      const inv = 1 / Math.hypot(x0, y0 / 0.84, z0);
      norm.push(x0 * inv, (y0 / 0.84) * inv, z0 * inv);
      uv.push(u * 2, v * 2);
    }
  }

  const stride = lonBands + 1;
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const a = lat * stride + lon;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  return geometry.define({
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx)
  });
}

/** Faceted octahedral mineral crystal pickup geometry for `material.gemstone`. */
function buildMineralCrystalGeometry(): AuraCustomGeometrySpec {
  const r = 0.62;
  const h = 1.18;
  const ring: readonly (readonly [number, number, number])[] = [
    [r, 0, 0],
    [0, 0, r],
    [-r, 0, 0],
    [0, 0, -r]
  ];
  const top: readonly [number, number, number] = [0, h, 0];
  const bot: readonly [number, number, number] = [0, -h * 0.72, 0];

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pushTri = (a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    nx *= inv; ny *= inv; nz *= inv;
    const base = pos.length / 3;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uv.push(0.5, 1, 0, 0, 1, 0);
    idx.push(base, base + 1, base + 2);
  };

  for (let i = 0; i < 4; i++) {
    const p0 = ring[i]!;
    const p1 = ring[(i + 1) % 4]!;
    pushTri(top, p1, p0);
    pushTri(bot, p0, p1);
  }

  return geometry.define({
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx)
  });
}

/**
 * De-indexed toroidal orbital holographic ring with explicit per-vertex `a_barycentric`
 * attribute (`location(3)` in WGSL, `in vec3 a_barycentric` in GLSL ES 3.00) for
 * 100% WebGPU + WebGL2 parity with `material.blueprintWireframe`.
 */
function buildBlueprintOrbitalRingGeometry(majorRadius = 11.4, tubeRadius = 0.56, radialSegs = 8, tubularSegs = 36): AuraCustomGeometrySpec {
  const ringPos = (u: number, v: number): readonly [number, number, number] => {
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    const rr = majorRadius + tubeRadius * cv;
    return [rr * cu, rr * su, tubeRadius * sv];
  };
  const ringNorm = (u: number, v: number): readonly [number, number, number] => {
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    return [cv * cu, cv * su, sv];
  };

  const triCount = radialSegs * tubularSegs * 2;
  const vertCount = triCount * 3;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const barycentric = new Float32Array(vertCount * 3);
  const indices = new Uint32Array(vertCount);

  let vCursor = 0;
  const pushVertex = (
    p: readonly [number, number, number],
    n: readonly [number, number, number],
    uCoord: number,
    vCoord: number,
    corner: 0 | 1 | 2
  ) => {
    const p3 = vCursor * 3;
    const p2 = vCursor * 2;
    positions[p3] = p[0]; positions[p3 + 1] = p[1]; positions[p3 + 2] = p[2];
    normals[p3] = n[0]; normals[p3 + 1] = n[1]; normals[p3 + 2] = n[2];
    uvs[p2] = uCoord; uvs[p2 + 1] = vCoord;
    barycentric[p3] = corner === 0 ? 1 : 0;
    barycentric[p3 + 1] = corner === 1 ? 1 : 0;
    barycentric[p3 + 2] = corner === 2 ? 1 : 0;
    indices[vCursor] = vCursor;
    vCursor += 1;
  };

  for (let i = 0; i < tubularSegs; i++) {
    const u0 = (i / tubularSegs) * Math.PI * 2;
    const u1 = ((i + 1) / tubularSegs) * Math.PI * 2;
    for (let j = 0; j < radialSegs; j++) {
      const v0 = (j / radialSegs) * Math.PI * 2;
      const v1 = ((j + 1) / radialSegs) * Math.PI * 2;
      const p00 = ringPos(u0, v0), n00 = ringNorm(u0, v0);
      const p10 = ringPos(u1, v0), n10 = ringNorm(u1, v0);
      const p11 = ringPos(u1, v1), n11 = ringNorm(u1, v1);
      const p01 = ringPos(u0, v1), n01 = ringNorm(u0, v1);

      pushVertex(p00, n00, i / tubularSegs, j / radialSegs, 0);
      pushVertex(p10, n10, (i + 1) / tubularSegs, j / radialSegs, 1);
      pushVertex(p11, n11, (i + 1) / tubularSegs, (j + 1) / radialSegs, 2);

      pushVertex(p00, n00, i / tubularSegs, j / radialSegs, 0);
      pushVertex(p11, n11, (i + 1) / tubularSegs, (j + 1) / radialSegs, 1);
      pushVertex(p01, n01, i / tubularSegs, (j + 1) / radialSegs, 2);
    }
  }

  return geometry.define({
    positions,
    normals,
    uvs,
    indices,
    attributes: {
      barycentric: { itemSize: 3, data: barycentric }
    }
  });
}

export interface OrbitalV64Layer {
  update(state: RaceState, dt: number, aspect: number): void;
  dispose(): void;
}

export function mountOrbitalV64Layer(app: AuraApp): OrbitalV64Layer {
  // Cockpit & orbital station spatial reverb solver (`audio.acoustics`).
  const stationAcoustics = audio.acoustics({
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "cockpit-canopy", center: [0, 1.35, -0.8], normal: [0, -0.6, 0.8], widthMeters: 2.2, heightMeters: 1.6, material: "glass" },
      { id: "gantry-bulkhead-l", center: [-9.5, 4.5, -18], normal: [1, 0, 0], widthMeters: 24, heightMeters: 11, material: "metal" },
      { id: "gantry-bulkhead-r", center: [9.5, 4.5, -18], normal: [-1, 0, 0], widthMeters: 24, heightMeters: 11, material: "metal" },
      { id: "gantry-deck", center: [0, 0, -18], normal: [0, 1, 0], widthMeters: 20, heightMeters: 36, material: "metal" }
    ]
  });

  // Forward-facing 3D orbital sector telemetry readout (`text.gpu` layout & tabular reshape).
  const initialReadout = "SECTOR 01  CRATERLINE";
  const sectorGpuText = text.gpu({
    content: initialReadout,
    backend: "msdf",
    size: 0.86,
    tabular: true,
    align: "center",
    color: "#90f4ff",
    outlineColor: "#062138",
    outlineWidth: 0.07
  });

  let mounted = false;
  let disposed = false;
  let deferredRaf = 0;
  let primaryAsteroidLod: ReturnType<typeof lod.meshlets> | null = null;
  let holoRingHandle: AuraRuntimeNodeHandle | undefined;
  let telemetryTextHandle: AuraRuntimeNodeHandle | undefined;
  let crystalHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let coreHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let shardHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let asteroidHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let iceLight = 1;
  let elapsed = 0;
  let telemetryClock = 0;
  let lastReadout = initialReadout;

  const streamSecondaryOrbitalProps = (): void => {
    if (disposed || mounted || !app.nodes.add) return;
    mounted = true;
    const add = app.nodes.add.bind(app.nodes);

    // 1. Comet / cryo-asteroid crystalline material (`material.iceCrystal`) + virtual geometry meshlets (`lod.meshlets`).
    const iceCrystalMat = material.iceCrystal({
      crackDepth: 0.48,
      frostAmount: 0.42,
      subsurfaceColor: "#74d8ff",
      bubbles: 0.45,
      ior: 1.31
    });
    const asteroidGeo = buildCryoAsteroidGeometry(), asteroidMat = dimmableIce(iceCrystalMat);
    const asteroidPlacements = [
      { s: 32, side: -18.5, up: 4.5, scale: 1.25 },
      { s: 78, side: 20.0, up: 6.2, scale: 1.45 },
      { s: 145, side: -21.5, up: 5.0, scale: 1.35 }
    ] as const;

    const asteroidIds: string[] = [];
    for (let i = 0; i < asteroidPlacements.length; i++) {
      const cfg = asteroidPlacements[i]!;
      const f = mainFrame(cfg.s);
      const ax = f.p.x + f.side.x * cfg.side + f.up.x * cfg.up;
      const ay = f.p.y + f.side.y * cfg.side + f.up.y * cfg.up;
      const az = f.p.z + f.side.z * cfg.side + f.up.z * cfg.up;
      const node = lod.meshlets(asteroidGeo, {
        name: `orbit-v64-cryo-asteroid-${i}`,
        maxVertices: 64,
        maxTriangles: 128,
        maxLodLevels: 4,
        errorThresholdPx: 1.25,
        material: asteroidMat,
        position: [ax, ay, az],
        scale: [cfg.scale, cfg.scale, cfg.scale],
        castShadow: false,
        receiveShadow: true
      });
      if (i === 0) primaryAsteroidLod = node;
      // The rock is a mesh inside a group; the mesh needs an id of its own for its light to be set.
      const rock = node.toJSON() as Extract<AuraSceneNode, { readonly kind: "group" }>, id = `${rock.name}-mesh`;
      asteroidIds.push(id);
      add({ ...rock, children: rock.children.map((child) => ({ ...child, runtime: { id } }) as AuraSceneNode) });
    }

    // Orbiting cryo-comet fragments (`material.iceCrystal`) flanking the launch vista.
    const shardSpecs = [
      { s: 22, side: -13.5, up: 6.5, size: 1.55 },
      { s: 44, side: 14.2, up: 7.4, size: 1.75 },
      { s: 66, side: -14.8, up: 6.0, size: 1.4 }
    ] as const;
    const shardIds: string[] = [];
    for (let i = 0; i < shardSpecs.length; i++) {
      const cfg = shardSpecs[i]!;
      const id = `orbit-v64-comet-shard-${i}`;
      shardIds.push(id);
      const f = mainFrame(cfg.s);
      const px = f.p.x + f.side.x * cfg.side + f.up.x * cfg.up;
      const py = f.p.y + f.side.y * cfg.side + f.up.y * cfg.up;
      const pz = f.p.z + f.side.z * cfg.side + f.up.z * cfg.up;
      add(
        geometry
          .custom(buildMineralCrystalGeometry(), {
            name: id,
            material: iceCrystalMat,
            castShadow: false,
            receiveShadow: false
          })
          .position(px, py, pz)
          .scale([cfg.size, cfg.size * 1.4, cfg.size])
          .runtime({ id })
      );
    }

    // 2. Deep-space bioluminescent energy cores (`material.bioluminescent`) seated on flanking station pylons.
    const bioCoreMat = material.bioluminescent({
      pulseHz: 1.15,
      veinColor: "#38f5ff",
      baseColor: "#0c213d",
      translucency: 0.62,
      scale: 3.2
    });
    const pylonMat = material.pbr({ color: "#202b3d", roughness: 0.42, metallic: 0.72 });
    const coreSpecs = [
      { s: 18, side: -8.6 },
      { s: 18, side: 8.6 },
      { s: 56, side: -8.8 },
      { s: 56, side: 8.8 }
    ] as const;
    const coreIds: string[] = [];
    for (let i = 0; i < coreSpecs.length; i++) {
      const cfg = coreSpecs[i]!;
      const id = `orbit-v64-bio-core-${i}`;
      coreIds.push(id);
      const f = mainFrame(cfg.s);
      const px = f.p.x + f.side.x * cfg.side;
      const py = f.p.y + f.side.y * cfg.side;
      const pz = f.p.z + f.side.z * cfg.side;
      add(
        group(
          `orbit-v64-pylon-${i}`,
          [
            primitives.cylinder({
              name: `orbit-v64-pylon-base-${i}`,
              size: [1.3, 2.2, 1.3],
              position: [0, 1.0, 0],
              material: pylonMat,
              castShadow: false,
              receiveShadow: true
            }),
            primitives
              .sphere({
                name: id,
                size: 1.48,
                params: { widthSegments: 18, heightSegments: 14 },
                material: bioCoreMat,
                castShadow: false,
                receiveShadow: false
              })
              .position(0, 2.85, 0)
              .runtime({ id })
          ]
        ).position(px, py, pz)
      );
    }

    // 3. Faceted mineral crystal pickups (`material.gemstone`) spinning along orbital verge beacons.
    const sapphireMat = material.gemstone({
      preset: "sapphire",
      bounces: 3,
      dispersion: 0.045,
      spectralBands: 3,
      color: "#4ce2ff"
    });
    const amethystMat = material.gemstone({
      preset: "amethyst",
      bounces: 3,
      dispersion: 0.038,
      spectralBands: 3,
      color: "#c078ff"
    });
    const crystalGeo = buildMineralCrystalGeometry();
    const crystalSpecs = [
      { s: 10, side: -7.1 },
      { s: 10, side: 7.1 },
      { s: 34, side: -7.2 },
      { s: 34, side: 7.2 },
      { s: 64, side: -7.2 },
      { s: 64, side: 7.2 }
    ] as const;
    const crystalIds: string[] = [];
    for (let i = 0; i < crystalSpecs.length; i++) {
      const cfg = crystalSpecs[i]!;
      const id = `orbit-v64-gem-pickup-${i}`;
      crystalIds.push(id);
      const f = mainFrame(cfg.s);
      const px = f.p.x + f.side.x * cfg.side + f.up.x * 1.45;
      const py = f.p.y + f.side.y * cfg.side + f.up.y * 1.45;
      const pz = f.p.z + f.side.z * cfg.side + f.up.z * 1.45;
      add(
        geometry
          .custom(crystalGeo, {
            name: id,
            material: i % 2 === 0 ? sapphireMat : amethystMat,
            castShadow: false,
            receiveShadow: false
          })
          .position(px, py, pz)
          .runtime({ id })
      );
    }

    // 4. Orbital HUD/station holographic ring (`material.blueprintWireframe` with explicit `barycentric`).
    // Placed at s = 68 (right ahead of the s = 35 menu grid and s = 72 start/finish arch) so both title and chase cameras read it forward.
    const gateFrame = mainFrame(68);
    // Face the ring & telemetry gantry back toward the approaching start-grid & menu camera (-tangent).
    const gateYaw = Math.atan2(-gateFrame.tangent.x, -gateFrame.tangent.z);
    const blueprintMat = material.blueprintWireframe({
      lineColor: "#3ce8ff",
      fillColor: "#061d38",
      thickness: 1.4,
      dash: true,
      dashFrequency: 10,
      glow: 1.35,
      fillOpacity: 0.16
    });
    const ringGeo = buildBlueprintOrbitalRingGeometry(11.4, 0.56, 8, 36);
    add(
      geometry
        .custom(ringGeo, {
          name: "orbit-v64-holo-ring",
          material: blueprintMat,
          castShadow: false,
          receiveShadow: false
        })
        .position(
          gateFrame.p.x + gateFrame.up.x * 5.2,
          gateFrame.p.y + gateFrame.up.y * 5.2,
          gateFrame.p.z + gateFrame.up.z * 5.2
        )
        .rotate(0, gateYaw, 0)
        .runtime({ id: "orbit-v64-holo-ring" })
    );

    // 5. Forward-facing 3D orbital sector telemetry readout (`text.gpu` layout & live reshape + SDF `text3D`).
    const panelWidth = Math.max(9.2, sectorGpuText.layout.width + 1.6);
    const panelHeight = Math.max(1.22, sectorGpuText.layout.height + 0.42);
    add(
      group(
        "orbit-v64-telemetry-gantry",
        [
          primitives.box({
            name: "orbit-v64-telemetry-backing",
            size: [panelWidth, panelHeight, 0.16],
            position: [0, 0, -0.14],
            material: material.pbr({
              color: "#09182b",
              roughness: 0.28,
              metallic: 0.65,
              emissive: "#0d3556",
              emissiveIntensity: 0.32
            }),
            castShadow: false,
            receiveShadow: false
          }),
          text3D(sectorGpuText.layout.content, {
            name: "orbit-v64-telemetry-text",
            backend: "sdf",
            sdfGlyphAtlas: "shared",
            size: 0.78,
            depth: 0.025,
            letterSpacing: 0.04,
            material: material.emissive({
              color: "#90f4ff",
              emissive: "#38e8ff",
              emissiveIntensity: 1.35,
              roughness: 0.35
            }),
            castShadow: false,
            receiveShadow: false
          })
            .position(0, 0, 0.02)
            .runtime({ id: "orbit-v64-telemetry-text" })
        ]
      )
        .position(
          gateFrame.p.x + gateFrame.up.x * 9.8,
          gateFrame.p.y + gateFrame.up.y * 9.8,
          gateFrame.p.z + gateFrame.up.z * 9.8
        )
        .rotate(0, gateYaw, 0)
    );

    holoRingHandle = app.nodes.get("orbit-v64-holo-ring");
    telemetryTextHandle = app.nodes.get("orbit-v64-telemetry-text");
    crystalHandles = crystalIds.map((id) => app.nodes.get(id));
    coreHandles = coreIds.map((id) => app.nodes.get(id));
    shardHandles = shardIds.map((id) => app.nodes.get(id));
    asteroidHandles = asteroidIds.map((id) => app.nodes.get(id));
  };

  if (typeof requestAnimationFrame === "function") {
    deferredRaf = requestAnimationFrame(() => {
      deferredRaf = requestAnimationFrame(streamSecondaryOrbitalProps);
    });
  } else {
    streamSecondaryOrbitalProps();
  }

  return {
    update(state: RaceState, dt: number, aspect: number): void {
      const safeDt = Math.max(0, Math.min(0.05, dt));
      elapsed += safeDt;
      if (asteroidHandles.length > 0 && iceLight !== iceLightFor(aspect)) {
        iceLight = iceLightFor(aspect);
        for (const rock of asteroidHandles) rock?.setUniform?.("u_iceLight", iceLight);
      }

      // Spin mineral crystal pickups & tumble cryo-comet shards smoothly
      for (let i = 0; i < crystalHandles.length; i++) {
        crystalHandles[i]?.setRotation(0.18 * Math.sin(elapsed + i), elapsed * 1.45 + i * 1.1, 0);
      }
      for (let i = 0; i < shardHandles.length; i++) {
        shardHandles[i]?.setRotation(elapsed * 0.25 + i, elapsed * 0.42 + i * 1.3, 0.2);
      }
      for (let i = 0; i < coreHandles.length; i++) {
        const s = 1 + Math.sin(elapsed * 3.1 + i * 1.5) * 0.05;
        coreHandles[i]?.setScale([s, s, s]);
      }

      // Subtle holographic ring axial rotation around track tangent
      if (holoRingHandle) {
        const gateFrame = mainFrame(68);
        const gateYaw = Math.atan2(-gateFrame.tangent.x, -gateFrame.tangent.z);
        holoRingHandle.setRotation(0, gateYaw, elapsed * 0.22);
      }

      // Reshape forward-facing 3D orbital sector telemetry readout (`text.gpu`) on sector/lap updates
      const lapNum = Math.max(1, Math.min(9, state.lap + 1));
      const sectorNum = Math.max(1, Math.min(4, Math.floor(((state.s % COURSE_LENGTH + COURSE_LENGTH) % COURSE_LENGTH) / (COURSE_LENGTH * 0.25)) + 1));
      const nextReadout = `SECTOR 0${sectorNum}  LAP 0${lapNum}`;
      if (nextReadout !== lastReadout) {
        lastReadout = nextReadout;
        const reshaped = sectorGpuText.reshape(nextReadout);
        telemetryTextHandle?.setText?.(reshaped.content);
      }

      // Periodically evaluate virtual geometry meshlet LOD cut & cockpit/station acoustics
      telemetryClock += safeDt;
      if (telemetryClock >= 0.3) {
        telemetryClock = 0;
        const rf = mainFrame(state.s);
        if (primaryAsteroidLod) {
          primaryAsteroidLod.selectCut({
            position: [rf.p.x, rf.p.y + 4, rf.p.z],
            fovYRad: 1.12,
            viewportHeightPx: 720
          });
        }
        stationAcoustics.traceDirectPath([0, 1.4, -3], [0, 1.5, 1.2]);
        stationAcoustics.evaluateDoppler({
          sourcePosition: [0, 3.5, -18],
          sourceVelocity: [0, 0, 0],
          listenerPosition: [0, 1.5, 0],
          listenerVelocity: [0, 0, -Math.max(0, state.speed)]
        });
      }
    },
    dispose(): void {
      disposed = true;
      if (deferredRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(deferredRaf);
      }
      holoRingHandle = undefined;
      telemetryTextHandle = undefined;
      crystalHandles = [];
      coreHandles = [];
      shardHandles = [];
      asteroidHandles = [];
      primaryAsteroidLod = null;
    }
  };
}
