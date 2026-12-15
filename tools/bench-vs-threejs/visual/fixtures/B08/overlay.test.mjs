import assert from "node:assert/strict";
import {test} from "node:test";
import {buildScene, fixture, loadReference, measureOverlay} from "./fixture.mjs";

test("B08 rail is in front of ink and follows its moving rim through cuts and resizes",()=>{
  for(const loop of ["continuous","reset"]) for(const [width,height] of [[1920,1080],[780,1688],[1280,720]]) {
    const scene=buildScene({width,height,loop});
    const shield=scene.batches.find(b=>b.name==="edge-shield");
    const ink=scene.batches.find(b=>b.name==="ink").matrices.subarray(12*16,13*16);
    assert.equal(shield.visible,true);
    assert.equal(scene.objectIds.get(shield.name),4);
    const control=buildScene({width,height,loop,revealEdge:true});
    assert.equal(control.batches.find(b=>b.name==="edge-shield").visible,false);
    for(let i=0;i<240;i++) {
      const state=scene.update(i), p=state.camera.position;
      const hidden=scene.controls(state).hiddenEdge;
      assert.ok(hidden.length>=16); // Adjacent samples may share a pixel at 720p.
      assert.deepEqual(hidden,control.controls(control.update(i)).hiddenEdge);
      for(let k=0;k<3;k++) {
        const rim=ink[12+k]+ink[4+k]/2-ink[8+k]*0.16/0.39;
        const near=shield.matrices[12+k];
        assert.ok(Math.abs((near-p[k])-0.78*(rim-p[k]))<1e-6);
      }
    }
  }
});

test("B08 requires paired ink visibility, changed display pixels and exact final HUD bytes",async()=>{
  const ref=await loadReference({width:1280,height:720});
  const state=ref.frame(100), {width,height,controls}=state;
  const ids=new Uint32Array(width*height), rgba=new Uint8ClampedArray(ids.length*4);
  const shown={index:100,ids:ids.slice(),rgba:rgba.slice()};
  for (const [i,[u,v,w,h]] of controls.hudRects.entries()) {
    const color=fixture.hud[i].slice(1).match(/../g).map(value=>parseInt(value,16));
    for(let y=v;y<v+h;y++) for(let x=u;x<u+w;x++) {
      ids[y*width+x]=5;
      rgba.set([...color,255],4*(y*width+x));
    }
  }
  for(const k of controls.hiddenEdge) {
    ids[k]=4;
    shown.ids[k]=1;
    rgba.set([50,82,108,255],4*k);
    shown.rgba.set([24,29,49,255],4*k);
  }
  const measure=()=>measureOverlay(state,{ids,rgba},shown);
  const result=measure();
  assert.equal(result.hudPixels.length,1920);
  assert.deepEqual(result.hudPixels,result.targetHudPixels);
  const first=22*width+12;
  rgba[4*first]--;
  assert.notEqual(measure().hudPixels[0],result.targetHudPixels[0]);
  ids[first]=0;
  assert.throws(measure,/missing HUD/);
  ids[first]=5;
  const k=controls.hiddenEdge[0];
  ids[k]=1;
  assert.throws(measure,/exposed ink/);
  ids[k]=4;
  shown.ids[k]=0;
  assert.throws(measure,/missing underlying/);
  shown.ids[k]=1;
  shown.rgba.set(rgba.subarray(4*k,4*k+4),4*k);
  assert.throws(measure,/ink unchanged/);
  shown.index=99;
  assert.throws(measure,/paired revealEdge/);
  ref.dispose();
});
