import test from "node:test";
import assert from "node:assert/strict";
import { createControlTargets } from "./control-targets.mjs";

function setup() {
  const targets = [], shaders = [], draws = [], blits = [], clears = [];
  let bound, read;
  const gpu = {
    COLOR_ATTACHMENT0: 1, DRAW_FRAMEBUFFER_BINDING: 2, READ_FRAMEBUFFER_BINDING: 3,
    READ_FRAMEBUFFER: 4, FRAMEBUFFER_COMPLETE: 5, NO_ERROR: 0,
    getExtension: name => name === "EXT_color_buffer_float",
    getContextAttributes: () => ({ antialias: false }),
    isContextLost: () => false, isFramebuffer: Boolean, getError: () => 0,
    getParameter: key => key === 2 ? bound?.framebuffer : read,
    checkFramebufferStatus: () => 5,
    bindFramebuffer(target, buffer) { assert.equal(target, 4); read = buffer; },
    blitFramebuffer(...args) { blits.push([read, bound, ...args]); },
    clearBufferuiv(type, index, data) { clears.push([...data]); }
  };
  const canvas = { width: 8, height: 6, getContext: name => name === "webgl2" && gpu };
  const three = {
    REVISION: "187", FloatType: 1, HalfFloatType: 2, UnsignedIntType: 3,
    RGBAFormat: 4, RedIntegerFormat: 5, LinearSRGBColorSpace: "linear", NoColorSpace: "",
    NoToneMapping: 0, ShaderLib: { depth: { vertexShader: "depth" } },
    WebGLRenderTarget: class {
      constructor(w, h, texture) { this.texture = texture; targets.push(this); this.setSize(w, h); }
      setSize(width, height) {
        if (width !== this.width || height !== this.height) this.framebuffer = {};
        Object.assign(this, { width, height });
      }
      dispose() { this.disposed = (this.disposed ?? 0) + 1; }
    },
    ShaderMaterial: class {
      constructor(options) { Object.assign(this, options); shaders.push(this); }
      dispose() { this.disposed = (this.disposed ?? 0) + 1; }
    }
  };
  const source = { userData: {}, side: 2, visible: true, onBeforeCompile(shader) { shader.vertexShader += "+wind"; } };
  const node = { material: source, isMesh: true, userData: { maskId: 3 } };
  const scene = { background: "studio", traverseVisible(fn) { fn(node); } };
  const camera = {};
  const renderer = {
    domElement: canvas, getContext: () => gpu, shadowMap: { enabled: true }, toneMapping: 7, autoClear: true,
    getScissorTest: () => false, getRenderTarget: () => bound,
    setRenderTarget(buffer) { bound = buffer; read = buffer?.framebuffer; },
    clear(...args) { clears.push(args); },
    render(world, lens) {
      assert.equal(world, scene);
      assert.equal(lens, camera);
      draws.push([bound, node.material, scene.background, renderer.toneMapping, renderer.shadowMap.enabled, renderer.autoClear]);
    }
  };
  const frame = { width: 8, height: 6 };
  const create = options => createControlTargets({ renderer, canvas, three, scene, camera, ...options });
  return { create, node, source, scene, renderer, three, gpu, targets, shaders, draws, blits, clears, canvas, frame };
}

test("linear and projected passes use distinct native attachments and preserve fixture identity", () => {
  const { create, source, node, gpu, targets, shaders, draws, clears, frame, canvas } = setup();
  node.material = [source, { ...source, userData: { maskId: 0 } }];
  const original = node.material;
  const reader = create();
  const result = reader.capture(frame);
  assert.equal(result.frame, frame);
  assert.equal(result.gpu, gpu);
  assert.deepEqual(targets.map(t => [t.texture.internalFormat, t.texture.colorSpace, t.texture.samples]),
    [["RGBA32F", "linear", 0], ["R32UI", "", 0]]);
  assert.equal(result.radiance.framebuffer, targets[0].framebuffer);
  assert.equal(result.ids.framebuffer, targets[1].framebuffer);
  assert.notEqual(result.radiance.framebuffer, result.ids.framebuffer);
  assert.deepEqual(draws, [[targets[0], original, "studio", 0, true, true], [targets[1], shaders, null, 0, false, false]]);
  assert.deepEqual(clears, [[0,0,0,0], [false,true,false]]);
  assert.deepEqual(shaders.map(s => s.uniforms.projectedId.value), [3, 0]);
  assert.match(shaders[0].fragmentShader, /out highp uint maskId/);
  const program = { ...shaders[0] };
  shaders[0].onBeforeCompile(program);
  assert.equal(program.vertexShader, "depth+wind");
  canvas.width = 10;
  const next = reader.capture({ ...frame, width: 10 });
  assert.notEqual(next.ids.framebuffer, result.ids.framebuffer);
  assert.ok(targets.every(t => t.width === 10 && t.height === 6));
  assert.equal(shaders.length, 2);
  reader.dispose();
  reader.dispose();
  assert.ok([...targets, ...shaders].every(t => t.disposed === 1));
  assert.throws(() => reader.capture({ ...frame, width: 10 }), /capture state/);
});

