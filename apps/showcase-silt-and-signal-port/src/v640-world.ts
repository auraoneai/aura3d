/**
 * Aura3D 6.4.2 route wrapper for Duneglide (`showcase-silt-and-signal-port`).
 * Augments the base desert world with:
 *  - `world.flock` (soaring desert hawks) & `world.leaves` (wind-blown desert chaff)
 *  - `world.aeolianSurface` (wind-rippled aeolian sand dunes), streamed post-first-frame
 *  - `lod.meshlets`: virtual geometry meshlet LOD for sculpted sandstone canyon mesas
 *  - `world.pcg`: procedural desert boulder & shrub biome placement excluding the launch corridor
 *  - `material.silhouetteRelief`: deep parallax eroded sandstone strata on canyon mesas & escarpments
 *  - `material.wearLayer`: wind-blasted desert rust/sand patina on grounded valley signal-relay plinths
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional shadow pass & Float64 clipmap snapping
 *  - `audio.acoustics`: open sandstone canyon acoustic slapback impulse & direct-path solver
 *
 * Streams secondary & distant props after the first rendered frame via `app.nodes.add` to keep
 * cold-load startup fast (<2.5 s).
 */
import {
  audio,
  geometry,
  lod,
  material,
  primitives,
  shadows,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraSceneNode
} from "@aura3d/engine";
import { CHAPTERS } from "../../../examples/silt-and-signal-port/chapters-data";
import type { Sim } from "../../../examples/silt-and-signal-port/sim";
import {
  buildWorld as baseBuildWorld,
  type BuildOptions,
  type World,
  type WorldRuntime
} from "../../../examples/silt-and-signal-port/world";
import { mountVsm } from "../../../examples/shared/vsm-node";

export { type BuildOptions, type World, type WorldRuntime };

/** Sculpted multi-tiered eroded sandstone mesa monolith for `lod.meshlets` virtual geometry DAG. */
function buildSandstoneMesaGeometry(): AuraCustomGeometrySpec {
  const rings: readonly (readonly [number, number, number])[] = [
    // [y, radius, irregularSeed]
    [0.0, 14.5, 0.0],
    [3.8, 12.8, 0.8],
    [7.2, 10.6, 1.7],
    [10.8, 9.2, 2.4],
    [14.2, 7.6, 3.1],
    [16.8, 6.4, 3.9]
  ];
  const segs = 18;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const [y, rad, seed] = rings[r]!;
    const v = r / (rings.length - 1);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const a = u * Math.PI * 2;
      const crag = 1 + 0.14 * Math.sin(a * 3 + seed) + 0.07 * Math.cos(a * 5 - seed * 1.4);
      const x = Math.cos(a) * rad * crag;
      const z = Math.sin(a) * rad * crag;
      pos.push(x, y, z);
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const ny = 0.24;
      const inv = 1 / Math.hypot(nx, ny, nz);
      norm.push(nx * inv, ny * inv, nz * inv);
      uv.push(u * 4, v * 2.5);
    }
  }

  const rowStride = segs + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * rowStride + s;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  // Flat mesa plateau cap
  const topY = rings[rings.length - 1]![0];
  const centerIdx = pos.length / 3;
  pos.push(0, topY + 0.15, 0);
  norm.push(0, 1, 0);
  uv.push(0.5, 0.5);
  const topStart = (rings.length - 1) * rowStride;
  for (let s = 0; s < segs; s++) {
    idx.push(centerIdx, topStart + s + 1, topStart + s);
  }

  return geometry.define({
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx)
  });
}

