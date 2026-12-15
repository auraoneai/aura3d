import { strict as assert } from "node:assert";
import { test } from "node:test";
import sharp from "sharp";
import { carMasks, slots, loadCar } from "../B01/fixture.mjs";
import { sampleFrame } from "./fixture.mjs";
import { captureMobileOverlays } from "./screenshots.mjs";
import { composeMobileFrame } from "./composite.mjs";

test("B10 floor and trim identify surfaces only in paired visual passes", () => {
  for (const index of [0,143,144,200,239]) {
    const frame = sampleFrame(index);
    assert.ok(carMasks(frame).unsupportedMasks.includes("contact"));
    for (const pass of ["lit", "unshadowed"]) {
      const masks = carMasks(frame, false, pass);
      assert.deepEqual(masks.unsupportedMasks, []);
      assert.equal(masks.objectIds.get("floor"), 3);
      assert.equal(masks.objectIds.get("coupe#material:" + slots[2]), 4);
    }
  }
});

function pair(frame = 143) {
  const width = 96, height = 120, n = width * height;
  const mobileControl = {
    frame, text: frame >= 144 ? "Gold trim" : "Graphite trim", dpr: 2,
    rect: { top: 38, bottom: 50, left: 12, right: 38 },
    label: { top: 40, bottom: 48, left: 16, right: 34 },
    safe: { top: 1, bottom: 59, left: 1, right: 47 }
  };
  mobileControl.insets = { ...mobileControl.safe };
  const lit = {
    frame, mobilePass: "lit", timeUs: Math.round(frame * 1e6 / 60), mobileControl,
    camera: sampleFrame(frame).camera, ids: new Uint32Array(n), radiance: new Float32Array(3*n).fill(1)
  };
  lit.ids.fill(3, width*60);
  lit.ids[width*50+40] = 4;
  const off = { ...structuredClone(lit), mobilePass: "unshadowed" };
  lit.radiance[3*(width*65+40)] = 0.5;
  const visible = Buffer.alloc(4*n,255), textHidden = Buffer.from(visible), safeEdge = Buffer.from(visible);
  const glyph = 84*width+40;
  visible[glyph*4] = safeEdge[glyph*4] = 0;
  for (let y=2; y<height-2; ++y) for (let x=2; x<width-2; ++x) {
    if (Math.min(x,y,width-x-1,height-y-1) < 10) safeEdge[4*(y*width+x)+1] = 0;
  }
  return [lit, off, { width, height, visible, textHidden, safeEdge, visiblePng: Buffer.of(1) }];
}

test("B10 classifies only differential receiver, glyph and safe-edge pixels", () => {
  for (const index of [143,144]) {
    const [lit, off, overlays] = pair(index);
    const { width, visiblePng } = overlays;
    const result = composeMobileFrame(lit, off, overlays);
    assert.equal(result.display, visiblePng);
    assert.equal(result.ids[84*width+40], 2);
    assert.equal(result.ids[84*width+41], 0);
    assert.equal(result.ids[65*width+40], 3);
    assert.equal(result.ids[65*width+41], 0);
    assert.equal(lit.ids[65*width+41], 3);
    assert.equal(result.ids[50*width+40], 4);
    assert.equal(result.ids[2*width+50], 1);
    assert.equal(result.ids[1*width+50], 0);
    assert.equal(result.mobileCoverage.contact, 1);
  }
});

test("B10 rejects stale, clipped, substituted or absent companion data", () => {
  for (const edit of [
    (a,b) => b.frame++, (a,b) => b.mobilePass = "lit", (a,b) => b.camera = {},
    (a,b) => b.ids[0] = 3, (a,b) => b.radiance[0] = 2, a => a.radiance[600] = NaN,
    (a,b) => b.radiance = a.radiance, (a,b,o) => o.safeEdge = o.visible,
    (a,b,o) => o.textHidden = o.visible, (a,b,o) => o.textHidden[0] = 0,
    (a,b,o) => o.safeEdge[4*50*96+60] = 0, (a,b,o) => o.visible[3] = 0,
    (a,b) => a.mobileControl.rect.bottom = b.mobileControl.rect.bottom = 61
  ]) {
    const args = pair();
    edit(...args);
    assert.throws(() => composeMobileFrame(...args), /B10/);
  }
});

test("B10 lossless screenshot helper restores visible state even on a failed read", async () => {
  const [lit, off, overlays] = pair();
  const passes = [];
  const page = {
    evaluate(_, mode) { passes.push(mode); },
    screenshot() {
      const field = { visible: "visible", "text-hidden": "textHidden", "safe-edge": "safeEdge" }[passes.at(-1)];
      const { width, height } = overlays;
      return sharp(overlays[field], { raw: { width, height, channels: 4 } }).png().toBuffer();
    }
  };
  const captured = await captureMobileOverlays(page);
  assert.equal(composeMobileFrame(lit, off, captured).mobileCoverage.labels, 1);
  assert.deepEqual(passes, ["visible","text-hidden","safe-edge","visible"]);
  await assert.rejects(captureMobileOverlays({ ...page, screenshot() { throw new Error("gone"); } }), /gone/);
  assert.equal(passes.at(-1), "visible");
});

test("B10 shadow companion changes only the floor receiver and identifies both capture contexts", async t => {
  t.mock.method(globalThis, "fetch", () => new Response("1".repeat(64)));
  const canvas = {};
  const world = { background() { return this; }, camera() { return this; }, add() {} };
  const materials = { materialNames: () => slots, setMaterialOverrides() {} };
  const app = { canvas, camera: { setPose() {} }, ready() {}, dispose() {}, step() {},
    nodes: { get: () => ({ setRotation() {}, materials }) } };
  let receiver, car, light, projected;
  const node = { runtime() { return this; } };
  const aura = {
    createAuraApp: () => app, scene: () => world, camera: { perspective() {} },
    model(_, props) { car = props; return node; },
    defineModelAssets: refs => ({ refs }), defineAuraAssets: x => x,
    environments: { hdri() {} }, lights: { ambient() {}, directional(props) { light = props; } },
    primitives: { plane(props) { receiver = props; return node; } }, material: { pbr() {} }
  };
  for (const mobilePass of ["lit","unshadowed"]) {
    const handle = await loadCar({ aura, canvas, mobilePass, captureMasks: true,
      requestTargets(_, frame, ids) { projected = ids; }, captureAttachments: c => c
    }, sampleFrame, "aura");
    try {
      assert.equal(receiver.receiveShadow, mobilePass === "lit");
      assert.ok(car.castShadow && car.receiveShadow);
      assert.equal(light.shadow.mapSize, 1024);
      assert.equal(handle.context().mobilePass, mobilePass);
      for (const index of [0,144]) {
        handle.frame(index);
        assert.equal(handle.capture().mobilePass, mobilePass);
        assert.equal(projected.get("floor"), 3);
        assert.equal(projected.get("coupe#material:" + slots[2]), 4);
      }
    } finally { handle.dispose(); }
  }
});
