import test from "node:test";
import assert from "node:assert/strict";
import { sampleFrame, buildScene, fixture, produceWaterRecord } from "./fixture.mjs";
import { readMountedWater } from "./probes.mjs";
import { projectedIds } from "../B03/mount.mjs";

const state = sampleFrame(0, { width: 64, height: 64 });
const buoyPosition = [0.94,0.1,0];
const observation = { index: 0, surfaceAtEye: 1.25, buoyPosition };

test("B05 samples the mounted engine water handle and buoy snapshot", () => {
  const context = {
    camera: { presented: () => state.camera },
    app: { nodes: { require: name => {
      assert.equal(name, "buoy");
      return { snapshot: () => ({ position: buoyPosition }) };
    } } },
    ocean: { heightAt: (...args) => {
      assert.deepEqual(args,[0,6,0]);
      return 1.25;
    } }
  };
  assert.deepEqual(readMountedWater(context,state),observation);
  context.camera.presented = () => ({ position:[0,0,0] });
  assert.throws(()=>readMountedWater(context,state), /mounted pose/);
});

test("B05 comparator interpolates the deformed ocean triangle at the presented eye", () => {
  const position = { getX:i=>[-1,1,-1][i], getY:i=>[0,2,1][i], getZ:i=>[5,5,9][i] };
  const mesh = { geometry: { getAttribute:()=>position, index:{count:3,getX:i=>i} } };
  const context = {
    scene: { getObjectByName: name => name==="ocean" ? mesh : {position:{ toArray:()=>buoyPosition }} },
    camera: { position: { toArray:()=>state.camera.position } }
  };
  assert.deepEqual(readMountedWater(context,state),observation);
  position.getX = () => 2;
  assert.throws(()=>readMountedWater(context,state), /outside ocean/);
});

function chart(waterIsolation, white) {
  const options = { waterIsolation, width:64, height:64 };
  const scene = buildScene(options);
  assert.deepEqual([...projectedIds(scene).values()],[1,2,3]);
  assert.deepEqual(scene.absorption,waterIsolation==="optical-clear" ? [0,0,0] : fixture.absorption);
  assert.deepEqual(scene.water.map(body=>body.id),["column"]);
  const ids = Uint32Array.from({length:4096},(_,i)=>i>=48*64 ? 3 : i%64<32 ? 1 : 2);
  const radiance = Float32Array.from({length:3*4096},(_,i)=>ids[Math.floor(i/3)]===2 ? white : 1);
  return { ...sampleFrame(0,options), waterIsolation, ids, radiance };
}

test("B05 optical subtraction measures the chart and preserves leaking dry pixels", () => {
  const clear = chart("optical-clear",5), absorbing = chart("optical-absorbing",2);
  absorbing.radiance[3*(52*64+32)] = 4;
  const water = produceWaterRecord(state,observation,clear,absorbing);
  assert.deepEqual(water.incident.map((v,i)=>water.transmitted[i]/v),[0.25,0.25,0.25]);
  assert.equal(water.disabledPool.length,27);
  assert.notDeepEqual(water.disabledPool,water.poolControl);
  for (const patch of [{index:1},{camera:{}},{waterIsolation:"full"},{ids:clear.ids},
    {radiance:clear.radiance},{radiance:new Float32Array(4096*3)},{ids:new Uint32Array(4096)}]) {
    assert.throws(()=>produceWaterRecord(state,observation,clear,{...absorbing,...patch}), /B05/);
  }
  assert.throws(()=>produceWaterRecord(state,{...observation,index:1},clear,absorbing), /mounted/);
});
