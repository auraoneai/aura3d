/**
 * `shadows.rayTraced`, second pass: casters that used to fall back to the screen-space march. Skinned characters are
 * skinned on the CPU into a BVH proxy refitted every pose change; instanced crowds are TLAS instances of one BLAS;
 * meshes over `maxTriangles` are traced as a decimated LOD; alpha-tested casters cut their traced shadow by the
 * base-color map. Budgets are median frame times at 1280x720, device pixel ratio 1, on an Apple M-series GPU.
 */
import { camera, character, instances, lights, material, model, primitives, scene, shadows, texture } from "@aura3d/engine";
import type { AuraApp } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

function floor(size = 24) {
  return primitives.plane({ name: "floor", size: [size, 1, size], material: material.pbr({ color: "#c9c4b9", roughness: 0.9 }), receiveShadow: true });
}

function sun(position: readonly [number, number, number]) {
  return lights.directional({ name: "sun", position: [...position], target: [0, 0, 0], intensity: 3, shadow: true });
}

function rayTracedDiagnostics(app: AuraApp): unknown {
  const lighting = (app as unknown as { lighting?: { diagnostics?: () => { contactShadows?: { rayTraced?: unknown } } } }).lighting;
  return lighting?.diagnostics?.().contactShadows?.rayTraced ?? null;
}

/** 64x64 leaf: an opaque ellipse with four round holes; outside the ellipse alpha 0. */
function leafTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const u = (x + 0.5) / size - 0.5, v = (y + 0.5) / size - 0.5;
    const inside = (u * u) / 0.2 + (v * v) / 0.12 < 1;
    const hole = [[-0.2, -0.1], [0.2, -0.1], [-0.2, 0.12], [0.2, 0.12]].some(([cx, cy]) => (u - cx!) ** 2 + (v - cy!) ** 2 < 0.0049);
    data.set([70, 140, 60, inside && !hole ? 255 : 0], (y * size + x) * 4);
  }
  const handle = texture.data({ width: size, height: size, data, colorSpace: "srgb" });
  handle.magFilter = "nearest";
  return handle;
}

