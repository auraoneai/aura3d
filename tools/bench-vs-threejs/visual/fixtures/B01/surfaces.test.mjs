import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as automotive from "./fixture.mjs";
import * as product from "../B02/fixture.mjs";
import * as mobile from "../B10/fixture.mjs";

const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url)));
for (const module of [automotive,product,mobile]) {
  const entry = manifest.scenes.find(s => s.id === module.fixture.id);
  test(entry.id + " deterministic replay, shot reset and reference isolation", async () => {
    assert.deepEqual(module.fixture.masks, entry.masks);
    for (const recipe of manifest.recipes) for (const loop of manifest.loops) {
      const options = { recipe, loop, seed: 1414 };
      const handle = await module.loadReference(options);
      assert.throws(() => handle.capture(), /render before/);
      for (let i=0;i<240;i++) {
        const { controls,...data } = handle.frame(i);
        assert.deepEqual(data,module.sampleFrame(i,options));
        assert.deepEqual(JSON.parse(JSON.stringify(data)),data);
        assert.ok(controls);
        assert.equal(data.time,i/60);
        assert.equal(data.historyReset, i === 0 || loop === "reset" && [120,180].includes(i));
      }
      assert.throws(() => handle.capture(), /offline frame/);
      assert.throws(() => handle.frame(240), /expected a frame/);
      handle.dispose();
      assert.throws(() => handle.frame(0), /disposed/);
    }
  });
}

test("coupe bytes, paint, side lighting and trim isolation", () => {
  const source = readFileSync(new URL("../../../../../" + automotive.coupe.path,import.meta.url));
  assert.equal(createHash("sha256").update(source).digest("hex"),automotive.coupe.sha256);
  const header = JSON.parse(source.subarray(20, 20 + source.readUInt32LE(12)));
  assert.ok(automotive.slots.every(name=>header.materials.some(mat=>mat.name===name)));
  for (const roughness of automotive.fixture.roughness) {
    const shot = i => automotive.sampleFrame(i,{roughness});
    assert.equal(shot(0).roughness,roughness);
    assert.notEqual(shot(59).paint,shot(60).paint);
    assert.notDeepEqual(shot(119).panels,shot(120).panels);
    assert.deepEqual(automotive.carControl(shot(179)).editedSlots,[automotive.slots[0]]);
    assert.deepEqual(automotive.carControl(shot(180)).editedSlots,[automotive.slots[0],automotive.slots[2]]);
    assert.ok(Math.abs(shot(239).yaw - Math.PI*2/3)<1e-10);
  }
  const observations = { highlight:[0,0,2,0],referenceHighlight:[0,1,0,0],beforeIds:[1,2],afterIds:[1,3] };
  assert.deepEqual(automotive.measureGates(observations),{ centroidErrorPx:1,widthErrorPx:0,changedTrimIds:1,coatEnergyError:1 });
  assert.throws(()=>automotive.measureGates({...observations,highlight:[0,0]}), /empty/);
});

test("original sphere probes preserve camera, striped card, physical sizes and optical parameters", () => {
  assert.equal(product.fixture.sphereControls.length,9);
  for (const control of product.fixture.sphereControls) {
    const f=product.sampleFrame(0,control);
    assert.equal(f.camera.fov,38);
    assert.deepEqual(f.camera.position,[0,0,4]);
    const subjects=product.objects(f);
    assert.equal(subjects.length,18);
    assert.deepEqual(subjects[8].position,[0,0,-1.3]);
    assert.equal(subjects.at(-1).size,2);
    assert.equal(subjects.at(-1).props.thickness,1.2);
    assert.equal(subjects.at(-1).props.dispersion,control.dispersion);
  }
});

