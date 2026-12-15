import { box, camera } from "../B03/world.mjs";

export const opticalPass = pass => pass === "optical-clear" || pass === "optical-absorbing";
export const calibrationCamera = () => camera([0,4,0.04], [0,0,0], 42);

// Separate visual-only calibration. With a vertical light plane symmetric
// about X, subtracting adjacent black and white readings cancels reflected
// light and scattering. Both passes draw the same one-metre water column.
// A raised dry basin beyond the water polygon checks leakage from the
// adjacent sheet as absorption changes, with its own surface disabled.
export function opticalScene(fixture, waterIsolation) {
  if (!opticalPass(waterIsolation)) throw new Error("Invalid B05 optical pass");
  return {
    id: fixture.id, masks: ["card-black","card-white","dry-basin"], maskGaps: {}, waterIsolation, calibration: true,
    assets: [], background: "#111111",
    absorption: waterIsolation === "optical-absorbing" ? fixture.absorption : [0,0,0],
    nodes: [
      box("card-black", [-1,-1.05,0], [2,0.1,2], "#000000", { mask: "card-black" }),
      box("card-white", [1,-1.05,0], [2,0.1,2], "#ffffff", { mask: "card-white" }),
      box("pool-base", [0,0.27,0.85], [2,0.54,0.5], "#947e63", { mask: "dry-basin" })
    ],
    water: [{ id: "column", kind: "lake", height: 0, bounds: [-2,-1,2,0.4],
      waves: [{ directionDeg: 0, wavelength: 2, steepness: 0, speed: 0 }] }]
  };
}

// Use the drawable indexed triangle positions, including the comparator's
// current deformation. A height from the offline analytic reference would
// make crossing checks tautological.
export function meshSurfaceAt(mesh, x, z) {
  const attr = mesh.geometry.getAttribute("position");
  const indices = mesh.geometry.index;
  for (let i=0; i<indices.count; i+=3) {
    const a=indices.getX(i), b=indices.getX(i+1), c=indices.getX(i+2);
    const ax=attr.getX(a), az=attr.getZ(a), bx=attr.getX(b)-ax, bz=attr.getZ(b)-az;
    const cx=attr.getX(c)-ax, cz=attr.getZ(c)-az, det=bx*cz-bz*cx;
    if (Math.abs(det) < 1e-12) continue;
    const v=((x-ax)*cz-(z-az)*cx)/det;
    const w=(bx*(z-az)-bz*(x-ax))/det;
    if (Math.min(1-v-w,v,w) >= -1e-7) return (1-v-w)*attr.getY(a)+v*attr.getY(b)+w*attr.getY(c);
  }
  throw new Error("B05 camera outside ocean geometry");
}

export function readMountedWater(context, state) {
  const { app, scene, camera, ocean } = context;
  const eye = app ? camera.presented()?.position : camera.position.toArray();
  const buoy = app ? app.nodes.require("buoy").snapshot().position : scene.getObjectByName("buoy").position.toArray();
  if (eye?.length !== 3 || !Array.from(eye).every((v,i)=>Number.isFinite(v) && Math.abs(v-state.camera.position[i])<1e-4) ||
      buoy?.length !== 3 || !Array.from(buoy).every(Number.isFinite)) throw new Error("Invalid B05 mounted pose");
  const surfaceAtEye = app ? ocean.heightAt(eye[0],eye[2],state.time) : meshSurfaceAt(scene.getObjectByName("ocean"),eye[0],eye[2]);
  if (!Number.isFinite(surfaceAtEye)) throw new Error("Invalid B05 water surface");
  return { index: state.index, surfaceAtEye, buoyPosition: Array.from(buoy) };
}

function readCalibration(frame, state, mode) {
  const { width:w, height:h, ids, radiance }=frame;
  if (frame.waterIsolation !== mode || frame.index !== state.index || w !== state.width || h !== state.height ||
      Math.min(w,h)<64 || JSON.stringify(frame.camera)!==JSON.stringify(calibrationCamera()) ||
      !(ids instanceof Uint32Array) || ids.length!==w*h ||
      !(radiance instanceof Float32Array) || radiance.length!==3*w*h) throw new Error("Misregistered B05 calibration");
  const pair = [0,0,0], pool = [];
  // Mirror paired pixels about the optical axis. The vertical and horizontal
  // field angles stay small even on the portrait pass after frame 180.
  const left=Math.floor(w/2)-Math.max(2,Math.round(h*0.022));
  const right=w-1-left, middle=Math.floor(h/2);
  if (left<1) throw new Error("B05 calibration outside viewport");
  for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
    const a=(middle+dy)*w+left+dx, b=(middle+dy)*w+right-dx;
    const dry=(Math.floor(h*0.82)+dy)*w+Math.floor(w/2)+dx;
    if (![0,1].includes(ids[a]) || ![0,2].includes(ids[b]) || ids[dry]!==3) throw new Error("Missing B05 chart or dry basin");
    for(let c=0;c<3;c++) {
      pair[c]+=(radiance[3*b+c]-radiance[3*a+c])/9;
      pool.push(radiance[3*dry+c]);
    }
  }
  if(!pair.every(v=>Number.isFinite(v)&&v>0) || !pool.every(Number.isFinite) || !pool.some(v=>v>0)) {
    throw new Error("Unobservable B05 optical probe");
  }
  return { pair, pool };
}

export function produceWaterRecord(state, mounted, clear, absorbing) {
  if (mounted?.index!==state.index || !Number.isFinite(mounted.surfaceAtEye) ||
      !Array.isArray(mounted.buoyPosition) || mounted.buoyPosition.length!==3 ||
      !mounted.buoyPosition.every(Number.isFinite)) throw new Error("Missing B05 mounted water observation");
  if (clear?.radiance?.buffer === absorbing?.radiance?.buffer || clear?.ids?.buffer === absorbing?.ids?.buffer) {
    throw new Error("Reused B05 calibration");
  }
  const a=readCalibration(clear,state,"optical-clear");
  const b=readCalibration(absorbing,state,"optical-absorbing");
  return { index:state.index, surfaceAtEye:mounted.surfaceAtEye, buoyPosition:mounted.buoyPosition.slice(),
    distance:1, incident:a.pair, transmitted:b.pair, poolControl:a.pool, disabledPool:b.pool };
}
