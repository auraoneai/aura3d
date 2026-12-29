// Daylit metrology lab. Saffron castings, dark graphite milling table, parallax cleanroom glazing,
// machined anodized mullions with zero bloom bleed, live flexing robotic umbilical dress-pack,
// and Aura3D 6.4.1 VSM shadows, Heitz LTC LED panel area light, hexTile epoxy floor, wearLayer patina,
// neuralPBR machined billet, blueprintWireframe CAD datum mat, and 3D GPU MSDF gantry signage.
import {audio, camera, effects, environments, geometry, group, instances, lights, material, model, primitives, scene, shadows, text,
  type AuraNodeInput, type AuraVec3} from '@aura3d/engine';
import {bakeBevelledBoxes, mergeBevelledBoxes} from '../../showcase-port-shared/bevelledBoxes';
import {assets} from './aura-assets';
import {above, home, mix, solve, type Point, pickDefault, dropDefault} from './kinematics';
import {
  createBlueprintDatumMaterial,
  createCleanroomPartitionMaterial,
  createCorrugatedConduitMaterial,
  createGpuSignageMaterial,
  createMachinedNeuralPbrMaterial
} from './shaders';
import {UMBILICAL_BASE_GLAND, UmbilicalHarnessSolver} from './umbilical';

export const cameraTarget:Point=[.05,.35,.10];
export const fov=33;
export function cameraEye(aspect:number):Point {
  const distance=Math.max(2.60,2.56/Math.max(.5,aspect));
  return [cameraTarget[0]+distance*.20,cameraTarget[1]+distance*.36,cameraTarget[2]+distance*.91];
}
export function createWorkcellVsm() {
  return shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name:'Workcell virtual shadow maps',
    sunDirection:[-2.2,3.8,2.6],
    levels:6,
    level0ExtentMeters:6,
    poolProfile:'desktop',
    bias:0.0012,
    normalBias:0.012,
    pcfRadius:1.4,
    intensity:0.26
  });
}
export function createWorkcellAcoustics() {
  return audio.acoustics({
    rayCount:128,
    maxBounces:4,
    listenerRadiusMeters:1.35,
    earlySplitSeconds:0.10,
    walls:[
      {id:'epoxy-floor',center:[0,-0.81,0],normal:[0,1,0],widthMeters:12,heightMeters:10,material:'concrete'},
      {id:'cleanroom-glass',center:[0,0.85,-1.55],normal:[0,0,1],widthMeters:8,heightMeters:3.2,material:'glass'},
      {id:'bay-wall-left',center:[-5.5,0.85,0],normal:[1,0,0],widthMeters:10,heightMeters:3.2,material:'concrete'},
      {id:'bay-wall-right',center:[5.5,0.85,0],normal:[-1,0,0],widthMeters:10,heightMeters:3.2,material:'concrete'},
      {id:'bay-ceiling',center:[0,3.4,0],normal:[0,-1,0],widthMeters:12,heightMeters:10,material:'metal'}
    ]
  });
}
const enamel=material.pbr({color:'#c6d6d6',roughness:.46,metalness:.26,envMapIntensity:.75});
// Aura3D 6.4.1 stochastic hex-tiling anti-repeating factory epoxy concrete floor micro-detail.
const epoxyFloor=material.hexTile(undefined,{
  scale:14,
  blend:0.36,
  rotation:true,
  histogramPreserve:true,
  seed:401,
  baseColor:'#8ea2a4',
  roughness:0.58,
  metallic:0.08
});
// The fixture plate is fly-cut steel; SSR reads per-pixel roughness so the plate gives a
// soft satin reflection of the robot, umbilical harness, fixtures and stack light.
const plate=material.turnedMetal({color:'#7a9094',roughness:.28,metalness:.66,anisotropy:.45,envMapIntensity:.92});
const steel=material.brushedMetal({color:'#7f9397',roughness:.34,metalness:.80,anisotropy:.55,envMapIntensity:.82});
// Machined dark-anodized brushed steel mullions: crisp metallic grain, zero bloom blowout.
const mullionSteel=material.brushedMetal({
  color:'#3b4a50',
  roughness:.38,
  metalness:.84,
  anisotropy:.58,
  envMapIntensity:.58,
  normal:material.proceduralTextures.brushedMetal({scale:42,strength:.30,contrast:.56,direction:[0,1,0]})
});
// Cast frames and fixture paint: baked industrial powder-coat orange-peel under satin clearcoat.
const frame=material.powderCoat({color:'#293e43',roughness:.42,metalness:.38,clearcoat:.55,clearcoatRoughness:.16,envMapIntensity:.88});
// Aura3D 6.4.1 wearLayer subtle industrial oil-patina & fixture scuffing on workcell bed & pallet bases.
const wornBedFrame=material.wearLayer(frame,{
  kind:'oil-grime',
  amount:0.30,
  seed:117,
  scale:3.6,
  baseColor:'#293e43',
  color:'#171e20',
  baseRoughness:0.44,
  baseMetallic:0.38
});
const scuffedFixtureBase=material.wearLayer(frame,{
  kind:'scuff',
  amount:0.26,
  seed:239,
  scale:5.2,
  baseColor:'#293e43',
  color:'#6f8589',
  baseRoughness:0.46,
  baseMetallic:0.42
});
const slot=material.pbr({color:'#193337',roughness:.65,metalness:.12});
const teal=material.pbr({color:'#26ada1',roughness:.3,metalness:.2,clearcoat:.8,clearcoatRoughness:.08});
const ink=material.pbr({color:'#f0b854',roughness:.34,metalness:.18,clearcoat:.8,clearcoatRoughness:.08});
const pathMat=material.pbr({color:'#50ebca',emissive:'#29b894',emissiveIntensity:2.05,roughness:.41});
const safety=(color:string,intensity:number)=>material.pbr({color:'#1a1f20',emissive:color,emissiveIntensity:intensity,roughness:.25});
const conduitJointMat=material.powderCoat({
  color:'#14181b',
  roughness:.42,
  metalness:.14,
  clearcoat:.28,
  clearcoatRoughness:.24,
  normal:material.proceduralTextures.rubber({scale:28,strength:.26,contrast:.54}),
  envMapIntensity:.62
});
// The robot GLBs: clearcoated powder coat and enclosures, polished stainless joints.
const robotMaterials=[
  {target:['Ceramic ivory powder coat','Signal orange cast enclosure'],clearcoat:.85,clearcoatRoughness:.09,envMapIntensity:1.12},
  {target:'Machined stainless steel',roughness:.20,envMapIntensity:1.25},
  {target:'Graphite anodized alloy',roughness:.30,envMapIntensity:1.08}
];
function box(name:string,position:Point,size:Point,mat=frame) {
  return primitives.box({name,position,size,material:mat,receiveShadow:true,castShadow:true});
}
const mut=(id:string)=>({id,mutable:true});
const joints=['j1','j2','j3','j4','j5','j6'] as const;
export {joints};
export function rotation(i:number,angle:number):Point {return i===0 || i===3 || i===5 ? [0,angle,0] : [0,0,angle];}
function robot() {
  const pose=solve(home)!;
  const offsets=[.12,.19,.55,.42,.09,.08];
  function mesh(key:keyof Omit<typeof assets,'studio'>) {
    return model(assets[key],{name:'Relay '+key,scaleMode:'world',castShadow:true,receiveShadow:true,materialOverrides:robotMaterials});
  }
  let children:AuraNodeInput[]=(['jawL','jawR'] as const).map((key,i)=>
    group(key,[mesh(key)],{position:[(i?-1:1)*.047,.07,0]}).runtime(mut(key)));
  for(let i=5;i>=0;i--) {
    const key=joints[i];
    children=[group(key,[mesh(key),...children],{position:[0,offsets[i],0],rotation:rotation(i,pose[i])}).runtime(mut(key))];
  }
  return group('Relay six-axis manipulator',[mesh('base'),...children]);
}
// Machined parts have broken edges. Wide enough to read from the camera; thin plates get as much as they can hold.
const machinedEdge={width:.007,segments:2,minWidth:.001};
const frameEdge={width:.014,segments:2,minWidth:.003};
const single=(name:string,position:Point,size:Point,mat=frame)=>geometry.custom(bakeBevelledBoxes([{size}],machinedEdge),
  {name,position,material:mat,receiveShadow:true,castShadow:true});