test("18 optical combinations, closed walls, analytic attenuation and focus changes", () => {
  assert.equal(product.fixture.variations.length,18);
  for (const v of product.fixture.variations) {
    const f=product.sampleFrame(0,v);
    assert.equal(f.ior,v.ior);
    assert.equal(f.thickness,v.thicknessMm/1000);
    assert.equal(f.dispersion>0,v.rays===3);
    const { transmittance,normalReflectance }=product.optics(f);
    if (!v.thicknessMm) assert.deepEqual(transmittance,[1,1,1]);
    else assert.ok(transmittance[0]>transmittance[1] && transmittance[1]>transmittance[2]);
    if (v.ior===1.5) assert.ok(Math.abs(normalReflectance-0.04)<1e-8);
  }
  const pieces=product.objects(product.sampleFrame(0)).slice(-3);
  for (const { geometry:g } of pieces) {
    assert.equal(g.positions.length,g.normals.length);
    assert.ok(g.indices.every(i=>i>=0 && i<g.positions.length/3));
    assert.ok(g.normals.every(Number.isFinite));
  }
  assert.ok(pieces[2].geometry.normals.includes(-1));
  assert.notEqual(product.sampleFrame(120).dof.focusDistance,product.sampleFrame(0).dof.focusDistance);
  const result=product.measureGates({stripeLuma:[0,1,0],fringePx:[1,2,4],expectedFringePx:[1,2,3],
    transmittance:[1,0.5,0.25],expectedTransmittance:[1,0.5,0.5],mounts:[true,false,true]});
  assert.deepEqual(result,{stripeTransitions:2,fringeErrorPx:1,absorptionError:0.5,failedMounts:1});
});

test("mobile replay, genuine clipping and wrong selection count, cold request accounting", () => {
  assert.equal(mobile.sampleFrame(0).radius,8);
  assert.equal(mobile.sampleFrame(120).radius,5);
  assert.equal(mobile.sampleFrame(144).selectedId,automotive.slots[2]);
  assert.equal(mobile.sampleFrame(180,{loop:"reset"}).width,1688);
  assert.equal(mobile.sampleFrame(200,{loop:"reset"}).input,"background");
  assert.equal(mobile.sampleFrame(210,{loop:"reset"}).input,"resume");
  const safe={left:12,right:378,top:20,bottom:824};
  const record={ controls:[{rect:{...safe,left:10},safe}], picks:[automotive.slots[2],null],
    inputToVisibleMs:Array.from({length:20},(_,i)=>20-i),firstUsefulMs:3512,transfers:[4000000,1200000,85000] };
  assert.deepEqual(mobile.measureGates(record),{clippedControls:1,pickIdErrors:1,inputToVisibleP95Ms:19,firstUsefulMs:3512,criticalBytes:5285000});
  assert.throws(()=>mobile.measureGates({...record,transfers:[]}), /cold requests/);
});

test("plane-parallel slab oracle separates RGB only when transmission path and index permit it", () => {
  for (const v of product.fixture.variations) {
    const frame = product.sampleFrame(0,v);
    const [red,green,blue] = product.slab(frame);
    if (v.thicknessMm > 0 && v.ior > 1 && v.rays === 3) {
      assert.ok(red.lateral < green.lateral && green.lateral < blue.lateral);
    } else assert.equal(red.lateral,blue.lateral);
    assert.deepEqual(product.slab(frame,0).map(c=>c.attenuation),product.optics(frame).transmittance);
  }
  assert.throws(()=>product.slab(product.sampleFrame(0),90),/incidence/);
});

test("material masks reserve zero for occluders, unsupported regions and unselected trim", () => {
  const key = name => "coupe#material:" + name;
  const { objectIds, unsupportedMasks } = automotive.carMasks(automotive.sampleFrame(180));
  assert.deepEqual(automotive.slots.map(name => objectIds.get(key(name))), [0,2,3,4]);
  assert.deepEqual(unsupportedMasks, ["hood-coat"]);
  for (const index of [143,144]) {
    const mobileMasks = automotive.carMasks(mobile.sampleFrame(index));
    assert.deepEqual(mobileMasks.unsupportedMasks, mobile.fixture.masks.slice(0,3));
    assert.equal(mobileMasks.objectIds.get(key(mobile.fixture.pickTarget)) ?? 0, index === 144 ? 4 : 0);
    assert.equal(mobileMasks.objectIds.get("floor"), 0);
    assert.equal(mobileMasks.objectIds.get("coupe"), 0);
  }
});

