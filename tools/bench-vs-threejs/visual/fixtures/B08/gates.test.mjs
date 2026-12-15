import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateReader } from "./gates.mjs";
import { fixture } from "./fixture.mjs";

function plane() {
  const width=144,height=80,ids=new Uint32Array(width*height),rgb=new Uint8Array(ids.length*3);
  const rect=(x,y,w,h,id,color)=>{
    for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++){
      const p=j*width+i;
      ids[p]=id;
      rgb.set(color,3*p);
    }
  };
  rect(12,22,120,12,5,[254,255,245]);
  rect(12,39,48,10,5,[255,173,68]);
  rect(50,58,24,14,1,[24,29,49]);
  rect(52,60,20,10,2,[36,97,123]);
  return {width,height,ids,rgb,rect};
}

for (const recipe of ["matched","isolation"]) test("B08 reads "+recipe+" pixel and event evidence",()=>{
  const reader=createGateReader({recipe});
  const record={isolation:{hiddenEdgeSamples:3,hudPixelCount:1920}};
  const sample=plane(), reference=plane();
  sample.rect(13,23,1,1,5,[245,253,211]);
  sample.rect(58,65,1,1,2,[238,255,213]);
  sample.rect(74,61,1,4,1,[24,29,49]);
  for(let frame=0;frame<240;frame++) {
    if (recipe==="matched" && fixture.selectionFrames.includes(frame)) {
      reference.rect(10,4,1,1,0,[252,99,80]);
      sample.rect(10,4,1,1,0,[0,0,0]);
    } else if (recipe==="matched" && fixture.selectionFrames.includes(frame-1)) {
      sample.rect(10,4,1,1,0,[252,99,80]);
    }
    reader.push({frame,record,sample,reference});
  }
  assert.deepEqual(reader.finish(),{widthErrorFrom2Px:1,wrongPaletteIndices:240,
    selectionLagFrames:recipe==="matched"?1:0,gradedHudPixels:240});
});

test("B08 refuses a missing reveal replay",()=>{
  const reader=createGateReader({});
  assert.throws(()=>reader.push({frame:0,record:{},sample:plane(),reference:plane()}),/paired edge/);
  assert.throws(()=>reader.finish(),/incomplete/);
});
