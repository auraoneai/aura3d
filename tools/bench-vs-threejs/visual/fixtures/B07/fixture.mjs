import { projectedIds, batch, box, compare, frameInfo, list, loaders, number, pcg32, pose } from "../B06/paired.mjs";

import { measureStops } from "./lifecycle.mjs";

export const fixture = {
  id: "B07", masks: ["spark-count", "smoke-boundary", "flare", "unlit-control"], assets: [],
  variants: [65536, 131072, 262144, 524288, 1000000].map(sparks => ({sparks})),
  stochasticSeeds: Array.from({length:16}, (_,i) => 1414 + i)
};

export function sampleFrame(index, options = {}) {
  const base = frameInfo(index, options, { position: [0,2,8], target: [0,2,0], fov: 48 });
  const burst = index >= 60 && index < 180 && base.recipe !== "isolation";
  const source = [Math.min(2.8, (index-120)*2.8/60), 2.12, 0];
  return { ...base, burst, source, light: burst ? 15+3*Math.cos(index/4) : 0,
    heat: burst ? 0.035*(1+0.3*Math.sin(base.time*12)) : 0, stopped: index>=180,
    hidden: Math.abs(source[0]) < 0.73 && !base.historyReset && base.loop === "continuous" };
}

function planeAt(buffer, k, x,y,z,w,h, launches) {
  // The primitive is an XZ plane, reorient its normal to +Z.
  pose(buffer,k,x,y,z,w,1,h);
  const o = k*16;
  buffer[o+5] = 0; buffer[o+6] = 1;
  buffer[o+9] = -h; buffer[o+10] = 0;
  launches?.push(k);
}

export function buildScene(options = {}) {
  const n = options.sparks ?? 65536;
  if (!fixture.variants.some(v => v.sparks === n)) throw new RangeError("unknown B07 capacity");
  const rng = pcg32(options.seed);
  const sparks = batch("sparks", n, "#ffb439", { unlit:true, shadow:false, shape:"plane" });
  const smoke = batch("smoke",4096,"#9999ad",{unlit:true,shadow:false,shape:"plane",opacity:0.032});
  const ribbons = batch("ribbons",64*16,"#ffc968",{unlit:true,shadow:false,shape:"plane"});
  const flare = batch("flare",1,"#ffffdd",{unlit:true,shadow:false,shape:"sphere"});
  const wall = box("occluder", "#25313d", [0,2,1.1], [1.3,4,0.1]);
  const floor = box("stage", "#161621", [0,-0.1,0], [12,0.2,12]);
  const unlit = box("control", "#777777", [3.65,1,0], [0.5,0.5,0.5], {unlit:true,shadow:false});
  const initial = new Float32Array((n + smoke.count + 64)*4);
  for (let i=0; i<initial.length; i+=4) {
    const angle = rng()*Math.PI*2, speed = 0.45 + rng()*2.75;
    initial[i] = Math.cos(angle)*speed;
    initial[i+1] = rng()*4+0.3;
    initial[i+2] = Math.sin(angle)*speed;
    initial[i+3] = rng();
  }
  // A particle's stable ID is its index in the immutable launch buffer. Evaluate
  // absolute times so rewind and scrubbing never accumulate integration error.
  function update(index) {
    const state = sampleFrame(index,options);
    const [x,y,z] = state.source;
    const time = Math.min(state.time,3);
    const speed = state.burst ? 1.2 : 0.5;
    const launches = index === 0 && options.captureMasks ? [] : null;
    for (let i=0;i<n;i++) {
      const off=i*4, t=(initial[off+3]+time)%1;
      const px=x+initial[off]*t*speed;
      planeAt(sparks.matrices,i,px+state.heat*Math.sin(21*t+index/5),y+initial[off+1]*t-4.905*t*t,
        z+initial[off+2]*t*speed,0.008,0.016+0.02*t,launches);
    }
    if (launches) state.spawnIds = launches;
    for (let i=0;i<smoke.count;i++) {
      const off=(i+n)*4, t=(initial[off+3]+time/2)%1;
      const d=0.045+0.25*t;
      planeAt(smoke.matrices,i,x+initial[off]*t*0.35+state.heat*Math.sin(17*t+index/4),
        y+t*2.6,z+initial[off+2]*t*0.35,d,d);
    }
    for(let i=0;i<64;i++) {
      const k=(i+n+4096)*4;
      for(let segment=0;segment<16;segment++) {
        const t=(initial[k+3]+time)%1-segment*0.012;
        planeAt(ribbons.matrices,i*16+segment,x+initial[k]*t*0.8,y+initial[k+1]*t-4*t*t,
          z+initial[k+2]*t*0.8,0.045,0.06-segment*0.002);
      }
    }
    pose(flare.matrices,0,x,y,z,0.35);
    flare.visible=state.burst;
    if (state.stopped) {
      sparks.visible = smoke.visible = ribbons.visible = false;
    } else {
      sparks.visible = smoke.visible = ribbons.visible = true;
    }
    return state;
  }
  const objectIds = projectedIds(fixture, {
    "spark-count": ["sparks"], "smoke-boundary": ["smoke"], flare: ["flare"], "unlit-control": ["control"]
  });
  return { objectIds, masks:fixture.masks, assets: [], batches: [wall,floor,unlit,sparks,smoke,ribbons,flare], burst:true,
    ambient:0.15,intensity:0.36,background:"#070812",light:[-2,6,3],extent:7,depth:30,
    update, controls(state) {
      const eye=state.camera.position;
      const s=(1.15-eye[2])/(state.source[2]-eye[2]);
      const hitX=eye[0]+s*(state.source[0]-eye[0]), hitY=eye[1]+s*(state.source[1]-eye[1]);
      return { sparkIds: state.stopped ? [] : [[0,n-1]], smokeCount: state.stopped ? 0 : smoke.count,
        ribbons: state.stopped ? 0 : 64, flareOccluded: s>0 && s<1 && Math.abs(hitX)<=0.65 && hitY>=0 && hitY<=4,
        allocatedBytes:initial.byteLength+sparks.matrices.byteLength+smoke.matrices.byteLength+ribbons.matrices.byteLength };
    } };
}