test("projected walls preserve every optical triangle and attribute in both arms", () => {
  const frame = product.sampleFrame(0);
  const original = product.objects(frame);
  assert.deepEqual(product.projectedObjects(frame, {}).pieces, original);
  const control = product.projectedObjects(frame, { captureMasks: true });
  assert.deepEqual(control, product.projectedObjects(frame, { requestTargets() {} }));
  assert.deepEqual(control.pieces.filter(p => control.objectIds.get(p.name)).map(p => [p.name, control.objectIds.get(p.name)]),
    [["gem",1], ["ring",3], ["vessel",2], ["inner",4]]);
  const walls = control.pieces.slice(original.length - 1);
  const whole = original.at(-1).geometry;
  for (const field of ["positions", "normals", "uvs"]) {
    assert.deepEqual(walls.flatMap(p => p.geometry[field]), whole[field]);
  }
  let offset = 0;
  const indices = walls.flatMap(({ geometry }) => {
    assert.ok(geometry.indices.every(i => i >= 0 && i < geometry.positions.length / 3));
    const result = geometry.indices.map(i => i + offset);
    offset += geometry.positions.length / 3;
    return result;
  });
  assert.deepEqual(indices, whole.indices);
  const sphere = product.projectedObjects(product.sampleFrame(0, { sphere: true }), { captureMasks: true });
  assert.deepEqual([...sphere.objectIds].filter(([,id]) => id), [["test",1]]);
  assert.deepEqual(sphere.unsupportedMasks, product.fixture.masks.slice(1));
});

test("Aura requests native projected IDs after posing and before each step", async () => {
  const { stepAura } = await import("./studio.mjs");
  const log = [];
  const app = { canvas: {}, camera: { setPose() { log.push("pose"); } }, step() { log.push("step"); } };
  for (const i of [0,1,120,180,239]) {
    const frame = automotive.sampleFrame(i, { loop: "reset" });
    const { objectIds } = automotive.carMasks(frame);
    stepAura(app, frame, { requestTargets(a, f, ids) {
      assert.equal(a, app);
      assert.equal(f, frame);
      assert.equal(ids, objectIds);
      assert.equal(app.canvas.width, frame.width);
      log.push("request");
    } }, objectIds);
    assert.deepEqual(log.splice(0), ["pose", "request", "step"]);
  }
});

test("paired optical loaders submit matching IDs and expose the final composer pass", async () => {
  const runtimeIds = new Set();
  const node = () => ({ runtime({ id }) { runtimeIds.add(id); return this; } });
  const world = { background() { return this; }, camera() { return this; }, add() {} };
  const canvas = {};
  let request;
  const app = {
    canvas, camera: { setPose() {} }, post: { setEffect() {} }, ready() {}, dispose() {},
    step() { assert.ok(request); }
  };
  const aura = {
    createAuraApp: () => app, scene: () => world, camera: { perspective() {} },
    defineAuraAssets: a => a, environments: { hdri() {} }, lights: { rectArea: node, ambient() {} },
    primitives: { box: node }, geometry: { custom: node, define: x => x },
    effects: { depthOfField() {} }, material: { physical() {}, basic() {} }
  };
  const runner = await product.loadAura({ canvas, aura, requestTargets(owner, frame, ids) {
    assert.equal(owner, app);
    assert.equal(frame.index, 0);
    request = ids;
  } });
  runner.frame(0);
  for (const key of request.keys()) assert.ok(runtimeIds.has(key), key);
  runner.dispose();

  const axes = { fromArray() {}, set() {} };
  class Resource {
    position = axes;
    rotation = axes;
    userData = {};
    lookAt() {}
    dispose() {}
    setIndex() {}
    setAttribute() {}
  }
  const actual = new Map();
  class Mesh extends Resource {}
  const three = {
    REVISION: "187", WebGLRenderer: class extends Resource { domElement = canvas; setSize() {} },
    Scene: class { add(item) { if (item instanceof Mesh) actual.set(item.name, item.userData.maskId); } traverse() {} },
    DataTexture: Resource, Color: Resource, PerspectiveCamera: Resource, RectAreaLight: Resource,
    AmbientLight: Resource, BoxGeometry: Resource, MeshBasicMaterial: Resource, MeshPhysicalMaterial: Resource,
    BufferGeometry: Resource, Float32BufferAttribute: Resource, Mesh
  };
  const control = await product.loadComparator({
    canvas, three, captureMasks: true, RectAreaLightUniformsLib: { init() {} },
    EffectComposer: class extends Resource {
      passes = [];
      addPass(pass) { this.passes.push(pass); }
      setSize() {}
      render() {}
    },
    BokehPass: class extends Resource { uniforms = { focus: {} }; }, RenderPass: Resource, OutputPass: Resource
  });
  control.frame(0);
  assert.deepEqual(actual, request);
  const { composer, output } = control.context();
  assert.ok(output && output === composer.passes.at(-1));
  control.dispose();
});