export function buildWorld(chapter: number, buildOptions: BuildOptions = {}): World {
  const base = baseBuildWorld(chapter, buildOptions);
  const scene = base.scene;
  const ch = CHAPTERS[chapter] ?? CHAPTERS[0]!;
  const firstPt = ch.objectives[0]?.points[0];
  const baseX = firstPt?.x ?? 0;
  const baseZ = (firstPt?.z ?? -40) + 12;

  // Lightweight near-field living sky & chaff stay on initial mount.
  const hawksNode = {
    ...world.flock({
      id: "duneglide-v64-hawks",
      name: "duneglide-v64-hawks",
      preset: "birds",
      count: 20,
      bounds: [32, 9, 32],
      seed: 6453
    }).toJSON(),
    position: [baseX, base.terrain.heightAt(baseX, baseZ) + 22, baseZ - 26] as const,
    runtime: { id: "duneglide-v64-hawks" }
  };
  scene.add(hawksNode);

  const chaffNode = {
    ...world.leaves({
      id: "duneglide-v64-chaff",
      name: "duneglide-v64-chaff",
      preset: "autumn",
      count: 48,
      windTurbulence: 1.55,
      swirlRadius: 18,
      height: 8.5,
      windDirection: [0.92, -0.05, 0.38],
      seed: 6454
    }).toJSON(),
    position: [baseX, base.terrain.heightAt(baseX, baseZ) + 0.5, baseZ] as const,
    runtime: { id: "duneglide-v64-chaff" }
  };
  scene.add(chaffNode);

  // 6-level Virtual Shadow Maps (`shadows.vsm`).
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "duneglide-v64-vsm",
    sunDirection: [0.48, 0.52, -0.71],
    intensity: 0.56,
    poolProfile: "desktop",
    levels: 6
  });

  // Open sandstone canyon acoustic slapback solver (`audio.acoustics`).
  const canyonAcoustics = audio.acoustics({
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "canyon-west-wall", center: [-48, 18, -60], normal: [1, 0, 0], widthMeters: 120, heightMeters: 42, material: "stone" },
      { id: "canyon-east-wall", center: [48, 18, -60], normal: [-1, 0, 0], widthMeters: 120, heightMeters: 42, material: "stone" },
      { id: "canyon-basin-floor", center: [0, 0, -60], normal: [0, 1, 0], widthMeters: 96, heightMeters: 140, material: "stone" }
    ]
  });

  return {
    ...base,
    scene,
    bind(app: AuraApp, bindOptions?: Parameters<World["bind"]>[1]): WorldRuntime {
      const inner = base.bind(app, bindOptions);
      const hawksHandle = app.nodes.get("duneglide-v64-hawks");
      const chaffHandle = app.nodes.get("duneglide-v64-chaff");

      try {
        mountVsm(app, vsm);
      } catch {
        /* route without a node registry */
      }

      // Stream secondary/distant 6.4.2 desert props after the first frame for fast cold-load (<2.5 s):
      //  - `world.aeolianSurface` flanking wind-rippled sand dunes
      //  - `lod.meshlets` + `material.silhouetteRelief` eroded sandstone canyon mesas
      //  - `world.pcg` procedural desert boulders & shrubs excluding the launch corridor
      //  - `material.wearLayer` wind-blasted desert rust/sand relay plinths
      let secondaryMounted = false;
      let mesaMeshlets: ReturnType<typeof lod.meshlets> | null = null;
      let deferredRaf = 0;

      const mountSecondaryDesertProps = (): void => {
        if (secondaryMounted || !app.nodes.add) return;
        secondaryMounted = true;
        const add = app.nodes.add.bind(app.nodes);

        // 1. Aeolian sand dunes flanking the launch basin (`world.aeolianSurface`)
        const leftX = baseX - 54;
        const leftZ = baseZ - 32;
        const leftY = base.terrain.heightAt(leftX, leftZ) - 0.65;
        add(
          world
            .aeolianSurface({
              id: "duneglide-v64-aeolian-west",
              name: "duneglide-v64-aeolian-west",
              biome: "sand",
              glints: true,
              gusts: 0.72,
              wind: [6.8, 0.28, 2.4],
              rippleFrequency: 8.5,
              rippleAmplitude: 0.26,
              glintIntensity: 1.35,
              seed: 6451
            })
            .position(leftX, leftY, leftZ)
            .scale([1.9, 1.15, 2.2]) as unknown as AuraSceneNode
        );

        const rightX = baseX + 54;
        const rightZ = baseZ - 48;
        const rightY = base.terrain.heightAt(rightX, rightZ) - 0.65;
        add(
          world
            .aeolianSurface({
              id: "duneglide-v64-aeolian-east",
              name: "duneglide-v64-aeolian-east",
              biome: "sand",
              glints: true,
              gusts: 0.68,
              wind: [6.8, 0.28, 2.4],
              rippleFrequency: 9.0,
              rippleAmplitude: 0.24,
              glintIntensity: 1.3,
              seed: 6452
            })
            .position(rightX, rightY, rightZ)
            .scale([1.9, 1.15, 2.2]) as unknown as AuraSceneNode
        );

        // 2. Deep parallax eroded sandstone strata (`material.silhouetteRelief`) + meshlet LOD mesas (`lod.meshlets`)
        const strataReliefMat = material.silhouetteRelief({
          baseColor: "#c88652",
          depth: 0.075,
          steps: 14,
          refinementSteps: 5,
          tileScale: 2.6,
          selfShadow: true,
          roughness: 0.84,
          clipSilhouette: false
        });
        const mesaGeo = buildSandstoneMesaGeometry();
        const westMesaX = baseX - 66;
        const westMesaZ = baseZ - 88;
        const westMesaY = base.terrain.heightAt(westMesaX, westMesaZ) - 2.4;
        mesaMeshlets = lod.meshlets(mesaGeo, {
          name: "duneglide-v64-mesa-west",
          maxVertices: 64,
          maxTriangles: 128,
          maxLodLevels: 4,
          errorThresholdPx: 1.2,
          material: strataReliefMat,
          position: [westMesaX, westMesaY, westMesaZ],
          scale: [1.35, 1.25, 1.35],
          castShadow: false,
          receiveShadow: true
        });
        add(mesaMeshlets);

        const eastMesaX = baseX + 72;
        const eastMesaZ = baseZ - 124;
        const eastMesaY = base.terrain.heightAt(eastMesaX, eastMesaZ) - 2.4;
        const eastMesa = lod.meshlets(mesaGeo, {
          name: "duneglide-v64-mesa-east",
          maxVertices: 64,
          maxTriangles: 128,
          maxLodLevels: 4,
          errorThresholdPx: 1.25,
          material: strataReliefMat,
          position: [eastMesaX, eastMesaY, eastMesaZ],
          rotation: [0, 1.2, 0],
          scale: [1.5, 1.4, 1.5],
          castShadow: false,
          receiveShadow: true
        });
        add(eastMesa);

        // 3. Procedural desert boulder & shrub biome scatter (`world.pcg`) excluding the glider launch lane
        const pcgDesert = world.pcg({
          id: "duneglide-v64-pcg-desert",
          name: "duneglide-v64-pcg-desert",
          bounds: { minX: baseX - 104, maxX: baseX + 104, minZ: baseZ - 220, maxZ: baseZ + 12 },
          chunkSize: 64,
          seed: 6455,
          heightAt: (x, z) => base.terrain.heightAt(x, z),
          biomes: [
            {
              id: "desert-boulders",
              asset: "desert_boulder",
              minDistance: 16,
              density: 0.55,
              slopeDeg: [0, 32],
              scaleRange: [0.85, 1.75],
              sink: 0.25
            },
            {
              id: "desert-shrubs",
              asset: "desert_shrub",
              minDistance: 10.5,
              density: 0.45,
              slopeDeg: [0, 26],
              scaleRange: [0.65, 1.2],
              sink: 0.08
            }
          ],
          blockers: [
            {
              id: "launch-corridor",
              kind: "road",
              shape: { type: "circle", x: baseX, z: baseZ - 22, radius: 18 }
            }
          ],
          autoCook: true
        });
        add(pcgDesert as unknown as AuraSceneNode);

        // 4. Wind-blasted desert rust/sand patina (`material.wearLayer`) on grounded valley signal-relay plinths
        const weatheredMetalBase = material.pbr({ color: "#7c5a43", roughness: 0.76, metallic: 0.24 });
        const rustPatinaMat = material.wearLayer(weatheredMetalBase, {
          kind: "rust",
          amount: 0.58,
          scale: 3.4,
          color: "#9a4a28",
          seed: 6456
        });
        const relayOffsets: readonly (readonly [number, number])[] = [
          [-24, -46],
          [26, -78],
          [-30, -118],
          [28, -152]
        ];
        for (let i = 0; i < relayOffsets.length; i++) {
          const [ox, oz] = relayOffsets[i]!;
          const px = baseX + ox;
          const pz = baseZ + oz;
          const py = base.terrain.heightAt(px, pz) + 1.45;
          add(
            primitives
              .box({
                name: `duneglide-v64-relay-plinth-${i}`,
                size: [1.65, 3.6, 1.65],
                material: rustPatinaMat,
                castShadow: false,
                receiveShadow: true
              })
              .position(px, py, pz)
              .rotate(0, i * 0.65, 0)
          );
        }
      };

      if (typeof requestAnimationFrame === "function") {
        deferredRaf = requestAnimationFrame(() => {
          deferredRaf = requestAnimationFrame(mountSecondaryDesertProps);
        });
      } else {
        mountSecondaryDesertProps();
      }

      let telemetryClock = 0;

      return {
        ...inner,
        update(sim: Sim, dt: number, time: number, aspect: number, cut?: boolean): void {
          inner.update(sim, dt, time, aspect, cut);
          const safeDt = Math.max(0, Math.min(0.05, dt));
          const s = sim.state;
          const groundY = base.terrain.heightAt(s.x, s.z);
          hawksHandle?.setPosition(s.x, Math.max(groundY + 18, s.y + 12), s.z - 16);
          chaffHandle?.setPosition(s.x, Math.max(groundY + 0.2, s.y - 3.0), s.z);

          // Snap VSM L0 clipmap origin & evaluate canyon meshlet LOD cut + acoustic slapback every 0.3s.
          vsm.snapOrigin([s.x, s.y, s.z], 0);
          telemetryClock += safeDt;
          if (telemetryClock >= 0.3) {
            telemetryClock = 0;
            if (mesaMeshlets) {
              mesaMeshlets.selectCut({
                position: [s.x, s.y + 4, s.z + 10],
                fovYRad: 1.05,
                viewportHeightPx: 720
              });
            }
            canyonAcoustics.traceDirectPath([s.x, Math.max(2, s.y), s.z - 6], [s.x, Math.max(3, s.y + 2), s.z + 8]);
            canyonAcoustics.traceImpulseResponse([s.x, Math.max(2, s.y), s.z - 12], [s.x, Math.max(3, s.y + 2), s.z + 8], {
              rayCount: 16,
              maxBounces: 2,
              seed: 6457
            });
          }
          void deferredRaf;
        }
      };
    }
  };
}
