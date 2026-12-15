import { projectedIds, batch, box, compare, distance, frameInfo, list, loaders, number, pose } from "./paired.mjs";
import { channels, bustBytes } from "./bust.mjs";

const angler = {
  key: "angler", partition:partitionFeet, path: "apps/showcase-tidebound/assets/meshy/tbMeshyAngler.glb",
  sha256: "0c58409eac4bec9b754c9dca80fd8647dfce53c491c25dad387afe68ed2e3b91",
  license: "CC0-1.0", transform: "Native upright, uniform scale 0.36", animations: ["Walk", "Run", "Idle"]
};
const bust = {
  key: "bust", path: "generated/B06/calibration.glb", generate: bustBytes,
  sha256: "d79e342914efdd8086095ea094708528275d85db4b1e8c2749a39cdb5d7ec516",
  license: "CC0-1.0 original calibration geometry", transform: "Y-up, meters", animations: ["Calibrate"]
};

export const fixture = {
  id: "B06", masks: ["ear-transmission","eyes","hair-edge","cloth","planted-foot","shadow"],
  assets: [angler,bust], shutter:0.5, speedPixelsPerFrame:20, clips:["Walk","Idle","Calibrate"],
  joints:80, influences:8, morphTargets:12
};

export function sampleFrame(index,options={}) {
  const base=frameInfo(index,options,{position:[0,0.35,1.4],target:[0,0.35,0],fov:32});
  const u=Math.min(1,index/60), stride=u*(2-u);
  const stopped=base.recipe==="isolation" || index>=60;
  return {...base, clip:stopped?"Idle":"Walk", crossfadeSeconds:0.25,
    position:[-0.29,0,stopped?0:-0.31*(1-stride)], pose:channels(index),
    panels:[
      {position:[-2,3,2],width:2,height:1,intensity:1000},
      {position:[2,2,1],width:2,height:1,intensity:250},
      {position:[0,2,-2],width:0.25,height:2,intensity:1000}
    ]};
}

export function buildScene(options={}) {
  const shadowPass = options.b06ShadowPass;
  if (shadowPass !== undefined && (options.captureMasks !== true || !["lit", "no-casters"].includes(shadowPass))) {
    throw new Error("B06 paired shadow capture requires an explicit visual replay");
  }
  const actors=[
    { key:"angler",scale:0.36,position:[-0.29,0,0],clip:"Walk" },
    { key:"bust",scale:1,position:[0.25,0,0],clip:"Calibrate" }
  ];
  for (const actor of actors) actor.castShadow = shadowPass !== "no-casters";
  const floor=box("floor","#4a4740",[0,-0.025,0],[4,0.05,4]);
  // Velocity target traverses 20 display pixels per frame at camera depth 1.4 m.
  const target=batch("shutter",1,"#fffdf9",{unlit:true,shadow:false});
  function update(index) {
    const state=sampleFrame(index,options);
    actors[0].position=state.position; actors[0].clip=state.clip;
    const unit=2*1.4*Math.tan(16*Math.PI/180)/state.height;
    const yaw = Math.atan2(state.camera.position[0], state.camera.position[2]);
    const x=((index*20+state.width/2)%state.width)-state.width/2;
    pose(target.matrices,0,x*unit*Math.cos(yaw),0.695,-x*unit*Math.sin(yaw),2*unit,8*unit,0.002,yaw);
    return state;
  }
  function controls(state) {
    // Analytic LBS positions for the centers of mass. Eight actual rotations,
    // independent of either animation mixer, rather than sampling the draw.
    const weights=[0.23,0.19,0.15,0.13,0.12,0.08,0.06,0.04];
    const rotate=(x,y,z)=>{
      let rx=0,rz=0;
      weights.forEach((w,i)=>{
        const a=state.pose.yaw*(1+(i-3.5)*0.009);
        rx+=w*(x*Math.cos(a)+z*Math.sin(a));
        rz+=w*(z*Math.cos(a)-x*Math.sin(a));
      });
      return [rx+0.25,y,rz];
    };
    return { landmarks:[rotate(-0.05,0.49,0.106),rotate(0.05,0.49,0.106),
      rotate(-0.13,0.46,0),rotate(0.13,0.46,0)], planted:state.index>=75, expectedBlurPx:10 };
  }
  const sides = prefix => [prefix + "-1", prefix + "1"];
  const cards = prefix => Array.from({length:17}, (_,i) => prefix + (i-8));
  const bustParts = parts => parts.map(part => "bust#material:" + part);
  const objectIds = projectedIds(fixture, {
    "ear-transmission": bustParts(sides("ear")),
    eyes: bustParts([...sides("eye"), ...sides("iris")]),
    "hair-edge": bustParts(cards("hair")),
    ...(options.captureMasks === true ? {"planted-foot":["angler#material:Feet"]} : {}),
    // This is a receiver ID until measureShadowPair resolves the two captures.
    ...(shadowPass ? { shadow: ["floor"] } : {}),
    cloth: bustParts(["weave","collar",...cards("thread")])
  });
  return { objectIds, masks:fixture.masks, assets:fixture.assets,batches:[floor,target],actors,update,controls,
    light:[-2,3,2],ambient:0.18,intensity:1,background:"#454545",extent:1.4,depth:10 };
}

export function measureKinematics(o) {
  const landmarkErrorPx = Math.max(...compare(o.landmarks,o.referenceLandmarks,"landmark",(a,b)=>distance(a,b,2)));
  const footSlideCm = Math.max(...list(o.plantedIntervals,"foot").map(interval=>{
    if(list(interval,"pose").length<2)throw new Error("missing planted motion");
    return Math.max(...interval.map(point=>distance(point,interval[0],3)*100));
  }));
  const blurErrorFrom10Px=Math.abs(number(o.blurWidthPx,"blur width")-10);
  return { landmarkErrorPx,footSlideCm,blurErrorFrom10Px };
}

