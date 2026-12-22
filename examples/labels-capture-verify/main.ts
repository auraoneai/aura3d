/**
 * Real-GPU verification route for capture label burn-in (`screenshot({ includeLabels: true })`,
 * `screenshotAsync({ includeLabels: true })`, `getFrameCapture(frame, { includeLabels: true })`).
 *
 *   ?case=a    callouts with leaders, billboards and a HUD label over lit boxes
 *   ?case=b    occlusion and clamping: one callout whose subject is behind a wall (dimmed), one anchored off screen (clamped)
 *   ?case=dpr  case a at pixelRatio 2: labels must scale with the backing store
 *   ?case=none no labels: with and without the option must be byte-identical
 *   ?case=fc   native frame capture with `includeLabels` (emissive boxes, no studio floor): overlay alpha inside every label box, none elsewhere
 *   &backend=webgl2|webgpu (default webgl2; no fallback)
 *
 * After the first presented frame following `app.ready()` the route captures with and without labels,
 * compares them, and sets `data-aura3d-ready="true"` on <body>. `window.__result` holds the comparison,
 * `window.__shots` the two PNG data URLs (`plain`, `labels`), and the burned image is also shown in
 * `<img id="burned">` on top of the canvas so a page screenshot shows it.
 */
import { camera, createAuraApp, drawLabelBurnIn, labelBurnInInstructions, labels, lights, material, primitives, scene } from "@aura3d/engine";

const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "a";
const backend = (q.get("backend") === "webgpu" ? "webgpu" : "webgl2") as "webgl2" | "webgpu";
const w = window as unknown as Record<string, unknown>;
w.__v = { status: "boot", case: which, backend };
// Keep the pure exports referenced so the route proves they are importable from the root.
w.__pure = { drawLabelBurnIn: typeof drawLabelBurnIn, labelBurnInInstructions: typeof labelBurnInInstructions };

const box = (name: string, x: number, color: string) =>
  primitives.box({ name, size: [1, 1, 1], position: [x, 0.5, 0], material: material.pbr({ color, roughness: 0.6 }) }).runtime({ id: name });

function caseA() {
  return scene().background("#0b1220")
    .add(lights.ambient({ intensity: 0.4 }))
    .add(lights.directional({ position: [4, 10, 3], intensity: 2.5 }))
    .add(primitives.plane({ name: "floor", size: [12, 1, 12], material: material.pbr({ color: "#334155", roughness: 0.9 }) }).runtime({ id: "floor" }))
    .add(box("left", -2, "#ef4444"))
    .add(box("mid", 0, "#22c55e"))
    .add(box("right", 2, "#3b82f6"))
    .add(labels.callout("Left crate", "left", { name: "c-left", position: [-2.6, 1.9, 0], anchorWorldPosition: [-2, 1, 0], color: "#fde68a", size: 0.4 }))
    .add(labels.callout("Right crate", "right", { name: "c-right", position: [2.6, 1.9, 0], anchorWorldPosition: [2, 1, 0], color: "#a7f3d0", background: "#1e1b4b", size: 0.4 }))
    .add(labels.billboard("Middle", { name: "b-mid", position: [0, 1.4, 0], size: 0.34 }))
    .add(labels.hud("Score 1200", { name: "hud", screenAnchor: "top-right", size: 0.4 }))
    .camera(camera.perspective({ position: [0, 3, 7], target: [0, 0.7, 0], fov: 45 }));
}

function caseB() {
  return scene().background("#0b1220")
    .add(lights.ambient({ intensity: 0.4 }))
    .add(lights.directional({ position: [4, 10, 3], intensity: 2.5 }))
    .add(box("hidden", 0, "#f97316"))
    .add(primitives.box({ name: "wall", size: [4, 3, 0.2], position: [0, 1.5, 2], material: material.pbr({ color: "#64748b" }) }).runtime({ id: "wall" }))
    // The subject sits behind the wall: occlusion policy "dim" draws this at 35 % opacity.
    .add(labels.callout("Behind wall", "hidden", { name: "occluded", position: [0, 3.4, 2.2], anchorWorldPosition: [0, 0.5, 0], size: 0.4 }))
    // Anchored far to the right of the frustum: clamped to the viewport edge.
    .add(labels.billboard("Off screen", { name: "clamped", position: [30, 1, 0], offscreenPolicy: "clamp", occlusionAware: false, size: 0.4 }))
    .camera(camera.perspective({ position: [0, 2.2, 8], target: [0, 1, 0], fov: 45 }));
}

