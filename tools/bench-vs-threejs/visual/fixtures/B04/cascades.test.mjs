import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, loadAura, measureGates, sampleFrame } from "./fixture.mjs";
import { measureCascades, projectBoundaries, submittedCascades } from "./cascades.mjs";

function snapshot(state) {
  const { width, height, camera: { position: [x], near, far, fov } } = state;
  const length = Math.hypot(0.4,38), c = 38/length, s = 0.4/length;
  const f = 1/Math.tan(Math.PI*fov/360), g = f*height/width;
  const k = (far+near)/(far-near);
  const viewProjectionMatrix = [g,0,0,0, 0,f*c,k*s,s, 0,f*s,-k*c,-c,
    -x*g,-2*c*f,-2*s*k-2*near*far/(far-near),-2*s];
  return {
    submissionFrameId: 27,
    camera: { near, far, viewProjectionMatrix },
    fits: [{ index: 0, splitNear: near, splitFar: 12, blendStart: 10 },
      { index: 1, splitNear: 12, splitFar: 40 }]
  };
}

const state = sampleFrame(0,{ width: 640, height: 360 });
const meta = snapshot(state);
function attachments(frame) {
  const pixels = frame.width*frame.height;
  const planes = [0,1].map(index => ({ index, visibility: new Float32Array(pixels) }));
  const ids = new Uint32Array(pixels).fill(3);
  for (let y=0; y<frame.height; y++) {
    for (const { index, visibility } of planes) {
      visibility.fill(1, y*frame.width+89+2*index,(y+1)*frame.width);
    }
  }
  return { ids, frame, submissionFrameId: 27, origin: "top-left", planes };
}

function appProbe() {
  const observed = { submissionFrameId: meta.submissionFrameId };
  const sun = { light: "sun", sampled: true, resolvedCascadeCount: 2, skippedCascades: [], cascadeFrame: meta };
  const app = { diagnostics: () => ({ renderer: { shadows: { observed } } }),
    lighting: { diagnostics: () => ({ shadows: [sun] }) } };
  return { app, sun, observed };
}

test("B04 only takes cascade fits from sampled, submitted sun maps", () => {
  const { app, sun, observed } = appProbe();
  assert.deepEqual(submittedCascades(app),meta);
  sun.skippedCascades.push(1);
  assert.throws(() => submittedCascades(app), /sampled/);
  sun.skippedCascades.length = 0;
  sun.sampled = false;
  assert.throws(() => submittedCascades(app), /sampled/);
  sun.sampled = true;
  observed.submissionFrameId = undefined;
  assert.throws(() => submittedCascades(app), /submitted/);
});

test("projected hillside split follows camera, cut and rotation", () => {
  for (const i of [0,119,120,179,180,239]) {
    const shot = sampleFrame(i,{ loop: "reset" });
    const [band] = projectBoundaries(shot,snapshot(shot),fixture);
    const pitch = Math.atan2(0.4,38);
    const z = (12+2*Math.sin(pitch))/(Math.cos(pitch)+fixture.slope*Math.sin(pitch));
    const screenAngle = Math.atan2(fixture.slope*z-2,z)-pitch;
    const row = shot.height/2*(1-Math.tan(screenAngle)/Math.tan(55*Math.PI/360));
    assert.ok(Math.abs(row-band.boundary)<1e-6);
    assert.ok(band.row+0.5 >= row && band.row+0.5 < row+1);
  }
  assert.throws(() => projectBoundaries(sampleFrame(8,{ width:640,height:360 }),meta,fixture),/camera/);
  const bad = snapshot(state);
  bad.fits[1].splitNear = 11;
  assert.throws(() => projectBoundaries(state,bad,fixture),/order/);
  bad.fits[1].splitNear = 12;
  delete bad.fits[0].blendStart;
  assert.throws(() => projectBoundaries(state,bad,fixture),/overlapping/);
});

test("only visible hillside pixels at the observed split enter the mask and gate", () => {
  const raw = attachments(state);
  const [{ row }] = projectBoundaries(state,meta,fixture);
  raw.ids[row*state.width+38] = 1;
  const result = measureCascades(state,meta,fixture,raw.ids,raw);
  assert.equal(result.ids.filter(id => id === 3).length,state.width-1);
  assert.equal(result.ids[row*state.width+38],1);
  assert.equal(result.ids[0],0);
  assert.equal(raw.ids[0],3);
  assert.deepEqual(result.cascadeEdges,[{ index:0,row,before:89,after:91 }]);
  const gates = measureGates([{ ...result, roots: [{ rest: [0,0,0], observed:[0,0,0] }],
    fog:[{depth:0,observed:1}], visibleIds:[1],expectedIds:[1] }]);
  assert.equal(gates.shadowDiscontinuityPx,2);
  // A foreground tree between these edges must prevent pairing.
  raw.ids[row*state.width+89] = 4;
  assert.throws(() => measureCascades(state,meta,fixture,raw.ids,raw), /Unmatched/);
});

test("reject stale, nonfinite, aliased and featureless shadow captures", () => {
  const raw = attachments(state);
  const read = o => measureCascades(state,meta,fixture,raw.ids,{ ...raw,...o });
  assert.throws(() => read({ submissionFrameId:26 }), /Invalid/);
  assert.throws(() => read({ frame:{ ...state } }), /Invalid/);
  assert.throws(() => read({ planes:[raw.planes[0],{ ...raw.planes[0],index:1 }] }), /Invalid/);
  raw.planes[0].visibility.fill(NaN);
  assert.throws(() => read({}),/Invalid B04 visibility/);
  for (const plane of raw.planes) plane.visibility.fill(1);
  assert.throws(() => read({}),/Missing/);
});

test("B04 fixture requires a physical visibility reader and refuses repeated submissions", async () => {
  const {app} = appProbe();
  const scene = { background() { return this; }, camera() { return this; }, add() {} };
  const node = () => ({ runtime() { return this; } });
  Object.assign(app,{ step() {}, camera:{setPose() {}}, readyStrict() {}, dispose() {},
    nodes:{require: () => ({ setLight() {} })} });
  const options = { width:640,height:360,canvas:{}, captureMasks:true,
    assetUrl: path => "data:model/gltf-binary;base64,"+readFileSync(new URL("../../../../../"+path,import.meta.url)).toString("base64"),
    aura: { scene: () => scene, camera:{perspective(){}}, lights:{directional:node}, effects:{fog(){}},
      material:{pbr(){}}, primitives:{box:node}, geometry:{define:g=>g}, instances:{custom:node,model:node},
      defineModelAssets: refs => ({refs}), createAuraApp: () => app },
    requestTargets(owner,frame,ids) { assert.equal(ids.get("hillside"),3); },
    captureAttachments({ frame }) { return { ids:attachments(frame).ids }; }
  };
  const plain = await loadAura(options);
  try { assert.deepEqual(plain.context().unsupportedMasks,["cascade-boundaries"]); }
  finally { plain.dispose(); }
  const handle = await loadAura({...options,readCascadeVisibility: ({ frame }) => attachments(frame)});
  try {
    handle.frame(0);
    assert.deepEqual(handle.context().unsupportedMasks,[]);
    const result = await handle.capture();
    assert.equal(result.shadowSubmission,27);
    assert.equal(result.cascadeEdges.length,1);
    await assert.rejects(handle.capture(), /Stale/);
  } finally { handle.dispose(); }
});
