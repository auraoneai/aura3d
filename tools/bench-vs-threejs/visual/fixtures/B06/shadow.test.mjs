import assert from "node:assert/strict";
import { test } from "node:test";
import * as courtyard from "../B08/fixture.mjs";
import { inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { buildScene, fixture, loadAura, measureShadowPair, sampleFrame } from "./fixture.mjs";

function capture(b06ShadowPass) {
  return { b06ShadowPass, width:3, height:1, frame:0, arm:"aura", backend:"webgl2",
    camera:sampleFrame(0).camera, ids:Uint32Array.of(2,6,6),
    radiance:Float32Array.of(0.25,1,1, 1,1,1, b06ShadowPass==="lit"?0.25:2, 0.5,0.125) };
}

test("B06 paired shadow mask includes only measured floor loss, preserving raw IDs",()=>{
  const lit = capture("lit"), control = capture("no-casters");
  control.radiance[0] = 1;
  assert.deepEqual(measureShadowPair(lit,control), { ids:Uint32Array.of(2,0,6),
    integratedLossRGB:[1.75,0,0], receiverPixels:2, shadowPixels:1 });
  assert.deepEqual(lit.ids,Uint32Array.of(2,6,6));
  for (const mismatch of [{frame:1},{camera:sampleFrame(121,{loop:"reset"}).camera},
    {backend:"webgpu"},{arm:"three"},{b06ShadowPass:"lit"},{ids:Uint32Array.of(1,6,6)},
    {radiance:new Float32Array(8)},{radiance:lit.radiance}]) {
    assert.throws(()=>measureShadowPair(lit,{...control,...mismatch}),/B06/);
  }
  for (const invalid of [0.125,NaN,Infinity]) {
    control.radiance[6] = invalid;
    assert.throws(()=>measureShadowPair(lit,control),/radiance/);
  }
  control.radiance[6] = 2;
  control.radiance[3] = 2;
  assert.throws(()=>measureShadowPair(lit,control),/unoccluded/);
});

test("B06 only submits the receiver ID in explicit paired replays and starts at clip time zero", async()=>{
  assert.throws(()=>buildScene({b06ShadowPass:"lit"}),/explicit/);
  assert.throws(()=>buildScene({captureMasks:true,b06ShadowPass:"invalid"}),/explicit/);
  for (const pass of [undefined,"lit","no-casters"]) {
    const actors=[], steps=[], world={background:()=>world,camera:()=>world,add:()=>world};
    const node={runtime(){return node;}};
    const app={ readyStrict:async()=>{}, loading:{items:()=>[], loading:false},
      diagnostics:()=>({errors:[],drawCalls:2}), step:dt=>steps.push(dt),
      nodes:{require:()=>({setPosition(){},play(){},setInstanceMatrices(){}})},
      camera:{setPose(){}},dispose(){} };
    const aura={scene:()=>world,defineModelAssets:defs=>({refs:defs}),camera:{perspective(){}},
      lights:{hemisphere(){},directional(){},rectArea(){}},instances:{box:()=>node},
      material:{basic(){},pbr(){}}, model:(_,options)=>{actors.push(options);return node;},createAuraApp:()=>app};
    const runner=await loadAura({ canvas:{},aura,captureMasks:true,b06ShadowPass:pass,
      readAsset:path=>readFileSync(new URL("../../../../../"+path,import.meta.url)),
      captureAttachments:context=>context.b06ShadowPass,
      requestTargets(_,frame,ids,options){
        assert.equal(ids.get("floor"),pass?6:0);
        assert.deepEqual(options,pass==="lit"?{includeNormals:true}:undefined);
      } });
    try {
      assert.deepEqual(runner.context().unsupportedMasks,pass?[]:["shadow"]);
      assert.deepEqual(actors.map(a=>a.castShadow),[pass!=="no-casters",pass!=="no-casters"]);
      assert.ok(actors.every(a=>a.receiveShadow));
      steps.length=0;
      runner.frame(0); runner.frame(1);
      assert.equal(runner.capture(),pass);
      assert.deepEqual(steps,[0,1/60]);
    } finally { runner.dispose(); }
  }
});

test("B06 velocity target advances exactly 20 projected pixels after azimuth cut and resize",()=>{
  const scene=buildScene({loop:"reset"});
  const x=index=>{
    const {camera,height}=scene.update(index);
    const m=scene.batches.find(b=>b.name==="shutter").matrices;
    const yaw=Math.atan2(camera.position[0],camera.position[2]);
    const depth=1.4-m[12]*Math.sin(yaw)-m[14]*Math.cos(yaw);
    return (m[12]*Math.cos(yaw)-m[14]*Math.sin(yaw))*height/(2*depth*Math.tan(camera.fov*Math.PI/360));
  };
  for (const i of [1,121,181]) assert.ok(Math.abs(x(i+1)-x(i)-20)<0.001);
});

test("B06 skinned bust uses alpha-tested locks, transmissive ears and woven sheen",()=>{
  const bytes=Buffer.from(fixture.assets[1].generate());
  const end=20+bytes.readUInt32LE(12);
  const doc=JSON.parse(bytes.subarray(20,end));
  const mats=prefix=>doc.materials.filter(m=>m.name.startsWith(prefix));
  assert.equal(mats("hair").length,17);
  assert.ok(mats("hair").every(m=>m.alphaMode==="MASK" && m.alphaCutoff===0.5 && m.pbrMetallicRoughness.baseColorTexture.index===0));
  const view=doc.bufferViews[doc.images[doc.textures[0].source].bufferView];
  const png=bytes.subarray(end+8+view.byteOffset,end+8+view.byteOffset+view.byteLength);
  const start=png.indexOf("IDAT")+4;
  const pixels=inflateSync(png.subarray(start,start+png.readUInt32BE(start-8)));
  const alpha=new Set();
  for(let y=0;y<32;y++)for(let x=0;x<16;x++)alpha.add(pixels[y*65+4*x+4]);
  assert.deepEqual(alpha,new Set([0,255]));
  assert.equal(mats("ear").length,2);
  assert.ok(mats("ear").every(m=>m.extensions.KHR_materials_transmission.transmissionFactor>0));
  assert.ok(mats("collar")[0].extensions.KHR_materials_sheen.sheenColorFactor[0]>0);
});

test("B08 capture metadata follows the submitted shield visibility",async()=>{
  for (const revealEdge of [true,false]) {
    const visible=new Map();
    const world={background:()=>world,camera:()=>world,add:()=>world};
    const aura={scene:()=>world,camera:{perspective(){}},lights:{hemisphere(){},directional(){}},
      instances:{box:()=>({runtime(){}})},material:{basic(){},pbr(){}},
      createAuraApp:()=>({readyStrict:async()=>{},step(){},dispose(){},camera:{setPose(){}},
        nodes:{ require:id=>({setInstanceMatrices(){},setVisible:v=>visible.set(id,v)}) }})};
    const runner=await courtyard.loadAura({canvas:{},aura,revealEdge,captureAttachments:c=>c.revealEdge});
    try {
      runner.frame(0);
      assert.equal(visible.get("edge-shield"),!revealEdge);
      assert.equal(runner.capture(),revealEdge);
    } finally { runner.dispose(); }
  }
});