function nest(id:string,p:Point) {
  const mat=id==='pick'?teal:ink;
  return group(id,mergeBevelledBoxes([
    box('Fixture base',[0,.018,0],[.18,.036,.18],scuffedFixtureBase),
    box('Machined top',[0,.046,0],[.148,.020,.148],steel),
    box('Datum insert',[0,.059,0],[.082,.006,.09],slot),
    ...[-1,1].map(x=>box('Position strip',[x*.063,.057,0],[.01,.004,.096],mat)),
    box('Station marker',[0,.026,.091],[.125,.010,.002],mat)
  ],machinedEdge),{position:[p[0],0,p[2]]}).runtime(mut(id));
}
function buildGantryTelemetrySignage() {
  // Aura3D 6.4.1 1-draw GPU MSDF signage (`text.gpu`) mounted forward-facing (+Z) on the gantry header.
  const titleText=text.gpu({
    content:'CELL 01  RELAY-R6',
    backend:'msdf',
    size:0.088,
    color:'#d8f6f0',
    outlineColor:'#0d2026',
    outlineWidth:0.08,
    align:'center',
    tabular:true,
    name:'Workcell gantry telemetry title'
  });
  const titleGeo=geometry.define({
    positions:titleText.layout.positions,
    normals:titleText.layout.normals,
    uvs:titleText.layout.uvs,
    indices:titleText.layout.indices
  });
  const titleMat=createGpuSignageMaterial([0.82,0.96,0.93],[0.04,0.10,0.12],0.08);
  const halfW=titleText.layout.width*0.5;
  return group('Workcell gantry signage',[
    box('Gantry signage backing plate',[0,0,-0.014],[Math.max(1.18,titleText.layout.width+0.18),0.155,0.022],mullionSteel),
    box('Gantry signage bezel top',[0,0.082,-0.008],[Math.max(1.20,titleText.layout.width+0.20),0.012,0.028],teal),
    geometry.custom(titleGeo,{
      name:'Workcell gantry MSDF text',
      position:[-halfW,-0.036,0.002],
      material:titleMat,
      castShadow:false,
      receiveShadow:false
    })
  ],{position:[0,1.58,-1.465]});
}
export const pathPoints=(p:Point,d:Point)=>{
  const u=above(p),v=above(d);
  return [[p,u,6],[u,v,17],[v,d,6]].flatMap(entry=>{
    const [a,b,n]=entry as [Point,Point,number];
    return Array.from({length:n},(_,i)=>mix(a,b,i/n));
  }).concat([d]);
};
export function buildWorkcell(eye:Point, vsmNode = createWorkcellVsm()) {
  const cleanroomGlass=createCleanroomPartitionMaterial();
  const machinedNeuralMat=createMachinedNeuralPbrMaterial();
  const blueprintDatumMat=createBlueprintDatumMaterial();
  const initialUmbilical=new UmbilicalHarnessSolver(solve(home)!);
  const world=scene().background('#92a8ac').camera(camera.perspective({position:eye,target:cameraTarget,fov,near:.03,far:35}))
    .add(environments.hdri({name:'Workshop daylight',texture:assets.studio,intensity:.78,rotation:.76,background:false}))
    .add(lights.key({name:'High left softbox',position:[-2.2,3.8,2.6],target:[0,.35,0],intensity:1.95,color:'#fff2de',
      shadow:{filter:'pcss',lightSize:.35,softness:1.4,bias:.0015,contactHardening:true}}))
    .add(lights.directional({name:'Window rim',position:[1.7,2,-2],target:[0,.5,0],color:'#b7f4ee',intensity:1.55}))
    // Aura3D 6.4.1 analytic Heitz LTC overhead industrial LED panel area light.
    .add(lights.area({
      name:'Overhead industrial LED panel',
      shape:'rect',
      position:[0.35,2.25,0.95],
      direction:[-0.14,-0.86,-0.48],
      up:[0,0,-1],
      size:[2.35,0.72],
      intensity:1.48,
      color:'#ecf5f5',
      twoSided:false
    }))
    .add(vsmNode)
    .add(box('Architectural floor',[0,-.86,0],[14,.1,12],epoxyFloor))
    .add(box('Back wall',[0,1.7,-2.35],[10,5,.12],enamel))
    .add(single('Machined fixture plate',[0,-.013,.1],[2.70,.026,1.83],plate))
    // Aura3D 6.4.1 blueprintWireframe CAD metrology datum grid flush on the fixture plate (toggleable via B key).
    .add(primitives.plane({
      name:'CAD blueprint metrology datum mat',
      position:[0,.0035,.10],
      size:[2.50,1.62],
      material:blueprintDatumMat,
      castShadow:false,
      receiveShadow:false
    }).runtime(mut('cad-blueprint-mat')))
    .add(single('Front edge extrusion',[0,-.07,1.027],[2.72,.028,.022],steel));
  const cellFrame:AuraNodeInput[]=[
    box('Ribbed bed casting',[0,-.115,.10],[2.72,.21,1.85],wornBedFrame),
    box('Lower cabinet',[0,-.50,.1],[2.57,.62,1.72],enamel)
  ];
  for(const x of [-.87,0,.87]) {
    cellFrame.push(box('Cabinet divider',[x-.42,-.49,.967],[.012,.56,.014],frame));
    cellFrame.push(box('Recessed drawer pull',[x,-.31,.975],[.32,.027,.025],slot));
  }
  // The grooves stop where the plate's rounded ends begin.
  world.add(instances.box({name:'T-slot grooves',size:[2.685,.003,.008],
    transforms:Array.from({length:17},(_,i)=>({position:[0,.001,-.72+i*.1] as AuraVec3})),material:slot}));
  world.add(instances.cylinder({name:'Fixture fasteners',size:[.016,.004,.016],material:frame,
    transforms:Array.from({length:54},(_,i)=>({position:[-1.2+(i%9)*.30,.002,-.56+Math.floor(i/9)*.30] as AuraVec3}))}));
  // Machined anodized brushed steel mullions (zero bloom bleed) framing the parallax depth-mapped cleanroom bays.
  for (const x of [-2.7,-1.35,0,1.35,2.7]) {
    cellFrame.push(box('Anodized mullion',[x,.9,-1.52],[.048,2.7,.082],mullionSteel));
    world.add(primitives.box({
      name:'Glazed lab screen',
      position:[x+.68,.81,-1.56],
      size:[1.30,1.48,.025],
      material:cleanroomGlass,
      receiveShadow:false,
      castShadow:false
    }));
    cellFrame.push(box('Glazing sill',[x+.68,.06,-1.52],[1.34,.045,.07],frame));
    cellFrame.push(box('Glazing header',[x+.68,1.57,-1.52],[1.34,.06,.07],frame));
    world.add(box('Clerestory light',[x+.68,1.65,-1.70],[1.18,.035,.06],material.pbr({color:'#eaf2ee',emissive:'#cfe8e0',emissiveIntensity:1.42})));
  }
  // Safety: a stack light on the rear-left bed corner (green = running) and light-curtain posts at the front.
  const stack:[string,number][]=[['#22ff66',4.2],['#ffb02e',.25],['#ff3b2f',.2]];
  world.add(primitives.cylinder({name:'Stack light mast',position:[-1.24,.16,-.72],size:[.028,.32,.028],material:frame,castShadow:true}));
  stack.forEach(([color,intensity],i)=>world.add(primitives.cylinder({name:'Stack light lens',position:[-1.24,.36+i*.07,-.72],
    size:[.07,.06,.07],material:safety(color,intensity),castShadow:false})));
  for(const x of [-1.3,1.3]) {
    cellFrame.push(box('Light curtain post',[x,.2,.99],[.05,.42,.05],frame));
    world.add(box('Light curtain emitter',[x-Math.sign(x)*.027,.2,.99],[.006,.36,.022],safety('#ff4a1c',2.4)));
  }
  world.addMany(mergeBevelledBoxes(cellFrame,frameEdge));
  world.add(robot()).add(nest('pick',pickDefault)).add(nest('drop',dropDefault));
  // Live multi-segment flexible robotic umbilical cable harness (corrugated EPDM conduit + knuckle joints + clamps).
  world.add(primitives.cylinder({
    name:'Umbilical base bulkhead flange',
    position:[UMBILICAL_BASE_GLAND[0],.014,UMBILICAL_BASE_GLAND[2]],
    size:[.056,.028,.056],
    material:mullionSteel,
    castShadow:true,
    receiveShadow:true
  }));
  world.add(instances.cylinder({
    name:'Robotic umbilical conduit',
    size:[1,1,1],
    params:{radialSegments:14},
    material:createCorrugatedConduitMaterial(),
    transforms:initialUmbilical.initialSegmentTransforms(),
    castShadow:true,
    receiveShadow:true,
    frustumCulled:false
  }).runtime(mut('umbilical-segments')));
  world.add(instances.sphere({
    name:'Robotic umbilical knuckles',
    size:1,
    params:{widthSegments:10,heightSegments:8},
    material:conduitJointMat,
    transforms:initialUmbilical.initialJointTransforms(),
    castShadow:true,
    receiveShadow:true,
    frustumCulled:false
  }).runtime(mut('umbilical-joints')));
  world.add(instances.cylinder({
    name:'Robotic umbilical saddle clamps',
    size:[1,1,1],
    params:{radialSegments:16},
    material:mullionSteel,
    transforms:initialUmbilical.initialClampTransforms(),
    castShadow:true,
    receiveShadow:true,
    frustumCulled:false
  }).runtime(mut('umbilical-clamps')));
  world.add(buildGantryTelemetrySignage());
  world.add(single('Calibration datum billet',[0.98,0.032,-0.52],[0.18,0.064,0.14],machinedNeuralMat));
  world.add(group('Machined transfer blank',[
    single('Aluminum body',[0,0,0],[.048,.066,.067],machinedNeuralMat),
    single('Amber crown',[0,.027,0],[.050,.010,.069],ink),
    box('Datum bore',[0,.0335,0],[.018,.002,.020],slot)
  ],{position:pickDefault}).runtime(mut('part')));
  pathPoints(pickDefault,dropDefault).forEach((position,i)=>world.add(primitives.sphere({
    name:'Programmed trajectory',position,size:.012,material:pathMat}).runtime(mut('path-'+i))));
  return world
    .add(effects.contactShadows({length:.2,thickness:.05,steps:12,intensity:1}))
    .add(effects.ambientOcclusion({name:'Fixture and joint occlusion',intensity:1.85,radius:.4,density:.85,falloff:.7}))
    .add(effects.bloom({name:'Safety and path light bloom',intensity:.48,threshold:1.58,knee:.24,scatter:.56,antiBlowout:true}))
    .add(effects.colorGrade({name:'Clean industrial grade',contrast:1.15,saturation:1.08,vibrance:.15,temperature:-.03}))
    .add(effects.screenSpaceReflections({name:'Satin plate reflections',intensity:.58,maxDistance:4.5,thickness:.12}))
    .add(effects.vignette({intensity:.24,smoothness:2}))
    .add(effects.antiAlias({mode:'fxaa'}));
}
