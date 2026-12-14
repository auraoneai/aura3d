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