test("B01 visual segmentation partitions the authored triangles without editing normals, UVs or maps", () => {
  const source = readFileSync(new URL("./coupe.glb", import.meta.url));
  const visual = Buffer.from(automotive.segmentHood(source.buffer.slice(source.byteOffset, source.byteOffset + source.length)));
  function parse(bytes) {
    const end = 20 + bytes.readUInt32LE(12);
    const g = JSON.parse(bytes.subarray(20, end));
    const bin = bytes.subarray(end + 8);
    const triangles = prim => {
      const a = g.accessors[prim.indices];
      const start = g.bufferViews[a.bufferView].byteOffset + (a.byteOffset ?? 0);
      return Array.from({ length: a.count / 3 }, (_, i) =>
        bin.subarray(start + i * 12, start + (i + 1) * 12).toString("hex"));
    };
    return { g, bin, triangles };
  }
  const original = parse(source);
  const { g, bin, triangles } = parse(visual);
  const [body, hood, ...other] = g.meshes[0].primitives;
  const [paint, ...others] = original.g.meshes[0].primitives;
  assert.equal(triangles(hood).length, 1856);
  assert.deepEqual([...triangles(body), ...triangles(hood)].sort(), original.triangles(paint).sort());
  assert.deepEqual(hood.attributes, paint.attributes);
  assert.deepEqual(g.materials[hood.material], { ...original.g.materials[0], name: automotive.hoodSlot });
  assert.deepEqual(other, others);
  const view = g.bufferViews[g.accessors[body.indices].bufferView];
  assert.ok(bin.subarray(0, view.byteOffset).equals(original.bin.subarray(0, view.byteOffset)));
  const end = view.byteOffset + view.byteLength;
  assert.ok(bin.subarray(end).equals(original.bin.subarray(end)));
  for (const tri of triangles(hood)) {
    const bytes = Buffer.from(tri, "hex");
    for (const i of [0,4,8]) {
      const offset = bytes.readUInt32LE(i) * 32;
      assert.ok(Math.abs(bin.readFloatLE(offset)) < 0.8);
      assert.ok(bin.readFloatLE(offset + 4) > 0.5);
      assert.ok(bin.readFloatLE(offset + 8) > 0.7);
    }
  }
});

