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

test("motion mask IDs use authored geometry and the manifest order",()=>{
  const bust = motion.fixture.assets.find(a=>a.key==="bust").generate();
  const bytes = Buffer.from(bust);
  const {materials} = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const ids = motion.buildScene().objectIds;
  assert.deepEqual(materials.map(({name})=>ids.get("bust#material:"+name)??0),
    [0,1,2,2,1,2,2,4,4,...Array(17).fill(4),...Array(17).fill(3),0]);
  assert.deepEqual([...effects.buildScene().objectIds], [["sparks",1],["smoke",2],["flare",3],["control",4]]);
  assert.deepEqual([...scale.buildScene().objectIds], [["batch0",1],["batch100",1],["batch2000",1]]);
});

test("B08 requests targets after pose and before every step, keeping occluders at zero",async()=>{
  const events=[];
  const world={background:()=>world,camera:()=>world,add:()=>world};
  const handle={setVisible(){},setInstanceMatrices(){}};
  const app={
    readyStrict:async()=>{},nodes:{require:()=>handle},camera:{setPose:()=>events.push("pose")},
    step:()=>events.push("step"),dispose(){}
  };
  const aura={scene:()=>world, camera:{perspective(){}},lights:{hemisphere(){},directional(){}},
    instances:{box:()=>({runtime(){}})},material:{basic(){},pbr(){}},createAuraApp:()=>app};
  const runner=await stylized.loadAura({canvas:{},aura,loop:"reset",requestTargets(target,frame,ids){
    assert.equal(target,app);
    events.push(frame.index);
    assert.deepEqual(["ink","band0","band1","band2","hatch","occluder","hud0","hud1"].map(k=>ids.get(k)),
      [1,2,2,2,3,0,5,5]);
  }});
  try {
    assert.deepEqual(runner.context().unsupportedMasks,["hidden-edge"]);
    for(const i of [0,120,180]) runner.frame(i);
    assert.deepEqual(events,["pose",0,"step","pose",120,"step","pose",180,"step"]);
  } finally { runner.dispose(); }
});

test("B06 visual partition preserves triangles, rig, shading and animation",()=>{
  const asset = motion.fixture.assets[0];
  const original = readFileSync(new URL("../../../../../"+asset.path,import.meta.url));
  function parse(bytes) {
    const end = 20+bytes.readUInt32LE(12);
    const doc = JSON.parse(bytes.subarray(20,end));
    const triangles = [];
    for (const primitive of doc.meshes[0].primitives) {
      const a = doc.accessors[primitive.indices];
      const start = end+8+doc.bufferViews[a.bufferView].byteOffset+(a.byteOffset??0);
      for(let i=0;i<a.count*2;i+=6) triangles.push(bytes.toString("hex",start+i,start+i+6));
    }
    return {doc, triangles:triangles.sort()};
  }
  const a = parse(original), b = parse(Buffer.from(asset.partition(original)));
  assert.deepEqual(b.triangles,a.triangles);
  for (const key of ["skins","nodes","animations"]) assert.deepEqual(b.doc[key],a.doc[key]);
  const [body,foot] = b.doc.meshes[0].primitives;
  assert.deepEqual(body.attributes,foot.attributes);
  assert.deepEqual(b.doc.materials[foot.material],{...b.doc.materials[body.material],name:"Feet"});
  assert.equal(b.doc.accessors[foot.indices].count,5967);
  assert.equal(motion.buildScene({captureMasks:true}).objectIds.get("angler#material:Feet"),5);
});

test("B09 visual-only distant motion draw preserves instance transforms",()=>{
  const timed = scale.buildScene(), visual = scale.buildScene({captureMasks:true});
  assert.equal(visual.objectIds.get("farAgents"),2);
  assert.equal(visual.objectIds.get("tileSeams"),3);
  assert.equal(visual.batches.length,timed.batches.length+2);
  for(const frame of [0,80,160,239]) {
    timed.update(frame); visual.update(frame);
    const agents = timed.batches.find(b=>b.name==="agents");
    const split = visual.batches.filter(b=>["farAgents","agents"].includes(b.name));
    assert.deepEqual(split.map(b=>b.count),[10,90]);
    assert.deepEqual(split.flatMap(b=>[...b.matrices]),[...agents.matrices]);
  }
});

test("B08 comparator labels the actual meshes and preserves zero-ID occlusion",async()=>{
  const ids=[];
  class Resource { dispose(){} }
  class InstancedMesh extends Resource {
    userData={};
    constructor(_geometry,_material,n) { super(); this.instanceMatrix={array:new Float32Array(16*n)}; }
  }
  const three={
    REVISION:"187", WebGLRenderer:class extends Resource {shadowMap={}; setPixelRatio(){}},
    Scene:class { add(node){ if(node instanceof InstancedMesh) ids.push(node.userData.maskId); } },
    DirectionalLight:class {
      position={set(){}}; target={position:this.position};
      shadow={mapSize:{set(){}},camera:{updateProjectionMatrix(){}},dispose(){}};
    },
    Color:Resource, PerspectiveCamera:Resource, HemisphereLight:Resource, BoxGeometry:Resource,
    MeshBasicMaterial:Resource, MeshStandardMaterial:Resource, InstancedMesh
  };
  const runner=await stylized.loadComparator({canvas:{},three,captureMasks:true});
  try {
    assert.deepEqual(ids,[0,0,0,1,2,2,2,3,0,0,0,0,5,5]);
    assert.deepEqual(runner.context().unsupportedMasks,["hidden-edge"]);
  } finally { runner.dispose(); }
});