test("failure during mask rendering restores the mounted control", () => {
  const { create, renderer, frame, scene, node, source } = setup();
  renderer.render = () => { if (node.material !== source) throw new Error("draw failed"); };
  const reader = create();
  assert.throws(() => reader.capture(frame), /draw failed/);
  assert.equal(renderer.getRenderTarget(), null);
  assert.equal(renderer.autoClear, true);
  assert.equal(renderer.toneMapping, 7);
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(scene.background, "studio");
  assert.equal(node.material, source);
  reader.dispose();
});

test("postprocessed radiance copies the linear input of the actual screen pass", () => {
  for (const needsSwap of [true, false]) {
    const { create, three, frame, draws, blits, targets } = setup();
    const input = { ...frame, framebuffer: {}, texture: { type: three.HalfFloatType, colorSpace: "" } };
    const output = { needsSwap, enabled: true, renderToScreen: true };
    const composer = { passes: [{}, output], renderToScreen: true, [needsSwap ? "writeBuffer" : "readBuffer"]: input };
    const reader = create({ composer, output });
    reader.capture({ ...frame, dof: {} });
    assert.equal(draws.length, 1);
    assert.equal(blits[0][0], input.framebuffer);
    assert.equal(blits[0][1], targets[0]);
    input.texture.colorSpace = "srgb";
    assert.throws(() => reader.capture(frame), /postprocessing source/);
    reader.dispose();
  }
});

test("refuses missing ownership, masks, coverage, postprocessing and unsupported targets", () => {
  const { create, frame, node, source, gpu, renderer, draws } = setup();
  assert.throws(() => create({ canvas: {} }), /mounted/);
  const reader = create();
  for (const maskId of [undefined, -1, 1.1, 2 ** 32]) {
    node.userData.maskId = maskId;
    assert.throws(() => reader.capture(frame), /maskId/);
  }
  node.userData.maskId = 4;
  source.alphaTest = 0.5;
  assert.throws(() => reader.capture(frame), /mask coverage/);
  source.alphaTest = 0;
  assert.throws(() => reader.capture({ ...frame, dof: {} }), /postprocessing source/);
  assert.throws(() => reader.capture({ ...frame, width: 1 }), /capture state/);
  gpu.checkFramebufferStatus = () => 0;
  assert.throws(() => reader.capture(frame), /incomplete/);
  assert.equal(renderer.getRenderTarget(), null);
  assert.equal(draws.length, 0);
  reader.dispose();
});

test("sky receives its explicit background ID and declared gaps fail before allocation", () => {
  const { create, frame, clears, targets } = setup();
  assert.throws(() => create({ backgroundMaskId: -1 }), /background maskId/);
  assert.throws(() => create({ unsupportedMasks: ["hood-coat"] }), /unsupported control masks: hood-coat/);
  assert.equal(targets.length, 0);
  const reader = create({ backgroundMaskId: 5 });
  reader.capture(frame);
  assert.deepEqual(clears[0], [5, 0, 0, 0]);
  reader.dispose();
});

test("B06 cutouts reuse UV0, texture transforms and live alpha before writing depth and IDs", () => {
  const { create, source, node, frame, shaders, draws } = setup();
  const map = { isTexture: true, channel: 0, matrix: {}, matrixAutoUpdate: true,
    updateMatrix() { this.matrix = { updated: true }; } };
  Object.assign(source, { map, alphaTest: 0.5, opacity: 1 });
  node.geometry = { attributes: { uv: {} } };
  const reader = create();
  reader.capture(frame);
  const mask = shaders[0];
  assert.equal(draws[1][1], mask);
  assert.equal(mask.side, source.side);
  assert.equal(mask.map, map);
  assert.equal(mask.uniforms.map.value, map);
  assert.equal(mask.uniforms.mapTransform.value, map.matrix);
  assert.equal(map.matrix.updated, true);
  assert.equal(mask.alphaTest, 0.5);
  assert.equal(mask.uniforms.alphaTest.value, 0.5);
  assert.match(mask.fragmentShader, /<map_fragment>\s+#include <alphatest_fragment>\s+#endif\s+maskId = projectedId/);
  source.opacity = 0.75;
  source.alphaTest = 0.4;
  source.map = { ...map };
  reader.capture(frame);
  assert.equal(mask.uniforms.map.value, source.map);
  assert.equal(mask.uniforms.mapTransform.value, source.map.matrix);
  assert.equal(mask.uniforms.alphaTest.value, 0.4);
  assert.equal(mask.uniforms.opacity.value, 0.75);
  source.alphaTest = 0;
  reader.capture(frame);
  assert.notEqual(draws.at(-1)[1], mask);
  assert.equal(draws.at(-1)[1].map, undefined);
  reader.dispose();
  assert.ok(shaders.every(shader => shader.disposed === 1));
});

test("rejects incomplete or unsupported cutout coverage before drawing", () => {
  const { create, source, node, frame, draws } = setup();
  const map = { isTexture: true, channel: 0, matrix: {} };
  Object.assign(source, { map, opacity: 1, alphaTest: 0.5 });
  const reader = create();
  assert.throws(() => reader.capture(frame), /mask coverage/);
  node.geometry = { attributes: { uv: {} } };
  for (const patch of [{ map: { ...map, channel: 1 } }, { alphaMap: map }, { alphaHash: true },
    { alphaToCoverage: true }, { vertexColors: true }, { transparent: true }, { alphaTest: NaN }, { opacity: NaN }]) {
    node.material = { ...source, ...patch };
    assert.throws(() => reader.capture(frame), /mask coverage/);
  }
  assert.equal(draws.length, 0);
  reader.dispose();
});
