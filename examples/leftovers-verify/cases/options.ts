// Leftovers options cases: legacy-chain colour grade (item 3), analytic fog noise (item 4), first-frame legacy SMAA
// (item 6). Every case runs on webgl2 and webgpu from the same scene code.
import { camera, effects, lights, material, primitives, scene } from "@aura3d/engine";
import type { LeftoverCase, LeftoverCaseTable } from "./types";

/** A 4-step grey ramp plus saturated swatches under a flat key, so grade fields read as clear colour shifts. */
function gradeStage(grade: Parameters<typeof effects.colorGrade>[0] | null): ReturnType<typeof scene> {
  let world = scene().background("#202020")
    .camera(camera.perspective({ position: [0, 1.4, 7], target: [0, 1, 0], fov: 45 }))
    .add(lights.directional({ position: [3, 10, 5], target: [0, 0, 0], intensity: 2.2 }))
    .add(lights.ambient({ intensity: 0.5 }))
    .add(primitives.plane({ name: "floor", size: [20, 20], material: material.pbr({ color: "#505050", roughness: 0.9 }) }));
  const greys = ["#141414", "#404040", "#909090", "#e8e8e8"];
  greys.forEach((color, i) => { world = world.add(primitives.box({ name: `grey ${i}`, position: [-2.25 + i * 1.5, 0.5, 0], size: [1, 1, 1], material: material.pbr({ color, roughness: 1 }) })); });
  ["#d02020", "#20b040", "#2040d0"].forEach((color, i) => { world = world.add(primitives.sphere({ name: `swatch ${i}`, position: [-1.5 + i * 1.5, 1.9, 0], size: [0.9, 0.9, 0.9], material: material.pbr({ color, roughness: 0.6 }) })); });
  return grade ? world.add(effects.colorGrade(grade)) : world;
}

/** Inverting 2³ LUT served inline (a data URL is a served .cube URL for the bridge). */
const INVERT_CUBE_URL = `data:text/plain,${encodeURIComponent(["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${1 - r} ${1 - g} ${1 - b}`)))].join("\n"))}`;

const FULL_GRADE = { temperature: 0.6, tint: -0.3, lift: 0.04, gamma: 1.2, gain: 1.1, shadows: 0.5, midtones: 1.2, highlights: 1.4, vibrance: 0.6, exposure: 1.3 };

function legacyGrade(chain: "compat" | "flag-off", grade: Parameters<typeof effects.colorGrade>[0] | null): LeftoverCase {
  const appOptions = chain === "compat" ? { compat: { post: "3.0" } } : { qualityRebuild: { flags: { A3D_QR_POST: false } } };
  return {
    scene: gradeStage(grade),
    appOptions: appOptions as never,
    afterReady: (app) => {
      const d = app.diagnostics() as unknown as { renderer?: { warnings?: readonly string[]; runtime?: { postChain?: string } }; warnings?: readonly string[] };
      const warnings = [...(d.warnings ?? []), ...(d.renderer?.warnings ?? [])];
      return { postChain: d.renderer?.runtime?.postChain, gradeWarnings: warnings.filter((w) => /COLOR_GRADE_LEGACY_CHAIN|not read by the/.test(w)) };
    }
  };
}

/** Dense height fog over a long floor with a row of pillars; the noise breaks it into patches. */
function fogCase(quality: "low" | "medium" | "high", noise: boolean): LeftoverCase {
  let world = scene().background("#0a0c10")
    .camera(camera.perspective({ position: [0, 2, 14], target: [0, 1.5, 0], fov: 55, near: 0.1, far: 80 }))
    .add(lights.directional({ name: "key", position: [4, 10, 6], target: [0, 0, 0], intensity: 2.5, color: "#fff2dc" }))
    .add(primitives.plane({ name: "floor", size: [60, 60], material: material.pbr({ color: "#30343a" }) }));
  for (let i = 0; i < 5; i += 1) world = world.add(primitives.box({ name: `pillar ${i}`, size: [0.8, 6, 0.8], position: [-8 + i * 4, 3, -8] }));
  world = world.add(effects.fog({ mode: "height", density: 0.05, heightDensity: 0.12, heightFalloff: 0.25, color: "#9fb0c8",
    ...(noise ? { noise: { scale: 0.35, strength: 0.95, speed: 0 } } : {}) }));
  return {
    scene: world,
    appOptions: { renderer: { quality } } as never,
    afterReady: (app) => {
      const d = app.diagnostics() as unknown as { atmosphere?: { volumetric?: { mode?: string; notes?: readonly string[] } } };
      return { volumetric: d.atmosphere?.volumetric ?? null };
    }
  };
}

/** Thin dark bars on white, rotated so every edge is a staircase; SMAA on the legacy chain from the first frame. */
function smaaFirstFrame(mode: "smaa" | "off"): LeftoverCase {
  let world = scene().background("#ffffff")
    .camera(camera.orthographic({ position: [0, 0, 10], target: [0, 0, 0], orthographicSize: 3 }))
    .add(lights.ambient({ intensity: 1 }));
  for (let i = 0; i < 6; i += 1) {
    world = world.add(primitives.box({ name: `bar ${i}`, position: [-2.5 + i, 0, 0], size: [0.08, 5, 0.1], rotation: [0, 0, 0.35],
      material: material.pbr({ color: "#000000", unlit: true }) } as never));
  }
  world = world.add(effects.antiAlias({ mode }));
  return {
    scene: world,
    appOptions: { compat: { post: "3.0" } } as never,
    afterReady: (app) => {
      // The first presented frame's diagnostics: SMAA must have run (no pending skip).
      const post = (app.diagnostics() as unknown as { post?: { skipped?: readonly string[]; stages?: readonly string[] } }).post;
      return { skipped: post?.skipped ?? [], smaaPending: (post?.skipped ?? []).some((s) => s.startsWith("SMAA_PENDING")) };
    }
  };
}

export const OPTIONS_CASES: LeftoverCaseTable = {
  "grade-legacy-compat": () => legacyGrade("compat", FULL_GRADE),
  "grade-legacy-compat-lut": () => legacyGrade("compat", { ...FULL_GRADE, lut: INVERT_CUBE_URL, lutIntensity: 1 }),
  "grade-legacy-flagoff": () => legacyGrade("flag-off", FULL_GRADE),
  "grade-legacy-none": () => legacyGrade("compat", null),
  "grade-v2": () => ({ scene: gradeStage(FULL_GRADE) }),
  "fog-noise-low": () => fogCase("low", true),
  "fog-noise-medium": () => fogCase("medium", true),
  "fog-noise-low-off": () => fogCase("low", false),
  "smaa-first-frame": () => smaaFirstFrame("smaa"),
  "smaa-first-frame-off": () => smaaFirstFrame("off")
};
