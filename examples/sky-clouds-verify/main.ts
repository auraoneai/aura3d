/**
 * Real-GPU verification route for the volumetric cloud layer and Hillaire aerial perspective.
 *   ?case=a  sky.hillaire earth noon + cumulus volumetricClouds + ground plane with cloud shadows
 *   ?case=b  golden-hour preset (sun ahead of the camera) + clouds + aerialPerspective on distant terrain and boxes
 *   ?case=c  world.clouds stratus deck (sky.hillaire earth, no coupled deck)
 *   ?case=sky&preset=earth|golden-hour|mars|titan[&elev=deg]  bare sky.hillaire preset (exposure calibration)
 *   &backend=webgl2|webgpu (default webgl2; no fallback); diagnostic toggles &clouds=0, &shadows=0, &ap=0, &effects=0
 * Sets `data-aura3d-ready="true"` on <body> after the first frame that follows `app.ready()`, and exposes
 * `window.__diag()` (backend, atmosphere clouds / aerial-perspective report, errors).
 */
import { camera, createAuraApp, lights, looks, material, primitives, scene, sky, world } from "@aura3d/engine";

const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "a";
const backend = (q.get("backend") === "webgpu" ? "webgpu" : "webgl2") as "webgl2" | "webgpu";
const w = window as unknown as Record<string, unknown>;
// Diagnostic toggles: &clouds=0 drops the deck (perf baseline), &shadows=0 disables ground cloud shadows, &ap=0 (case b) disables aerial perspective.
const noClouds = q.get("clouds") === "0";
const shadows = q.get("shadows") !== "0";
// &shafts=0 (case a) disables light shafts.
w.__v = { status: "boot", case: which, backend };

// &skymodel=gradient replaces the case's sky.hillaire node with the stock sky.gradient (lighting A/B).
const skyNode = (options: Record<string, unknown>) =>
  q.get("skymodel") === "gradient" ? sky.gradient({} as never) : sky.hillaire(options as never);

const ground = (size: number, color = "#6f6a58") =>
  primitives.plane({ name: "ground", size: [size, 1, size], material: material.pbr({ color, roughness: 0.95 }) });

function caseA() {
  // Earth noon (sun 62 deg) with a cumulus deck; cloud shadows dapple a 12 km ground plane seen from 40 m.
  return scene()
    .add(skyNode({ preset: "earth", sunElevationDeg: 62, sunAzimuthDeg: 30, ...(noClouds ? {} : { volumetricClouds: { style: "cumulus", coverage: 0.55, cloudShadows: shadows, lightShafts: q.get("shafts") !== "0" } }) }))
    .add(lights.sun({ elevationDeg: 62, azimuthDeg: 30, intensity: 3 }))
    .add(ground(12000))
    .add(primitives.box({ name: "marker", size: [6, 6, 6], position: [0, 3, -60], material: material.pbr({ color: "#b8b2a4", roughness: 0.8 }) }))
    .camera(camera.perspective({ position: [0, 40, 60], target: [0, 120, -800], fov: 70, far: 30000 } as never));
}

function caseB() {
  // Golden hour; boxes from 150 m to 9 km and a 24 km ground plane: haze must increase with distance.
  let s = scene()
    // The sun is ahead of the camera (it looks down -z): the towers stand against the bright sunward haze.
    .add(skyNode({ preset: "golden-hour", sunAzimuthDeg: 200, aerialPerspective: q.get("ap") !== "0", ...(noClouds ? {} : { volumetricClouds: { style: "cumulus", coverage: 0.45, cloudShadows: shadows } }) }))
    .add(lights.sun({ elevationDeg: Number(q.get("sunel") ?? 7), azimuthDeg: 200, intensity: 2.5, ...(q.get("sunshadow") === "0" ? { shadow: false } : {}) }))
    .add(ground(Number(q.get("gsize") ?? 24000), "#5f6448"));
  const distances = [150, 400, 1000, 2200, 4500, 9000];
  distances.forEach((d, i) => {
    const size = Math.max(12, d * 0.06);
    s = s.add(primitives.box({ name: `tower-${i}`, size: [size, size * 2.5, size], position: [(i - 2.5) * d * 0.18, size * 1.25, -d], material: material.pbr({ color: "#7d7a74", roughness: 0.85 }) }));
  });
  // Pitched up 10.5 deg so the frame shows the sunward sky down to the horizon (lower fifth of the frame is ground).
  return s.camera(camera.perspective({ position: [0, 25, 40], target: [0, 403, -2000], fov: 65, far: 40000 } as never));
}

function caseC() {
  // A world.clouds stratus deck (scene node) under a plain earth sky.
  return scene()
    .add(skyNode({ preset: "earth", sunElevationDeg: 45, sunAzimuthDeg: 60 }))
    .add(world.clouds({ style: "stratus", coverage: 0.7, cloudShadows: true }))
    .add(lights.sun({ elevationDeg: 45, azimuthDeg: 60, intensity: 3 }))
    .add(ground(12000))
    .camera(camera.perspective({ position: [0, 30, 60], target: [0, 200, -800], fov: 70, far: 30000 } as never));
}

function caseSky() {
  const preset = q.get("preset") ?? "earth";
  const elev = q.get("elev");
  const opts: Record<string, unknown> = preset === "earth" || preset === "mars" || preset === "titan" ? { planet: preset, preset } : { preset };
  if (elev !== null) opts.sunElevationDeg = Number(elev);
  return scene()
    .add(skyNode(opts as never))
    .add(lights.sun({ elevationDeg: elev !== null ? Number(elev) : 30, azimuthDeg: 30, intensity: 2 }))
    .add(ground(400, "#6b6456"))
    .camera(camera.perspective({ position: [0, 2, 0], target: [0, 9, -30], fov: 70, far: 5000 } as never));
}

const build = which === "b" ? caseB : which === "c" ? caseC : which === "sky" ? caseSky : caseA;
const t0 = performance.now();
try {
  const app = createAuraApp("#app", {
    scene: build(),
    ...looks.appOptions("outdoor-day"),
    // &effects=0: no post chain (direct/forward-only frame), to verify aerial perspective and cloud shadows there.
    ...(q.get("effects") === "0" ? { effects: false } : {}),
    renderer: { ...(looks.appOptions("outdoor-day").renderer ?? {}), backend, allowFallback: false }
  } as never);
  w.__app = app;
  let frames = 0;
  let ready = false;
  const onFrame = (app as unknown as { onFrame(cb: () => void): void }).onFrame.bind(app);
  onFrame(() => {
    frames++;
    if (frames === 1) (w.__v as Record<string, unknown>).firstFrameMs = Math.round(performance.now() - t0);
    if (ready && document.body.getAttribute("data-aura3d-ready") !== "true") document.body.setAttribute("data-aura3d-ready", "true");
  });
  void (app as unknown as { ready(): Promise<void> }).ready().then(() => {
    ready = true;
    w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
  }, (e: unknown) => {
    w.__v = { status: "ready-error", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  });
  w.__diag = () => {
    const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
    return { case: which, backend: d.backend, atmosphere: d.atmosphere, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls, fps: d.fps, frames,
      renderer: d.renderer ? { backendSelection: d.renderer.backendSelection } : null };
  };
} catch (e) {
  w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
  document.body.setAttribute("data-aura3d-ready", "error");
}