export function measureGates(o) {
  const seen=new Set(), expected=new Set(list(o.expectedIds,"expected IDs"));
  let mismatch=0;
  for(const id of list(o.spawnIds,"spawn IDs")) {
    if (!Number.isSafeInteger(id) || id<0 || !expected.has(id) || seen.has(id)) mismatch++;
    seen.add(id);
  }
  for(const id of expected) if (!seen.has(id)) mismatch++;
  const coverage=compare(o.smokeCoverage,o.referenceCoverage,"smoke coverage",(n,d)=>{
    if (number(n,"coverage")>1 || !number(d,"reference") || d>1) throw new RangeError("coverage outside range");
    return Math.abs(n/d-1);
  });
  const frames=list(o.frames,"frames");
  if(frames.length!==240 || frames.some((f,i)=> f.index!==i || typeof f.complete!=="boolean"))
    throw new Error("all 240 frame records are required");
  const samples=list(o.retainedBytes,"post-disposal bytes");
  if(samples.length<101) throw new Error("baseline and 100 stop cycles are required");
  for(const b of samples) number(b,"post-disposal bytes");
  return { spawnIdErrors:mismatch, coverageError:Math.max(...coverage),
    partialFrames:frames.filter(f=>!f.complete).length,
    clippedWallFlare:frames.reduce((n,f)=>n+number(f.leakedFlarePixels,"flare leak"),0),
    unboundedGrowth:Math.max(0,Math.max(...samples.slice(-10))-samples[0]) };
}

const paired = loaders(buildScene);
export const { loadReference } = paired;
function traced(load) {
  return async (options = {}) => {
    const scene = await load(options);
    if (!options.captureMasks) return scene;
    let state;
    return {
      ...scene,
      frame(index) { return state = scene.frame(index); },
      async capture() {
        const result = await scene.capture();
        if (state.index === 0) return { ...result, telemetry: { spawnIds: state.spawnIds } };
        if (state.index === 239) return { ...result, telemetry: { retainedBytes: await measureStops(load, options) } };
        return result;
      }
    };
  };
}
export const loadAura = traced(paired.loadAura);
export const loadComparator = traced(paired.loadComparator);
export async function loadPair(options = {}) {
  const aura = await loadAura({ ...options, ...options.auraOptionsForPair });
  try {
    const comparator = await loadComparator({ ...options, ...options.comparatorOptionsForPair });
    return { aura, comparator, dispose() { try { aura.dispose(); } finally { comparator.dispose(); } } };
  } catch (error) { aura.dispose(); throw error; }
}
