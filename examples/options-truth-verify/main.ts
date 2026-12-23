/**
 * Options-truth verification route (gap rows 26, 31, 35, plus camera.roll from row 30).
 * Case ids: solar-sun, solar-practical, flipbook-atlas, flipbook-stagger, fog-noise(-off), smaa-compat(-half|-off),
 * camera-roll(-0), wide-gamut (with `&gamut=p3` and `&post=grade,vignette,grain,smaa,fxaa,custom`).
 *
 *   /examples/options-truth-verify/index.html?case=<id>&backend=webgl2|webgpu
 *
 * Each case module returns a scene plus the `createAuraApp` options it needs. The engine sets
 * `data-aura3d-ready="true"` on <body> after the first complete frame (no pending draws), which is the capture cue;
 * a mount failure sets it to "error" and the message is written to `window.__OPTIONS_TRUTH__`.
 */
import { camera, createAuraApp, lights, material, primitives, scene, type AuraCreateAppOptions } from "@aura3d/engine";
import { buildSolarCase } from "./cases/solar";
import { buildFlipbookCase } from "./cases/flipbook";
import { buildFogNoiseCase } from "./cases/fog-noise";
import { buildSmaaCase } from "./cases/smaa";
import { buildWideGamutCase } from "./cases/wide-gamut";

type CaseResult = { readonly scene: ReturnType<typeof scene>; readonly appOptions?: Partial<AuraCreateAppOptions> };

/** camera.roll (row 30): a horizon of boxes; the case rolls the camera 0.35 rad. */
function rollCase(roll: number): CaseResult {
  return {
    scene: scene()
      .background("#0b1020")
      .camera(camera.perspective({ position: [0, 1.5, 7], target: [0, 1, 0], fov: 45, roll }))
      .add(lights.directional({ direction: [-0.4, -1, -0.3], intensity: 2.5 }))
      .add(lights.ambient({ intensity: 0.35 }))
      .add(primitives.plane({ name: "floor", size: [20, 20], material: material.pbr({ color: "#3a4256", roughness: 0.8 }) }))
      .add(primitives.box({ name: "left post", position: [-2.5, 1, 0], size: [0.4, 2, 0.4], material: material.pbr({ color: "#e04848" }) }))
      .add(primitives.box({ name: "right post", position: [2.5, 1, 0], size: [0.4, 2, 0.4], material: material.pbr({ color: "#48a0e0" }) }))
      .add(primitives.box({ name: "beam", position: [0, 2.1, 0], size: [5.4, 0.2, 0.4], material: material.pbr({ color: "#f0d050" }) }))
  };
}

/** Case id → builder (row 26 solar, row 31 flipbook / fog noise, row 35 SMAA, row 30 camera roll). */
const CASES: Record<string, () => CaseResult | Promise<CaseResult>> = {
  "solar-sun": () => {
    const c = buildSolarCase("solar-sun");
    return { scene: c.scene };
  },
  "solar-practical": () => {
    const c = buildSolarCase("solar-practical");
    return { scene: c.scene, appOptions: { qualityRebuild: { flags: Object.fromEntries(c.qualityRebuildFlags.map((flag) => [flag, true])) } } as Partial<AuraCreateAppOptions> };
  },
  "flipbook-atlas": () => ({ scene: buildFlipbookCase("flipbook-atlas") }),
  "flipbook-stagger": () => ({ scene: buildFlipbookCase("flipbook-stagger") }),
  "fog-noise": () => buildFogNoiseCase("fog-noise") as CaseResult,
  "fog-noise-off": () => buildFogNoiseCase("fog-noise-off") as CaseResult,
  "smaa-compat": () => buildSmaaCase("smaa-compat") as CaseResult,
  "smaa-compat-half": () => buildSmaaCase("smaa-compat-half") as CaseResult,
  "smaa-compat-off": () => buildSmaaCase("smaa-compat-off") as CaseResult,
  "camera-roll-0": () => rollCase(0),
  "camera-roll": () => rollCase(0.35),
  "wide-gamut": () => buildWideGamutCase(new URLSearchParams(location.search)) as CaseResult
};

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const caseId = params.get("case") ?? "solar-sun";
  const backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
  const label = document.getElementById("label")!;
  const state: Record<string, unknown> = { caseId, backend, status: "mounting" };
  (window as unknown as { __OPTIONS_TRUTH__: unknown }).__OPTIONS_TRUTH__ = state;
  const build = CASES[caseId];
  if (!build) {
    state.status = "error";
    state.error = `unknown case "${caseId}" (expected one of ${Object.keys(CASES).join(", ")})`;
    document.body.dataset.aura3dReady = "error";
    label.textContent = String(state.error);
    return;
  }
  const result = await build();
  const canvas = document.getElementById("stage") as HTMLCanvasElement;
  const app = createAuraApp(canvas, {
    ...result.appOptions,
    renderer: { ...(result.appOptions?.renderer ?? {}), backend, allowFallback: false },
    scene: result.scene
  } as AuraCreateAppOptions);
  label.textContent = `${caseId} · requested ${backend}`;
  try {
    await app.ready();
    state.status = "ready";
    state.backend = app.backend;
    label.textContent = `${caseId} · ${app.backend}`;
    state.diagnostics = () => app.diagnostics();
  } catch (error) {
    state.status = "error";
    state.error = error instanceof Error ? error.message : String(error);
    document.body.dataset.aura3dReady = "error";
    label.textContent = `${caseId} · ${String(state.error)}`;
  }
}

void main();
