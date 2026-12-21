/**
 * Lane shadows-2 (item 4) — alpha cut-out shadows for the casters that used to cast opaque (DEPTH_ALPHA_MASK_DEGRADED):
 * points, billboard sprites, screen-space lines, UV-transformed and environment-mapped base maps, mirrored instances
 * with per-instance alpha. Each case puts a light floor under the caster; the shadow must show the caster's holes,
 * never a solid silhouette, on both backends.
 */
import { camera, instances, lights, lines, material, points, primitives, scene, sprites, texture } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

/** A white disc on a transparent square (alpha 0 outside radius 0.45). */
function discTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const dx = (x + 0.5) / size - 0.5, dy = (y + 0.5) / size - 0.5;
    data.set([255, 236, 200, Math.hypot(dx, dy) < 0.45 ? 255 : 0], (y * size + x) * 4);
  }
  return texture.data({ width: size, height: size, data, colorSpace: "srgb" });
}

/** Vertical slats with see-through gaps (alpha 0), nearest sampling. */
function slatTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) data.set([180, 150, 110, x % 16 < 7 ? 255 : 0], (y * size + x) * 4);
  const handle = texture.data({ width: size, height: size, data, colorSpace: "srgb" });
  handle.magFilter = "nearest";
  return handle;
}

/** An equirectangular stripe map: alternating opaque / transparent bands of longitude. */
function stripeEnvironment() {
  const width = 128, height = 64;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([200, 210, 230, Math.floor(x / 8) % 2 ? 255 : 0], (y * width + x) * 4);
  return texture.data({ width, height, data, colorSpace: "srgb" });
}

function stage(cameraPosition: readonly [number, number, number] = [5, 5.5, 7]) {
  return scene()
    .camera(camera.perspective({ position: [...cameraPosition], target: [0, 0.6, 0], fov: 45 }))
    .add(lights.ambient({ intensity: 0.25 }))
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#e8e4dc", roughness: 0.9 }), receiveShadow: true }));
}

const sun = () => lights.directional({ name: "sun", position: [2, 8, 3], target: [0, 0, 0], intensity: 3, shadow: true });
const noDegrade = (name: string) => `No console line DEPTH_ALPHA_MASK_DEGRADED, DEPTH_ALPHA_RASTER_CAMERA_REQUIRED or WEBGPU_POINT_DEPTH_SKIPPED for "${name}".`;

