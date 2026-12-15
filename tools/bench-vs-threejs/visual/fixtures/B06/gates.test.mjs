import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateReader } from "./gates.mjs";

const width=140,height=100;
const record={isolation:{shadowPixels:2}};
function plane() {
  const ids=new Uint32Array(width*height), normals=new Float32Array(ids.length*3);
  for (const x of [31,52,80,100]) {
    const p=width*45+x;
    ids[p]=x<40||x>90?1:2;
    normals[p*3]=1;
  }
  ids[width*90+44]=5;
  normals[(width*90+44)*3]=1;
  return {width,height,ids,normals,linear:new Float32Array(ids.length*3)};
}

test("B06 cannot infer normal angles from beauty pixels",()=>{
  const reader=createGateReader({});
  assert.throws(()=>reader.push({frame:0,record,sample:{...plane(),normals:undefined},reference:plane()}),/XYZ/);
  assert.throws(()=>reader.finish(),/incomplete/);
});

test("B06 measures facial drift, planted motion, normal rotation and shutter from captures",()=>{
  const reader=createGateReader({loop:"reset"});
  const sample=plane(), reference=plane();
  sample.ids[45*width+31]=0;
  sample.ids[45*width+34]=1;
  sample.normals[3*(45*width+52)]=0;
  sample.normals[3*(45*width+52)+1]=1;
  for(let frame=0;frame<240;frame++) {
    const x=(frame*20+width/2)%width;
    sample.linear.fill(0);
    if (x>=35 && x+15<width) for(let y=5;y<=9;y++)
      sample.linear.fill(1,3*(y*width+x-12),3*(y*width+x));
    if (frame===90) {
      sample.ids[90*width+44]=0;
      sample.ids[90*width+46]=5;
    }
    reader.push({frame,record,sample,reference});
  }
  const result=reader.finish();
  assert.equal(result.normalP95Deg,90);
  assert.equal(result.landmarkErrorPx,3);
  assert.ok(Math.abs(result.footSlideCm-70/41)<1e-6);
  assert.equal(result.blurErrorFrom10Px,2);
});