function caseNone() {
  return scene().background("#0b1220")
    .add(lights.ambient({ intensity: 0.5 }))
    .add(lights.directional({ position: [4, 10, 3], intensity: 2.5 }))
    .add(box("solo", 0, "#22c55e"))
    .camera(camera.perspective({ position: [0, 2, 5], target: [0, 0.5, 0], fov: 45 }));
}

function caseFc() {
  // Mirrors tests/browser/native-frame-capture-harness.ts: an explicitly dark ambient suppresses the automatic studio
  // floor, so every render item is one of the named, runtime-identified boxes the capture request maps.
  const glow = (id: string, x: number, emissive: string) => primitives.box({ name: id, size: [1, 1, 1],
    material: material.pbr({ color: "#000000", roughness: 1, metallic: 0, emissive, emissiveIntensity: 3 }) }).position(x, 0, 0).runtime({ id });
  return scene().background("#000000")
    .add(lights.ambient({ intensity: 0 }))
    .add(glow("left", -1.6, "#ff0000"))
    .add(glow("right", 1.6, "#0000ff"))
    .add(labels.callout("Red", "left", { name: "fc-left", position: [-2.2, 1.4, 0], anchorWorldPosition: [-1.6, 0.5, 0], size: 0.4, occlusionAware: false }))
    .add(labels.callout("Blue", "right", { name: "fc-right", position: [2.2, 1.4, 0], anchorWorldPosition: [1.6, 0.5, 0], size: 0.4, occlusionAware: false }))
    .add(labels.hud("Frame capture", { name: "fc-hud", screenAnchor: "top-left", size: 0.4 }))
    .camera(camera.perspective({ position: [0, 0.6, 6], target: [0, 0.3, 0], fov: 45, near: 0.1, far: 20 }));
}

const build = which === "b" ? caseB : which === "none" ? caseNone : which === "fc" ? caseFc : caseA;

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