export const ALPHA_2_CASES: readonly VerifyCase[] = [
  {
    id: "alpha2-points-discs",
    title: "alpha-tested point cloud with a disc map casts disc-shaped shadows",
    build: () => stage()
      .add(sun())
      .add(points({
        name: "disc-points", castShadow: true, size: 0.5, sizeAttenuation: true, alphaTest: 0.5, map: discTexture() as never,
        positions: Array.from({ length: 15 }, (_, i) => [((i % 5) - 2) * 1.1, 1.6, (Math.floor(i / 5) - 1) * 1.1] as const)
      })),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "15 round, cream-coloured dots float above the floor in a 5 x 3 grid.",
      "The floor shows 15 separate shadow spots in the same grid, each round (no square corners: the shadow pixels at a spot's bounding-box corners are within 5% of the unshadowed floor luminance).",
      "Shadow spots are roughly the dots' size (diameter 0.3 to 0.7 m on the floor), not one-pixel specks.",
      noDegrade("disc-points")
    ]
  },
  {
    id: "alpha2-sprite-discs",
    title: "alpha-tested sprites cast the shape of their map",
    build: () => stage()
      .add(sun())
      .addMany([-1.6, 0, 1.6].map((x, i) => sprites.sprite({
        name: `disc-sprite-${i}`, castShadow: true, alphaTest: 0.5, map: discTexture() as never, scale: 1.2, position: [x, 1.8, 0]
      }))),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "Three round camera-facing discs float above the floor.",
      "Each casts a round (elliptical under the slanted sun) shadow, not a square one: the corners of each shadow's bounding box are lit.",
      noDegrade("disc-sprite-0")
    ]
  },
  {
    id: "alpha2-dashed-line",
    title: "a blended dashed fat line with castShadow casts a dashed, stippled shadow",
    build: () => stage()
      .add(sun())
      .add(lines.fat({
        name: "dash-line", castShadow: true, width: 14, dashed: true, dashSize: 0.4, gapSize: 0.3,
        positions: [[-3, 1.4, 0], [3, 1.4, 0]], material: material.pbr({ color: "#3b82f6", opacity: 0.6, transparent: true }) as never
      } as never)),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "A dashed blue stroke spans the view at 1.4 m.",
      "Its floor shadow is dashed with the same rhythm (at least 6 lit gaps along the shadow), not a continuous band.",
      "Each dash's shadow is a stipple/half tone (mean darkening 35%-75% of a solid shadow), because the stroke is 60% opaque.",
      noDegrade("dash-line")
    ]
  },
  {
    id: "alpha2-uv-transform",
    title: "a slat texture under a rotated UV matrix casts rotated slats",
    build: () => {
      const slats = slatTexture();
      slats.wrapS = "repeat"; slats.wrapT = "repeat"; // the rotation leaves the unit square
      const c = Math.cos(Math.PI / 4), s = Math.sin(Math.PI / 4);
      slats.matrix = [c, s, 0, -s, c, 0, 0, 0, 1];
      return stage()
        .add(sun())
        .add(primitives.plane({
          name: "rotated-fence", size: [3, 1, 3], position: [0, 1.6, 0], castShadow: true,
          material: material.pbr({ color: "#ffffff", texture: slats as never, alphaMode: "mask", alphaCutoff: 0.5, side: "double" })
        }));
    },
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "The horizontal plate shows slats running diagonally (45 degrees) across it.",
      "Its shadow on the floor shows diagonal slats at the same 45 degree angle (at least 4 lit diagonal gaps), not vertical slats and not a solid square.",
      noDegrade("rotated-fence")
    ]
  },
  {
    id: "alpha2-env-mapped",
    title: "a reflection-mapped alpha base map casts a banded shadow",
    build: () => {
      const stripes = stripeEnvironment();
      stripes.mapping = { mode: "reflection", projection: "equirectangular" };
      return stage()
        .add(sun())
        .add(primitives.sphere({
          name: "mapped-ball", size: 2, position: [0, 1.6, 0], castShadow: true,
          material: material.pbr({ color: "#ffffff", texture: stripes as never, alphaMode: "mask", alphaCutoff: 0.5, side: "double" })
        }));
    },
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "The sphere shows reflection-mapped bands with see-through gaps.",
      "Its floor shadow is banded: at least 4 lit stripes cross the round shadow (the bands follow the sun ray's reflection, so they need not line up with the bands the camera sees).",
      noDegrade("mapped-ball")
    ]
  },
  {
    id: "alpha2-mirrored-instances",
    title: "mirrored instanced cards keep per-instance alpha in their shadows",
    build: () => stage([0, 6, 8])
      .add(sun())
      .add(instances.box({
        name: "mirrored-cards", size: [0.9, 1.4, 0.05], castShadow: true,
        transforms: [-3, -1.5, 0, 1.5, 3].map((x, i) => ({ position: [x, 1.2, 0] as const, scale: [i % 2 ? -1 : 1, 1, 1] as const })),
        colors: ["#ff000000", "#ff000040", "#ff000080", "#ff0000c0", "#ff0000ff"],
        material: material.pbr({ color: "#ffffff", transparent: true, roughness: 0.6 })
      } as never)),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "Five cards (alternate ones mirrored in x) from alpha 0 (invisible) to alpha 1 (opaque red).",
      "Shadows darken monotonically left to right; the alpha-0 card casts nothing (its shadow region within 5% of unshadowed floor), the opaque one a solid shadow.",
      noDegrade("mirrored-cards")
    ]
  }
];