export function measureGates(o) {
  const {landmarkErrorPx,footSlideCm,blurErrorFrom10Px}=measureKinematics(o);
  const angles=compare(o.normals,o.referenceNormals,"normal",(a,b)=>{
    distance(a,b,3);
    const mag=Math.hypot(...a)*Math.hypot(...b);
    if(mag===0)throw new Error("zero length normal");
    const dot=(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])/mag;
    return Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI;
  }).sort((a,b)=>a-b);
  const normalP95Deg=angles[Math.ceil(0.95*angles.length)-1];
  return { landmarkErrorPx,footSlideCm,normalP95Deg,blurErrorFrom10Px };
}

export const {loadAura,loadComparator,loadReference,loadPair}=loaders(buildScene);

// Only for visual captures of the hash-checked angler GLB. Partition the same
// triangle list by majority aggregate skin weight. All vertex streams, rig,
// animation, textures and material parameters are shared unchanged.
function partitionFeet(bytes) {
  const data = new Uint8Array(bytes);
  const header = new DataView(data.buffer);
  const end = 20 + header.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(data.subarray(20, end)));
  const primitive = gltf.meshes[0].primitives[0];
  const binary = data.slice(end);
  function stream(id, Type, size) {
    const accessor = gltf.accessors[id];
    return new Type(binary.buffer, 8 + gltf.bufferViews[accessor.bufferView].byteOffset, accessor.count * size);
  }
  const joints = stream(primitive.attributes.JOINTS_0, Uint8Array, 4);
  const weights = stream(primitive.attributes.WEIGHTS_0, Float32Array, 4);
  const indices = stream(primitive.indices, Uint16Array, 1);
  const feet = gltf.skins[0].joints.map(i => /^(Left|Right)(Foot|ToeBase)$/.test(gltf.nodes[i].name));
  const body = [], foot = [];
  for (let i = 0; i < indices.length; i += 3) {
    let weight = 0;
    for (let v = i; v < i + 3; v++) {
      const base = indices[v] * 4;
      for (let k = base; k < base + 4; k++) if (feet[joints[k]]) weight += weights[k];
    }
    (weight > 1.5 ? foot : body).push(indices[i], indices[i+1], indices[i+2]);
  }
  if (!foot.length || !body.length) throw new Error("Empty B06 skin partition");
  indices.set(body);
  indices.set(foot, body.length);
  const original = gltf.accessors[primitive.indices];
  original.count = body.length;
  const footIndices = gltf.accessors.push({...original, byteOffset: body.length * 2, count: foot.length}) - 1;
  const material = gltf.materials.push({...gltf.materials[primitive.material], name:"Feet"}) - 1;
  gltf.meshes[0].primitives.push({...primitive, indices:footIndices, material});
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const padded = Math.ceil(json.length / 4) * 4;
  const output = new Uint8Array(20 + padded + binary.length);
  output.set(data.subarray(0,20));
  const view = new DataView(output.buffer);
  view.setUint32(8,output.length,true);
  view.setUint32(12,padded,true);
  output.fill(32,20,20+padded);
  output.set(json,20);
  output.set(binary,20+padded);
  return output;
}

// Each isolated arm measures its own actor shadows in scene-linear RGB. Floor
// pixels are candidates only. Geometry, animation and camera must stay fixed.
export function measureShadowPair(lit, unshadowed) {
  const { width, height, arm, backend, camera, frame } = lit;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
      !Number.isInteger(frame) || frame < 0 || frame >= 240 || !camera ||
      !["aura", "three"].includes(arm) || !["webgl2", "webgpu"].includes(backend) ||
      lit.b06ShadowPass !== "lit" || unshadowed.b06ShadowPass !== "no-casters" ||
      JSON.stringify(camera) !== JSON.stringify(unshadowed.camera) ||
      ["frame","width","height","arm","backend"].some(k => lit[k] !== unshadowed[k])) {
    throw new Error("Mismatched B06 shadow captures");
  }
  const size = width * height;
  for (const sample of [lit, unshadowed]) {
    if (!(sample.ids instanceof Uint32Array) || sample.ids.length !== size ||
        !(sample.radiance instanceof Float32Array) || sample.radiance.length !== 3*size) {
      throw new Error("Invalid B06 shadow attachments");
    }
  }
  const receiver = fixture.masks.indexOf("shadow") + 1;
  const ids = lit.ids.slice(), integratedLossRGB = [0,0,0];
  let shadowPixels = 0, receiverPixels = 0;
  for (let i=0; i<size; i++) {
    if (ids[i] !== unshadowed.ids[i] || ids[i] > receiver) throw new Error("B06 shadow geometry changed");
    if (ids[i] !== receiver) continue;
    receiverPixels++;
    let shadowed = false;
    for (let c=0; c<3; c++) {
      const k = 3*i+c;
      const loss = unshadowed.radiance[k] - lit.radiance[k];
      if (!Number.isFinite(loss) || loss < 0) throw new Error("Invalid B06 shadow radiance");
      if (loss > 0) shadowed = true;
      integratedLossRGB[c] += loss;
    }
    if (shadowed) shadowPixels++;
    else ids[i] = 0;
  }
  if (!shadowPixels || shadowPixels === receiverPixels) throw new Error("Missing B06 shadow or unoccluded floor control");
  return { ids, shadowPixels, receiverPixels, integratedLossRGB };
}