function distanceToSegment(x: number, y: number, s: { x1: number; y1: number; x2: number; y2: number }): number {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const t = Math.max(0, Math.min(1, ((x - s.x1) * dx + (y - s.y1) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
  return Math.hypot(x - (s.x1 + t * dx), y - (s.y1 + t * dy));
}

type Box = { x0: number; y0: number; x1: number; y1: number };
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;

/** Fraction of pixels that differ by more than 8/255 in any channel, inside the union of `boxes` and outside it. */
function compare(a: ImageData, b: ImageData, boxes: readonly Box[]) {
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0;
  for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
    const i = (y * a.width + x) * 4;
    const diff = Math.max(Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!)) > 8;
    if (boxes.some((box) => inside(box, x, y))) { inTotal += 1; if (diff) inChanged += 1; }
    else { outTotal += 1; if (diff) outChanged += 1; }
  }
  return { insideChanged: inTotal ? inChanged / inTotal : 0, outsideChanged: outTotal ? outChanged / outTotal : 0, insidePixels: inTotal };
}

const t0 = performance.now();
try {
  const app = createAuraApp("#app", {
    scene: build(),
    autoStart: false,
    ...(which === "dpr" ? { pixelRatio: 2 } : { pixelRatio: 1 }),
    renderer: { backend, allowFallback: false, ...(which === "fc" ? { qualityProfile: "production", output: { toneMapping: "aces", exposure: 0.5, dither: false } } : {}),
      // The output dither draws new noise every frame, so byte-identical captures need it off.
      ...(which === "none" ? { output: { dither: false } } : {}) }
  } as never);
  w.__app = app;
  void app.ready().then(async () => {
    try {
      for (let i = 0; i < 3; i += 1) await app.stepAsync(1 / 60);
      const canvas = app.canvas!;
      const css = canvas.getBoundingClientRect();
      const scaleX = canvas.width / css.width;
      const scaleY = canvas.height / css.height;
      const projected = app.diagnostics().labels ?? [];
      const instructions = labelBurnInInstructions(projected, { scaleX, scaleY });
      // DOM parity: each instruction box must match the DOM label element's rect, scaled.
      const parity = instructions.map((item) => {
        const el = document.querySelector<HTMLElement>(`[data-aura-label-id="${CSS.escape(item.id)}"]`);
        const r = el?.getBoundingClientRect();
        if (!r) return { id: item.id, dom: false, maxErrorPx: Infinity };
        const dom = { x0: (r.left - css.left) * scaleX, y0: (r.top - css.top) * scaleY, x1: (r.right - css.left) * scaleX, y1: (r.bottom - css.top) * scaleY };
        return { id: item.id, dom: true, maxErrorPx: Math.max(Math.abs(dom.x0 - item.box.x0), Math.abs(dom.y0 - item.box.y0), Math.abs(dom.x1 - item.box.x1), Math.abs(dom.y1 - item.box.y1)) };
      });
      let result: Record<string, unknown>;
      if (which === "fc") {
        const frame = Object.freeze({ index: 0 });
        app.requestFrameCapture!(frame, new Map([["left", 1], ["right", 2], ["$background", 7]]));
        await app.stepAsync(1 / 60);
        const capture = app.getFrameCapture!(frame, { includeLabels: true });
        const overlay = capture.labels!;
        const alphaInBoxes = overlay.instructions.map((item) => {
          let covered = 0, total = 0;
          for (let y = Math.max(0, Math.floor(item.box.y0)); y < Math.min(overlay.height, Math.ceil(item.box.y1)); y += 1) {
            for (let x = Math.max(0, Math.floor(item.box.x0)); x < Math.min(overlay.width, Math.ceil(item.box.x1)); x += 1) {
              total += 1;
              if (overlay.pixels[(y * overlay.width + x) * 4 + 3]! > 128) covered += 1;
            }
          }
          return { id: item.id, coverage: total ? covered / total : 0 };
        });
        let coveredOutside = 0;
        for (let y = 0; y < overlay.height; y += 1) for (let x = 0; x < overlay.width; x += 1) {
          if (overlay.pixels[(y * overlay.width + x) * 4 + 3]! === 0) continue;
          // Leader lines legitimately leave the boxes; count only pixels far from every box and leader.
          const nearBox = overlay.instructions.some((item) => x >= item.box.x0 - 2 && x <= item.box.x1 + 2 && y >= item.box.y0 - 2 && y <= item.box.y1 + 2);
          const nearLeader = overlay.instructions.some((item) => item.leader && distanceToSegment(x, y, item.leader) < 3);
          if (!nearBox && !nearLeader) coveredOutside += 1;
        }
        result = { kind: "frame-capture", width: canvas.width, height: canvas.height, overlaySize: [overlay.width, overlay.height], instructions: overlay.instructions.length, alphaInBoxes, coveredOutside, parity };
      } else {
        const plain = await app.screenshotAsync!();
        const burned = await app.screenshotAsync!({ includeLabels: true });
        const sync = app.screenshot({ includeLabels: true });
        w.__shots = { plain: plain.dataUrl, labels: burned.dataUrl };
        const [a, b] = await Promise.all([decode(plain.dataUrl), decode(burned.dataUrl)]);
        const img = document.createElement("img");
        img.id = "burned";
        img.src = burned.dataUrl;
        img.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:10";
        document.getElementById("stage")!.append(img);
        // Hide the DOM layer so a page screenshot shows only the burned-in pixels.
        for (const el of document.querySelectorAll<HTMLElement>("[data-aura-world-labels]")) el.style.visibility = "hidden";
        result = {
          kind: "screenshot",
          size: [plain.width, plain.height], cssSize: [css.width, css.height], scale: [scaleX, scaleY],
          identical: plain.dataUrl === burned.dataUrl,
          syncMatchesAsyncSize: sync.width === burned.width && sync.height === burned.height,
          ...compare(a, b, instructions.map((item) => item.box)),
          labels: projected.map((l) => ({ id: l.id, visible: l.visible, occluded: l.occluded, opacity: l.occlusionOpacity, clamped: l.clamped, x: l.x, y: l.y, w: l.width, h: l.height })),
          instructions: instructions.map((i) => ({ id: i.id, box: i.box, fontPx: i.fontPx, opacity: i.opacity, leader: Boolean(i.leader) })),
          parity
        };
      }
      w.__result = result;
      w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
      document.body.setAttribute("data-aura3d-ready", "true");
    } catch (e) {
      w.__v = { status: "capture-error", error: String((e as Error)?.stack ?? e) };
      document.body.setAttribute("data-aura3d-ready", "error");
    }
  }, (e: unknown) => {
    w.__v = { status: "ready-error", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  });
  w.__diag = () => {
    const d = app.diagnostics() as unknown as Record<string, any>;
    return { case: which, backend: d.backend, errors: d.errors, warnings: d.warnings, labels: d.labels };
  };
} catch (e) {
  w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
  document.body.setAttribute("data-aura3d-ready", "error");
}
