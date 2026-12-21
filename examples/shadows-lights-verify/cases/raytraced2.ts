/**
 * `shadows.rayTraced`: casters that used to fall back to the screen-space march. Skinned characters are skinned on the
 * CPU into their BLAS, refitted every pose change; instanced crowds are TLAS instances of one BLAS; meshes over
 * `maxTriangles` are traced at a BVH LOD; alpha-tested casters cut their traced shadow by the base-color map, vertex
 * alpha and billboard masks (atlas filled on the GPU); points, sprites and lines trace as sun-facing quads. Budgets are median frame times at 1280x720, device pixel ratio 1, on an Apple M-series GPU.
 */
import { camera, character, geometry, instances, lines, lights, material, model, points, primitives, scene, shadows, sprites, texture } from "@aura3d/engine";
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
      "__AURA3D_VERIFY__.probe.excluded is 0, probe.refitted >= 1 on most frames (or probe.blasRebuilt true), and no console line contains RAY_TRACED_SHADOWS_PARTIAL."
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
      "__AURA3D_VERIFY__.probe.instances is 10001 (10 000 trees + floor), probe.blas is 2, probe.excluded is 0, probe.rebuilt is false at the end (static).",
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
      "__AURA3D_VERIFY__.probe.triangles <= 8000, probe.excluded is 0, probe.lod is 1 (dense-ball at its BVH LOD), and no console line contains RAY_TRACED_SHADOWS_PARTIAL."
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
  },
  {
    id: "rt-points-lines-sprites",
    title: "Ray-traced shadows of points, a world-width line, a dashed line and an alpha-tested sprite",
    build: () => {
      const cloud: [number, number, number][] = [];
      for (let i = 0; i < 64; i += 1) cloud.push([-3 + (i % 8) * 0.25, 1.6 + Math.floor(i / 8) * 0.08, -1 + Math.floor(i / 8) * 0.25]);
      return scene()
        .camera(camera.perspective({ position: [0, 6, 6], target: [0, 0.5, 0], fov: 45 }))
        .add(lights.ambient({ intensity: 0.2 }))
        .add(sun([1, 10, 2]))
        .add(floor())
        .add(points({ name: "cloud", positions: cloud, size: 0.12, sizeAttenuation: true, castShadow: true }))
        .add(lines.fat({ name: "cable", points: [[-0.5, 1.2, -1.5], [2.5, 1.2, 1.5]], width: 0.12, worldUnits: true }))
        .add(lines.fat({ name: "dashed", points: [[-2.5, 1, 1.8], [2.5, 1, 1.8]], width: 0.1, worldUnits: true, dashed: true, dashSize: 0.3, gapSize: 0.3 }))
        .add(sprites.sprite({ name: "leaf-sprite", map: leafTexture() as never, alphaTest: 0.5, castShadow: true, position: [2.6, 1.6, -1], scale: 1.2 }))
        .add(shadows.rayTraced({ sunAngularRadius: 0 }));
    },
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "The 8 x 8 point cloud casts 64 separate small square dots on the floor (about the points' on-screen size), in an 8 x 8 grid.",
      "The cable casts one continuous diagonal strip about as wide as the cable looks on screen.",
      "The dashed line casts a dashed strip whose dashes and gaps line up with the drawn dashes (about 8 dashes).",
      "The sprite casts a leaf-shaped shadow with four round lit holes (not a square).",
      "__AURA3D_VERIFY__.probe.excluded is 0 and probe.alphaInstances >= 2 (dashed line and sprite); no console line contains RAY_TRACED_SHADOWS_PARTIAL."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-vertex-alpha-fade",
    title: "Ray-traced shadow of an alpha-tested panel cut by its vertex-colour alpha",
    build: () => scene()
      .camera(camera.perspective({ position: [0, 5, 4.5], target: [0, 0.5, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.25 }))
      .add(sun([0.5, 10, 0.5]))
      .add(floor())
      // A horizontal 3 x 2 panel; vertex alpha 0 on its left edge (x = -1.5), 1 on its right edge (x = 1.5).
      .add(geometry.custom(geometry.define({
        positions: [[-1.5, 0, -1], [1.5, 0, -1], [1.5, 0, 1], [-1.5, 0, 1]],
        normals: [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]],
        colors: new Float32Array([1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]),
        indices: [0, 2, 1, 0, 3, 2]
      }), {
        name: "fade-panel", position: [0, 1.4, 0], castShadow: true,
        material: material.pbr({ color: "#8fb0ff", alphaMode: "mask", alphaCutoff: 0.5, vertexColors: "on", side: "double" })
      }))
      .add(shadows.rayTraced({ sunAngularRadius: 0 })),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "The panel renders only its right half (x >= 0, where the interpolated vertex alpha is >= 0.5); the left half is cut away along the panel's middle.",
      "The floor shadow is exactly that remaining half: a rectangle half the panel's width, with a straight edge at the cut, not the full panel.",
      "WebGL2 and WebGPU match; __AURA3D_VERIFY__.probe.alphaInstances is 1 and probe.excluded is 0."
    ],
    probe: rayTracedDiagnostics
  }
];
