// Leftovers items 7 and 8 (labels): the synchronous `screenshot({ includeLabels: true })` works right after
// `app.ready()` because the burn-in module preloads with a labelled scene, and `getFrameCapture(frame,
// { includeLabels: true, tonemapped: true })` returns the presented frame with the labels composited.
import { camera, labelBurnInInstructions, labels, lights, material, primitives, scene, type AuraApp } from "@aura3d/engine";
import type { LeftoverCaseTable } from "./types";

type Box = { x0: number; y0: number; x1: number; y1: number };

async function decode(dataUrl: string): Promise<ImageData> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const c = document.createElement("canvas");
  c.width = image.naturalWidth;
  c.height = image.naturalHeight;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Fraction of pixels differing by more than `tol`/255 in any channel, inside the union of `boxes` and outside it. */
function compare(a: { data: ArrayLike<number>; width: number; height: number }, b: { data: ArrayLike<number> }, boxes: readonly Box[], tol = 8) {
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0, maxOutsideDiff = 0;
  for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
    const i = (y * a.width + x) * 4;
    const d = Math.max(Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!));
    const inBox = boxes.some((box) => x >= box.x0 - 2 && x < box.x1 + 2 && y >= box.y0 - 2 && y < box.y1 + 2);
    if (inBox) { inTotal += 1; if (d > tol) inChanged += 1; }
    else { outTotal += 1; if (d > tol) outChanged += 1; maxOutsideDiff = Math.max(maxOutsideDiff, d); }
  }
  return { insideChanged: inTotal ? inChanged / inTotal : 0, outsideChanged: outTotal ? outChanged / outTotal : 0, maxOutsideDiff, insidePixels: inTotal };
}

function instructionBoxes(app: AuraApp): Box[] {
  const canvas = app.canvas!;
  const css = canvas.getBoundingClientRect();
  return labelBurnInInstructions(app.diagnostics().labels ?? [], { scaleX: canvas.width / css.width, scaleY: canvas.height / css.height }).map((i) => i.box);
}

function labelledScene() {
  const box = (name: string, x: number, color: string) =>
    primitives.box({ name, size: [1, 1, 1], position: [x, 0.5, 0], material: material.pbr({ color, roughness: 0.6 }) }).runtime({ id: name });
  return scene().background("#0b1220")
    .add(lights.ambient({ intensity: 0.4 }))
    .add(lights.directional({ position: [4, 10, 3], intensity: 2.5 }))
    .add(box("left", -2, "#ef4444"))
    .add(box("right", 2, "#3b82f6"))
    .add(labels.callout("Left crate", "left", { name: "c-left", position: [-2.6, 1.9, 0], anchorWorldPosition: [-2, 1, 0], color: "#fde68a", size: 0.4, occlusionAware: false }))
    .add(labels.billboard("Right crate", { name: "b-right", position: [2, 1.6, 0], size: 0.4, occlusionAware: false }))
    .add(labels.hud("Score 1200", { name: "hud", screenAnchor: "top-right", size: 0.4 }))
    .camera(camera.perspective({ position: [0, 3, 7], target: [0, 0.7, 0], fov: 45 }));
}

/** Frame-capture scene: only runtime-identified boxes (dark ambient suppresses the studio floor), labels over them. */
function captureScene() {
  const glow = (id: string, x: number, emissive: string) => primitives.box({ name: id, size: [1, 1, 1],
    material: material.pbr({ color: "#000000", roughness: 1, metallic: 0, emissive, emissiveIntensity: 3 }) }).position(x, 0, 0).runtime({ id });
  return scene().background("#000000")
    .add(lights.ambient({ intensity: 0 }))
    .add(glow("left", -1.6, "#ff0000"))
    .add(glow("right", 1.6, "#0000ff"))
    .add(labels.callout("Red", "left", { name: "fc-left", position: [-2.2, 1.4, 0], anchorWorldPosition: [-1.6, 0.5, 0], size: 0.4, occlusionAware: false }))
    .add(labels.hud("Frame capture", { name: "fc-hud", screenAnchor: "top-left", size: 0.4 }))
    .camera(camera.perspective({ position: [0, 0.6, 6], target: [0, 0.3, 0], fov: 45, near: 0.1, far: 20 }));
}