test("B01 captures matching hood edits and frame tokens, timing retains the original asset", async t => {
  const source = readFileSync(new URL("./coupe.glb", import.meta.url));
  const assetUrl = () => "/frozen.glb";
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", url => url === assetUrl() ? new Response(source) : originalFetch(url));
  const canvas = {};
  let asset, edits, submitted, ids;
  const materials = {
    materialNames: () => [...automotive.slots, automotive.hoodSlot],
    setMaterialOverrides(value) { edits = value; }
  };
  const node = () => ({ runtime() { return this; } });
  const world = { background() { return this; }, camera() { return this; }, add() {} };
  const app = { canvas, camera: { setPose() {} }, ready() {}, dispose() {}, step() {},
    nodes: { get: () => ({ setPosition() {}, setRotation() {}, materials }) } };
  const aura = {
    createAuraApp: () => app, scene: () => world, camera: { perspective() {} }, model: node,
    defineModelAssets(refs) { asset = refs.coupe; return { refs }; },
    defineAuraAssets: x => x, environments: { hdri() {} }, lights: { rectArea: node, ambient() {} },
    primitives: { plane: node }, material: { pbr() {} }
  };
  const timed = await automotive.loadAura({ canvas, aura, assetUrl });
  timed.frame(0);
  assert.deepEqual(asset, { url: assetUrl(), sha256: automotive.coupe.sha256 });
  assert.equal(edits.length, 1);
  timed.dispose();
  const visual = await automotive.loadAura({ canvas, aura, assetUrl, captureMasks: true,
    requestTargets(owner, frame, objectIds) { submitted = frame; ids = objectIds; },
    captureAttachments(ctx) { assert.equal(ctx.frame, submitted); }
  });
  const bytes = await (await fetch(asset.url)).arrayBuffer();
  assert.equal(createHash("sha256").update(new Uint8Array(bytes)).digest("hex"), asset.sha256);
  assert.equal(asset.sha256, "41503116d7a65598ffaec1edf310285db45533322ac7ec6c1da1149214eadd46");
  for (const i of [0,60,120,180]) {
    const state = visual.frame(i);
    visual.capture();
    assert.equal(state, submitted);
    assert.equal(state.visualSha256, asset.sha256);
    assert.equal(state.sha256, automotive.coupe.sha256);
    assert.deepEqual(visual.context().unsupportedMasks, []);
    assert.deepEqual(edits[1], { ...edits[0], target: automotive.hoodSlot });
    assert.equal(ids.get("coupe#material:" + automotive.hoodSlot), 1);
    assert.equal(ids.get("coupe#material:" + automotive.slots[0]), 0);
  }
  visual.dispose();
  await assert.rejects(fetch(asset.url));

  // The isolated control loader must parse byte-for-byte the same derivative,
  // including the duplicate clearcoat slot and all non-paint primitives.
  const axes = { fromArray() {}, set() {} };
  class Resource {
    position = axes;
    rotation = axes;
    userData = {};
    lookAt() {}
    dispose() {}
  }
  const three = {
    REVISION: "187", WebGLRenderer: class extends Resource { domElement = canvas; setSize() {} render() {} },
    Scene: class { add() {} traverse() {} }, DataTexture: Resource, Color: Resource, PerspectiveCamera: Resource,
    RectAreaLight: Resource, AmbientLight: Resource, MeshStandardMaterial: Resource,
    Mesh: class extends Resource { constructor(g, m) { super(); this.material = m; } }, PlaneGeometry: Resource
  };
  let meshes;
  class GLTFLoader {
    async parseAsync(received) {
      assert.ok(Buffer.from(received).equals(Buffer.from(bytes)));
      const b = Buffer.from(received);
      const header = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)));
      meshes = header.materials.map(({ name }) => ({ isMesh: true,
        material: { name, userData: {}, color: { clone() {}, copy() {}, set(value) { this.value = value; } } } }));
      return { scene: { traverse(fn) { meshes.forEach(fn); }, scale: { multiplyScalar() {} }, rotation: {} } };
    }
  }
  const control = await automotive.loadComparator({ canvas, three, assetUrl, GLTFLoader,
    captureMasks: true, RectAreaLightUniformsLib: { init() {} } });
  for (const i of [0,60,120,180]) {
    const state = control.frame(i);
    assert.equal(state.visualSha256, asset.sha256);
    const [body, hood] = [meshes[0].material, meshes.at(-1).material];
    assert.equal(body.userData.maskId, 0);
    assert.equal(hood.userData.maskId, 1);
    assert.equal(hood.color.value, state.paint);
    assert.equal(hood.color.value, body.color.value);
    assert.equal(hood.roughness, body.roughness);
    assert.equal(hood.clearcoat, body.clearcoat);
  }
  control.dispose();
});