export const RAY_TRACED_2_CASES: readonly VerifyCase[] = [
  {
    id: "rt-skinned-walk",
    title: "Ray-traced sun shadow of a walking skinned character follows the pose",
    build: () => scene()
      .camera(camera.perspective({ position: [3.2, 2.2, 4.2], target: [0, 0.9, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.2 }))
      .add(sun([4, 7, 2]))
      .add(floor())
      .add(model(character.builtInHumanoidAsset(), { name: "walker", castShadow: true }).animate({ clip: "Walk", loop: true }))
      .add(shadows.rayTraced({ sunAngularRadius: 0.005, samples: 2 })),
    frameBudgetMs: { webgl2: 12, webgpu: 10 },
    criteria: [
      "The character's shadow on the floor shows two separate legs and swinging arms matching the walk pose of the captured frame (not a static T-pose or rest-pose silhouette, not a box).",
      "Across two captures 0.5 s apart the leg shadows have visibly changed position along with the legs.",
      "The shadow is attached at both feet (no gap between sole and shadow).",
      "__AURA3D_VERIFY__.probe.excluded is 0, probe.refitted >= 1 on most frames (or probe.blasRebuilt true), and no console line RAY_TRACED_SHADOWS_PARTIAL mentions \"deformed\"."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-instanced-forest",
    title: "Ray-traced shadows of 10 000 instanced trees from one BLAS",
    build: () => {
      const transforms: { position: readonly [number, number, number]; scale: readonly [number, number, number] }[] = [];
      for (let i = 0; i < 10_000; i += 1) {
        const x = (i % 100) - 49.5, z = Math.floor(i / 100) - 49.5;
        const h = 0.8 + ((i * 7919) % 13) / 13;
        transforms.push({ position: [x * 0.9 + ((i * 31) % 7) * 0.05, h / 2, z * 0.9], scale: [0.25, h, 0.25] });
      }
      return scene()
        .camera(camera.perspective({ position: [9, 7, 9], target: [0, 0, 0], fov: 50 }))
        .add(lights.ambient({ intensity: 0.2 }))
        .add(sun([6, 10, 3]))
        .add(floor(100))
        .add(instances.box({ name: "trees", size: [1, 1, 1], castShadow: true, transforms, material: material.pbr({ color: "#3f6b3a", roughness: 0.8 }) } as never))
        .add(shadows.rayTraced({ sunAngularRadius: 0.01 }));
    },
    frameBudgetMs: { webgl2: 16, webgpu: 14 },
    criteria: [
      "Every visible trunk casts a shadow pointing the same way; trunks shadow their neighbours where the geometry implies it.",
      "No region of the field has trunks without shadows (all instances are traced, none left to the screen-space march).",
      "__AURA3D_VERIFY__.probe.instances is 10000, probe.blas is 1 (plus the floor: 2), probe.excluded is 0, probe.rebuilt is false at the end (static).",
      "Median frame time within budget on both backends."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-lod-budget",
    title: "Ray-traced shadow of a dense mesh over maxTriangles is traced as a LOD",
    build: () => scene()
      .camera(camera.perspective({ position: [4, 3.5, 5], target: [0, 1, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.2 }))
      .add(sun([3, 8, 2]))
      .add(floor())
      .add(primitives.sphere({ name: "dense-ball", size: 1.6, position: [0, 1.4, 0], castShadow: true, params: { widthSegments: 256, heightSegments: 128 }, material: material.pbr({ color: "#b0573d" }) }))
      .add(primitives.box({ name: "post", size: [0.12, 1.2, 0.12], position: [1.6, 0.6, 0], castShadow: true, material: material.pbr({ color: "#3d4450" }) }))
      .add(shadows.rayTraced({ sunAngularRadius: 0.004, maxTriangles: 8000 })),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "The ball casts a round, detached shadow (a faceted outline at most a few pixels off a circle is acceptable); the post casts its own thin shadow.",
      "Neither caster is missing its shadow and there is no screen-space-march-only darkening (contact-only shading) under the ball.",
      "__AURA3D_VERIFY__.probe.triangles <= 8000, probe.excluded is 0, probe.approximated >= 1, and the console shows one RAY_TRACED_SHADOWS_APPROXIMATED line naming dense-ball with reason lod."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-alpha-leaves",
    title: "Ray-traced shadow of alpha-tested leaf cards shows the leaf shape and holes",
    build: () => {
      const stage = scene()
        .camera(camera.perspective({ position: [0, 5, 4.5], target: [0, 0.5, 0], fov: 45 }))
        .add(lights.ambient({ intensity: 0.25 }))
        .add(sun([1, 10, 1]))
        .add(floor())
        .add(shadows.rayTraced({ sunAngularRadius: 0 }));
      const leaf = leafTexture();
      [-1.6, 0, 1.6].forEach((x, index) => {
        stage.add(primitives.plane({
          name: `leaf-${index}`, size: [1.4, 1, 1.4], position: [x, 1.4, 0], castShadow: true,
          material: material.pbr({ color: "#ffffff", texture: leaf as never, alphaMode: "mask", alphaCutoff: 0.5, side: "double" })
        }));
      });
      return stage;
    },
    frameBudgetMs: { webgl2: 9, webgpu: 8 },
    criteria: [
      "Each of the three cards renders as a green ellipse with four round holes (alpha test).",
      "Each floor shadow is an ellipse with four lit round holes, not a square card shadow and not a solid ellipse.",
      "The area outside each ellipse but inside the card's square is lit on the floor.",
      "WebGL2 and WebGPU shadows match in shape; __AURA3D_VERIFY__.probe.alphaInstances is 3 and probe.excluded is 0."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-moving-rigid",
    title: "Moving rigid caster: TLAS-only updates keep the shadow attached",
    build: () => scene()
      .camera(camera.perspective({ position: [5, 4, 6], target: [0, 0.5, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.2 }))
      .add(sun([4, 9, 3]))
      .add(floor())
      .add(primitives.box({ name: "mover", size: [0.8, 0.8, 0.8], position: [0, 0.4, 0], castShadow: true, material: material.pbr({ color: "#4b6fb5" }) }))
      .add(primitives.cylinder({ name: "column", size: [0.4, 2, 0.4], position: [-2, 1, -1], castShadow: true, material: material.pbr({ color: "#888888" }) }))
      .add(shadows.rayTraced({ sunAngularRadius: 0.01 })),
    animate: (app, t) => app.nodes.get("mover")?.setPosition(Math.sin(t * 1.5) * 2.5, 0.4, 0),
    frameBudgetMs: { webgl2: 9, webgpu: 8 },
    criteria: [
      "The moving box's shadow stays attached to its base in every captured frame (no lag of more than ~2 px behind the box).",
      "The column's shadow is unchanged while the box moves.",
      "__AURA3D_VERIFY__.probe.blasRebuilt is false and probe.rebuilt is true at the end (TLAS updated, BLASes kept)."
    ],
    probe: rayTracedDiagnostics
  }
];