export const LABEL_CASES: LeftoverCaseTable = {
  // Item 7: the FIRST capture call after `await app.ready()` is the synchronous one (no screenshotAsync before it).
  "labels-sync-screenshot": () => ({
    scene: labelledScene(),
    appOptions: { pixelRatio: 1 } as never,
    afterReady: async (app) => {
      let sync: ReturnType<AuraApp["screenshot"]> | undefined;
      let syncError: string | undefined;
      try { sync = app.screenshot({ includeLabels: true }); } catch (error) { syncError = String((error as Error)?.message ?? error); }
      const plain = app.screenshot();
      const boxes = instructionBoxes(app);
      const stats = sync ? compare(await decode(plain.dataUrl), await decode(sync.dataUrl), boxes) : undefined;
      return { ok: Boolean(sync) && !syncError, syncError, size: sync ? [sync.width, sync.height] : null,
        identicalToPlain: sync ? sync.dataUrl === plain.dataUrl : null, labelBoxes: boxes.length, ...stats, syncDataUrl: sync?.dataUrl };
    }
  }),
  // Item 8: display-referred frame capture with labels composited, compared against the presented screenshot.
  "frame-capture-tonemapped": () => ({
    scene: captureScene(),
    appOptions: { pixelRatio: 1, autoStart: false, renderer: { qualityProfile: "production", output: { toneMapping: "aces", exposure: 0.5, dither: false } } } as never,
    afterReady: async (app) => {
      await app.stepAsync(1 / 60);
      const frame = Object.freeze({ index: 0 });
      app.requestFrameCapture!(frame, new Map([["left", 1], ["right", 2], ["$background", 7]]));
      await app.stepAsync(1 / 60);
      const withLabels = app.getFrameCapture!(frame, { includeLabels: true, tonemapped: true });
      const noLabels = app.getFrameCapture!(frame, { tonemapped: true });
      const display = withLabels.display!;
      const boxes = withLabels.labels!.instructions.map((i) => i.box);
      // Same state, re-rendered by screenshot(): the presented, tone-mapped frame with labels burned in.
      const shot = await decode((await app.screenshotAsync!({ includeLabels: true })).dataUrl);
      const shotPlain = await decode((await app.screenshotAsync!()).dataUrl);
      const plainDisplay = { data: noLabels.display!.pixels, width: display.width, height: display.height };
      // Show the composited capture on top so a page screenshot shows it.
      const view = document.createElement("canvas");
      view.width = display.width; view.height = display.height;
      view.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(display.pixels), display.width, display.height), 0, 0);
      view.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:10";
      document.body.append(view);
      for (const el of document.querySelectorAll<HTMLElement>("[data-aura-world-labels]")) el.style.visibility = "hidden";
      const sample = (p: { data: ArrayLike<number>; width: number }, x: number, y: number) => {
        const i = (Math.round(y) * p.width + Math.round(x)) * 4; return [p.data[i], p.data[i + 1], p.data[i + 2]];
      };
      return {
        ok: true,
        size: [display.width, display.height], captureSize: [app.canvas!.width, app.canvas!.height],
        labelsComposited: display.labelsComposited, labelBoxes: boxes.length,
        vsScreenshotWithLabels: compare({ data: display.pixels, width: display.width, height: display.height }, shot, [], 6),
        vsScreenshotPlain: compare(plainDisplay, shotPlain, [], 6),
        labelsVsNoLabels: compare(plainDisplay, { data: display.pixels }, boxes),
        // Red box centre (left third, vertical middle) in display space; linear radiance would be ~[3,0,0] unclamped.
        redCentre: sample({ data: display.pixels, width: display.width }, display.width * 0.25, display.height * 0.5)
      };
    }
  })
};
