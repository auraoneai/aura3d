import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as motion from "./fixture.mjs";
import * as effects from "../B07/fixture.mjs";
import * as stylized from "../B08/fixture.mjs";
import * as scale from "../B09/fixture.mjs";

const manifest=JSON.parse(readFileSync(new URL("../../manifest.json",import.meta.url)));
const digest=data=>createHash("sha256").update(data).digest("hex");

for(const m of [motion,effects,stylized,scale]) {
  const name=m.fixture.id, registered=manifest.scenes.find(v=>v.id===name);
  test(name+" deterministic camera, reset, isolation and independent reference",async()=>{
    assert.deepEqual(registered.masks,m.fixture.masks);
    for(const recipe of manifest.recipes) for(const loop of manifest.loops) {
      for(let i=0;i<240;i++) {
        const record=m.sampleFrame(i,{recipe,loop});
        assert.equal(record.time,i/60);
        assert.equal(record.historyReset,i===0||loop==="reset"&&[120,180].includes(i));
        assert.deepEqual(JSON.parse(JSON.stringify(record)),record);
      }
    }
    const handle=await m.loadReference({recipe:"matched",loop:"reset"});
    assert.throws(()=>handle.capture(),/before capture/);
    assert.throws(()=>handle.frame(240),RangeError);
    let previous;
    for(const frame of [0,60,119,120,180,239]) {
      const {controls,...record}=handle.frame(frame);
      assert.ok(controls);
      assert.deepEqual(record,m.sampleFrame(frame,{recipe:"matched",loop:"reset"}));
      if(frame===120) assert.notDeepEqual(record.camera.position,previous.camera.position);
      previous=record;
    }
    assert.throws(()=>handle.capture(),/independent offline/);
    handle.dispose();
    assert.throws(()=>handle.frame(0),/disposed/);
    assert.throws(()=>m.measureGates({}));
  });
  test(name+" input identity",()=>{
    for(const asset of m.fixture.assets) {
      const data=asset.generate?asset.generate():readFileSync(new URL("../../../../../"+asset.path,import.meta.url));
      assert.equal(digest(data),asset.sha256);
      const glb=new DataView(data.buffer,data.byteOffset,data.byteLength);
      assert.equal(glb.getUint32(0,true),0x46546c67);
      assert.equal(glb.getUint32(8,true),data.byteLength);
      const doc=JSON.parse(new TextDecoder().decode(data.subarray(20,20+glb.getUint32(12,true))));
      if(asset.animations)assert.deepEqual(doc.animations.map(a=>a.name),asset.animations);
      if(asset.key==="bust") {
        assert.equal(doc.skins[0].joints.length,80);
        assert.ok(doc.meshes[0].primitives.every(p=>p.targets.length===12&&["JOINTS_0","JOINTS_1","WEIGHTS_0","WEIGHTS_1"].every(k=>k in p.attributes)));
        assert.equal(doc.animations[0].channels.length,65);
        assert.ok(doc.bufferViews.every(v=>v.byteOffset%4===0&&v.byteOffset+v.byteLength<=doc.buffers[0].byteLength));
      }
    }
  });
}

function gates(m,o) {
  const actual=m.measureGates(o);
  const keys=manifest.scenes.find(v=>v.id===m.fixture.id).gates;
  assert.deepEqual(Object.keys(actual).sort(),Object.keys(keys).sort());
  return actual;
}

test("B06 measures slide, motion and angular errors",()=>{
  assert.equal(motion.sampleFrame(59).clip,"Walk");
  assert.equal(motion.sampleFrame(60).clip,"Idle");
  assert.equal(motion.sampleFrame(80).pose.weights[1],1);
  const o={landmarks:[[1,2]],referenceLandmarks:[[4,6]],plantedIntervals:[[[0,0,0],[0.02,0,0]]],
    normals:[[1,0,0]],referenceNormals:[[0,0,1]],blurWidthPx:6};
  assert.deepEqual(gates(motion,o),{landmarkErrorPx:5,footSlideCm:2,normalP95Deg:90,blurErrorFrom10Px:4});
  assert.throws(()=>gates(motion,{...o,normals:[[0,0,0]]}));
});

test("B07 seeded replay and event lifecycle survive scrubbing",()=>{
  const scene=effects.buildScene();
  const sparks=scene.batches.find(b=>b.name==="sparks");
  assert.equal(sparks.count,65536);
  assert.equal(scene.update(59).light,0);
  assert.ok(scene.update(60).light>0);
  const expected=digest(sparks.matrices);
  assert.equal(scene.controls(scene.update(120)).flareOccluded,true);
  scene.update(180);
  assert.equal(sparks.visible,false);
  scene.update(60);
  assert.equal(digest(sparks.matrices),expected);
  const second=effects.buildScene({seed:1415});
  second.update(60);
  assert.notEqual(digest(second.batches.find(b=>b.name==="sparks").matrices),expected);
  const frames=Array.from({length:240},(_,index)=>({index,complete:index!==61,leakedFlarePixels:index===120?4:0}));
  const o={spawnIds:[0,1,1],expectedIds:[0,1,2],smokeCoverage:[0.75],referenceCoverage:[0.5],frames,retainedBytes:[0,...Array(100).fill(32)]};
  assert.deepEqual(gates(effects,o),{spawnIdErrors:2,coverageError:0.5,partialFrames:1,clippedWallFlare:4,unboundedGrowth:32});
  assert.throws(()=>gates(effects,{...o,frames:frames.slice(1)}));
});

test("B08 HUD, outline, palette and input errors are independent",()=>{
  const scene=stylized.buildScene();
  scene.update(60);
  assert.equal(scene.batches.filter(b=>b.name.startsWith("tiles")).reduce((n,b)=>n+b.count,0),144);
  assert.equal(scene.batches.find(b=>b.name==="ink").count,32);
  const selections=stylized.fixture.selectionFrames.map(i=>({inputFrame:i,visibleFrame:i+1,selectedId:stylized.sampleFrame(i).selected}));
  assert.deepEqual(gates(stylized,{selections,contourWidths:[2.2,3],paletteIndices:[0,1],targetPaletteIndices:[0,2],
    hudPixels:[1,1,1],targetHudPixels:[0,0,1]}),{selectionLagFrames:1,wrongPaletteIndices:1,widthErrorFrom2Px:1,gradedHudPixels:2});
});

test("B09 10 km sweep preserves projected centers and touches only edited cohorts",()=>{
  const local=scale.buildScene(),far=scale.buildScene({origin:10000});
  local.update(0);far.update(0);
  for(const i of [79,80,159,160,239]) {
    const s=local.update(i), p=local.controls(s).points;
    const q=far.controls(far.update(i)).points;
    assert.deepEqual(p.map(point=>point.id),q.map(point=>point.id));
    assert.equal(local.batches.filter(b=>b.asset&&b.dirty&&b.name!=="agents").reduce((n,b)=>n+b.count,0),s.edits);
    const out=gates(scale,{expectedVisibleIds:p.map(t=>t.id),submittedIds:q.slice(1).map(t=>t.id),
      localPixels:p.map(t=>t.xy),rebasedPixels:q.map(t=>t.xy),uploads:[{bytes:64,changedBytes:0}],legacyForestDraws:8});
    assert.ok(out.rebaseDriftPx<1e-8);
    assert.equal(out.falseCulls,1);
    assert.equal(out.unchangedUploads,1);
  }
});
