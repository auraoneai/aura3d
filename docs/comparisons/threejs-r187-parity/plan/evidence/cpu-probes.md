# CPU reproduction listings

These source diagnostics use internal imports at `d36f6811b322c669fd67d93dc7dd418044f154ea`. Run from that checkout with its workspace dependencies and a Node version with Zstd support. Save each TypeScript listing at the repository root as a temporary .mts and use `TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx NAME.mts`. Run shell listings directly from that root. Absolute checkout prefixes have been normalized. Outputs omit incidental Node deprecation warnings and stack traces. These probes leave public package and pixel acceptance open.

## 86.probe.ts

```ts
import {material} from "./packages/engine/src/agent-api/nodes/material.ts"
import {scene, sceneUsesStudioGlass} from "./packages/engine/src/agent-api/nodes/scene.ts"
import {primitives} from "./packages/engine/src/agent-api/nodes/primitives.ts"
import {resolveQrFlags,qrFlagsWithStudioGlass} from "./packages/engine/src/contracts/flags.ts"
import {withColdStartLook} from "./packages/engine/src/agent-api/looks/coldStartLook.ts"
import {compositeMetallicRoughnessPixels} from "./packages/engine/src/agent-api/compiler/textures.ts"
import {modelRenderStateOverrides} from "./packages/engine/src/agent-api/compiler/modelRenderState.ts"
import {createProductionPrimitiveMaterial} from "./packages/engine/src/agent-api/compiler/primitives.ts"
for (const key of ['physical','glass','studioGlass']) {
const spec=material[key]({transmission:1,thickness:1.2,ior:1.5,dispersion:8});
const s=scene().add(primitives.sphere({material:spec})).toJSON()
const c=withColdStartLook(s)
const flags=(snap)=>qrFlagsWithStudioGlass(resolveQrFlags({}),sceneUsesStudioGlass(snap.nodes)).on('A3D_QR_MATERIALS_TRANSMISSION')
const p=createProductionPrimitiveMaterial(s.nodes[0])
console.log(key,'beforeCold',flags(s),'afterCold',flags(c),'transmission',p.getParameter('u_transmissionFactor'),'dispersion',p.getParameter('u_dispersion')); p.dispose();
}
const map=compositeMetallicRoughnessPixels(undefined,new Uint8Array([255,255,255,255]),1,0.5,1);
console.log('roughness 0.5 & metal map only G',map[1],'factor x texel',0.5*map[1]/255)
console.log(modelRenderStateOverrides({colorWrite:false},[{target:'A',colorWrite:true}],'X'))
```

```text
physical beforeCold false afterCold true transmission 1 dispersion 8
glass beforeCold false afterCold true transmission 1 dispersion 8
studioGlass beforeCold true afterCold true transmission 1 dispersion 8
roughness 0.5 & metal map only G 128 factor x texel 0.25098039215686274
[
  {
    materialName: /^/,
    renderState: { colorWrite: [Array] },
    reason: 'model material render-state option'
  }
]
```

## 306.probe.mts

```ts
import {Geometry} from './packages/rendering/src/Geometry.ts';
import {ArcCurve,Shape,ShapePath,Path} from './packages/math/src/Curves.ts';
import {createPrimitiveGeometry} from './packages/rendering/src/geometry/Primitives.ts';
const g=Geometry.triangle();
g.setAttribute("normal",{itemSize:3,data:[0,0,1,0,0,1,0,0,1]});
g.morphTargets=[{positions:new Float32Array([10,0,0,0,0,0,0,0,0]), normals:new Float32Array([1,0,0,0,0,0,0,0,0])}];
console.log('Morph',g.getAttribute('position')?.toArray(),g.computeBoundingBox(),g.computeBoundingSphere());
g.rotateZ(Math.PI/2);
console.log('Position and normal deltas',g.morphTargets);
const s=new Shape();s.holes.push(new Path())
console.log('Shape clone',s.clone().constructor.name,s.clone().holes,'Arc clone',new ArcCurve().clone().constructor.name)
const p=new ShapePath();for(const [a,b] of [[0,4],[1,3]]) p.moveTo(a,a).lineTo(a,b).lineTo(b,b).lineTo(b,a).lineTo(a,a);
console.log('Same winding concentric',p.toShapes().map(s=>s.holes.length));
console.log('Box groups',Geometry.box().groups,'cylinder groups',Geometry.cylinder().groups)
const a = Geometry.triangle();const v=a.getAttribute('position')!;a.setAttribute('color',{data:new Uint8Array(12),itemSize:4});console.log('stale interleaved',v.interleaved,v.interleaved)
const tier={primitiveSegments:'full'} as const
for(const variant of ['tetrahedron','octahedron','icosahedron','dodecahedron'] as const){
 const mesh=createPrimitiveGeometry('polyhedron',{variant,detail:1},tier);
 console.log(variant,mesh.vertexBuffer.vertexCount/3)
}
const opts = {shape:[[0,0],[2,0],[2,1],[0,1]],bevelEnabled:false,steps:8};
for(const arg of [{},{path:[[0,0,0],[0,0,4]]},{extrudePath:[[0,0,0],[0,0,4]]}]){
 const mesh=createPrimitiveGeometry('extrude',{...opts,...arg},tier);
 console.log(Object.keys(arg),mesh.bounds)
}
for(const k of ['box','cylinder','cone','plane','sphere','torus','capsule'] as const){
 const mesh=createPrimitiveGeometry(k,{},tier);
 console.log(k,mesh.groups,mesh.bounds);
}
```

```text
Morph Float32Array(9) [
  -0.5, -0.5, 0, 0.5,
  -0.5,    0, 0, 0.5,
     0
] { min: [ -0.5, -0.5, 0 ], max: [ 0.5, 0.5, 0 ] } { center: [ 0, 0, 0 ], radius: 0.7071067811865476 }
Position and normal deltas [
  {
    positions: Float32Array(9) [ 6.123233998228043e-16, 10, 0, 0, 0, 0, 0, 0, 0 ],
    normals: Float32Array(9) [
      1, 0, 0, 0, 0,
      0, 0, 0, 0
    ]
  }
]
Shape clone Path undefined Arc clone EllipseCurve
Same winding concentric [ 0, 0 ]
Box groups undefined cylinder groups undefined
stale interleaved false true
tetrahedron 16
octahedron 32
icosahedron 80
dodecahedron 144
[] { min: [ 0, 0, 0 ], max: [ 2, 1, 1 ] }
[ 'path' ] { min: [ 0, 0, 0 ], max: [ 2, 1, 1 ] }
[ 'extrudePath' ] { min: [ 0, 0, 0 ], max: [ 2, 1, 4 ] }
box undefined { min: [ -0.5, -0.5, -0.5 ], max: [ 0.5, 0.5, 0.5 ] }
cylinder undefined { min: [ -0.5, -0.5, -0.5 ], max: [ 0.5, 0.5, 0.5 ] }
cone [
  { start: 0, count: 96, materialIndex: 0 },
  { start: 96, count: 96, materialIndex: 2 }
] { min: [ -0.5, -0.5, -0.5 ], max: [ 0.5, 0.5, 0.5 ] }
plane undefined { min: [ -0.5, 0, -0.5 ], max: [ 0.5, 0, 0.5 ] }
sphere undefined { min: [ -0.5, -0.5, -0.5 ], max: [ 0.5, 0.5, 0.5 ] }
torus undefined {
  min: [ -0.4749999940395355, -0.4749999940395355, -0.04500000178813934 ],
  max: [ 0.4749999940395355, 0.4749999940395355, 0.04500000178813934 ]
}
capsule undefined { min: [ -0.5, -0.5, -0.5 ], max: [ 0.5, 0.5, 0.5 ] }
```

## 374-probe.mjs

```ts
import {resolve} from 'node:path'
const read = (path)=>import(resolve('packages/',path+'.ts'))
const {createCornerFramedCamera,frameCorners} = await read('scene/src/CameraUtils')
const {computeAuraCreasedNormals,mergeAuraGeometryGroups}=await read('engine/src/agent-api/geometry/GeometryUtilities')
const {intersectLineNode,intersectSpriteNode}=await read('engine/src/agent-api/SceneQueryGraphPrimitives')
const {wireframeParityMesh}=await read('rendering/src/geometry/Wireframe')
const {Mesh}=await read('scene/src/Object3D')
const {hilbertCurve3D}=await read('engine/src/agent-api/procedural/spaceFilling')
const camera=createCornerFramedCamera({near:0.1,far:100})
camera.transform.setPosition(0,1,4)
console.log('before near/FOV',camera.near,camera.fovYRadians)
frameCorners(camera,[-1,0,0],[1,0,0],[-1,2,0],true)
console.log('after near/FOV',camera.near,camera.fovYRadians)
const split={kind:'aura-custom-geometry',positions:[0,0,0,1,0,0,0,1,0,0,0,0,0,0,1,1,0,0],indices:[]}
const joined={kind:'aura-custom-geometry',positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,1,2,0,3,1]}
for (let spec of [split,joined]){
 const {normals:n}=computeAuraCreasedNormals(spec,2)
 console.log('indices',spec.indices.length,'normal pair',Array.from(n).slice(0,3),Array.from(n).slice(9,12))
}
console.log('wireframe edges',wireframeParityMesh(joined).positions.length/6)
const mesh=new Mesh({renderable:{geometry:'face',material:'skin'}})
mesh.updateMorphTargets(['blink']).setMorphTargetInfluence('blink',0.75)
console.log('blink',mesh.morphTargetInfluences)
console.log('hilbert3d unique cells at order 2',new Set(hilbertCurve3D({order:2}).map(x=>x.join())).size)
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
for(const width of [0.2,2]){
 const line={line:'fat',positions:[[-1,0,0],[1,0,0]],worldUnits:true,width}
 console.log('ray y=0.25, world width',width,'hits',intersectLineNode(line,identity,[0,0.25,1],[0,0,-1],0,2,0.01).length)
}
console.log('sprite uv',intersectSpriteNode({center:[0.25,0.25],spriteRotation:1.1},identity,[0,0,1],[0,0,-1],0,2,{perspective:true,right:[1,0,0],up:[0,1,0],position:[0,0,1]})[0].uv)
```

```text
before near/FOV 0.1 1.0471975511965976
after near/FOV 4 1.0471975511965976
indices 0 normal pair [ 0, 0, 1 ] [ 0, 1, 0 ]
indices 6 normal pair [ 0, 0.7071067690849304, 0.7071067690849304 ] [ 0, 0.7071067690849304, 0.7071067690849304 ]
wireframe edges 5
blink [ 0.75 ]
hilbert3d unique cells at order 2 64
ray y=0.25, world width 0.2 hits 0
ray y=0.25, world width 2 hits 0
sprite uv [ 0.25, 0.25 ]
```

## 442-probe.sh

```sh
TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx --input-type=module -e '
import {texture, environments} from "./packages/engine/src/public/index.ts";
import {Texture} from "./packages/engine/src/public/renderer.ts";
const inputs=[
["linear RG8 array asked for srgb",()=>texture.dataArray({width:1,height:1,depth:2,format:"rg8",colorSpace:"srgb",data:new Uint8Array(4)}).colorSpace],
["rgba8-srgb array asked for srgb",()=>texture.dataArray({width:1,height:1,depth:2,format:"rgba8-srgb",colorSpace:"srgb",data:new Uint8Array(8)}).colorSpace],
["float cube default colorSpace",()=>texture.cube(Array.from({length:6},()=>new Float32Array(4))).colorSpace],
["integer 3d sampler",()=>texture.data3d({width:1,height:1,depth:1,data:new Uint32Array(1),format:"r32ui"}).minFilter],
["integer 2d sampler",()=>texture.data({width:1,height:1,data:new Uint32Array(1),format:"r32ui"}).minFilter],
["compressed array bytes",()=>new Texture({width:4,height:4,layers:2,dimension:"2d-array",format:"bc1-rgba-unorm",data:new Uint8Array(16)}).byteLength],
["half equirect",()=>environments.pmrem().fromEquirectangular(texture.data({width:2,height:1,format:"rgba16f",data:new Uint16Array(8)})).mipCount],
["WebCodecs-shaped video",()=>texture.video({video:{displayWidth:16,displayHeight:16,codedWidth:16,codedHeight:16}}).id],
["r8 dirty",()=>{const data=new Uint8Array([22]);const tex=texture.data({width:1,height:1,data,format:"r8"});data[0]=55;tex.needsUpdate=true;return tex.texture.data[0]}],
];
for(const [name,fn] of inputs){try{console.log(name,fn())}catch(e){console.log(name,"ERROR",e.message)}}'
```

```text
linear RG8 array asked for srgb linear
rgba8-srgb array asked for srgb linear
float cube default colorSpace srgb
integer 3d sampler linear
integer 2d sampler linear-mipmap-linear
compressed array bytes 16
half equirect ERROR fromEquirectangular needs a texture that carries Float32 RGBA texels (rgba32f)
WebCodecs-shaped video ERROR texture.canvas/video width must be a positive integer (got 0)
r8 dirty 22
```

## 476.probe.mts

```ts
import { GLTFLoader } from './packages/assets/src/GLTFLoader.ts'
import { LoadContext } from './packages/assets/src/LoadContext.ts'
import { createGLTFRenderResources } from './packages/assets/src/GLTFRenderResources.ts'
async function read(json) {
 return new GLTFLoader().load({url:'data:model/gltf+json;base64,'+Buffer.from(JSON.stringify({asset:{version:'2.0'},...json})).toString('base64')},new LoadContext())
}
const base={scenes:[{nodes:[0]}],nodes:[{camera:0}]};
for (const znear of [0,0.25]) {
 try{const a=await read({...base,cameras:[{type:"orthographic",orthographic:{xmag:8,ymag:4,znear,zfar:120}}]});
 const c=a.createScene().root.children[0];
 console.log('camera', znear,c.left,c.right,c.top,c.bottom,c.constructor.name)}catch(e){console.log(e.message)}
}
const p=new Float32Array([0,0,0, 1,0,0, 0,1,0]);
const w0=new Float32Array(Array(3).fill([0.25,0,0,0]).flat());
const w1=new Float32Array(Array(3).fill([0,0,0,0.75]).flat());
const j0=new Uint8Array(Array(3).fill([0,1,2,3]).flat());
const j1=new Uint8Array(Array(3).fill([4,5,6,7]).flat());
const b=Buffer.concat([p,w0,w1,j0,j1].map(v=>Buffer.from(v.buffer)));
const doc={buffers:[{byteLength:b.length,uri:'data:application/octet-stream;base64,'+b.toString('base64')}],
 bufferViews:[[0,36],[36,48],[84,48],[132,12],[144,12]].map(([byteOffset,byteLength])=>({buffer:0,byteOffset,byteLength})),
 accessors:[0,1,2,3,4].map(i=>({bufferView:i,type:i===0?'VEC3':'VEC4',componentType:i>2?5121:5126,count:3,...(!i?{min:[0,0,0],max:[1,1,0]}:{})})),
 meshes:[{primitives:[{attributes:{POSITION:0,WEIGHTS_0:1,WEIGHTS_1:2,JOINTS_0:3,JOINTS_1:4}}]}],nodes:[{mesh:0,skin:0},...Array.from({length:8},(_,i)=>({name:'j'+i}))],
 scenes:[{nodes:[0,1,2,3,4,5,6,7,8]}],skins:[{joints:[1,2,3,4,5,6,7,8]}]};
const a=await read(doc); console.log('weights',a.meshes[0].weights[0],a.meshes[0].weights1[0]);
const r=await createGLTFRenderResources(a);
for(const g of r.geometryLibrary.values())console.log('skinned attrs',g.attributeNames);
const t=await read({...doc,nodes:[{mesh:0}],scenes:[{nodes:[0]}],skins:[],meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],extensionsUsed:['KHR_materials_transmission'],materials:[{pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:0.1},extensions:{KHR_materials_transmission:{transmissionFactor:1}}}]});
const tr=await createGLTFRenderResources(t);
for(const m of tr.materialLibrary.values()) console.log('glass',m.name, ['u_roughness','u_baseColor','u_transmissionFactor'].map(k=>m.getRecursiveParameter(k)));
```

```text
glTF camera 0 orthographic.znear must be finite and positive
camera 0.25 -4 4 2 -2 OrthographicCamera
glTF mesh 0 primitive 0 WEIGHTS_0 normalized: 0 degenerate vertex(es) set to [1,0,0,0], 3 rescaled to sum 1
weights [ 1, 0, 0, 0 ] [ 0, 0, 0, 0.75 ]
skinned attrs [ 'position', 'normal', 'joints', 'weights' ]
glass material-0 [ 0.72, [ 0.028, 0.036, 0.044, 1 ], 0 ]
```

## 479.probe.mts

```ts
import { transcodeKTX2BasisTexture } from './packages/assets/src/KTX2BasisTextureTranscoder.ts'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {zstdCompressSync,zstdDecompressSync} from 'node:zlib'
import assert from 'node:assert/strict'
const req=createRequire(process.cwd()+'/package.json'), k=req('ktx-parse')
async function encodeBasisFixture(): Promise<Uint8Array> {
  const require = req;
  const root = dirname(require.resolve("@loaders.gl/textures"));
  const encoderPath = resolve(root, "libs/basis_encoder.js");
  const encoderModule = { exports: {} as any };
  new Function("module", "exports", "require", "__dirname", "__filename", readFileSync(encoderPath, "utf8"))(
    encoderModule, encoderModule.exports, require, dirname(encoderPath), encoderPath
  );
  const basis = await encoderModule.exports({ wasmBinary: readFileSync(resolve(root, "libs/basis_encoder.wasm")) });
  basis.initializeBasis();
  const encoder = new basis.BasisEncoder();
  try {
    const pixels = new Uint8Array(8 * 8 * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([32, 128, 224, 255], offset);
    encoder.setCreateKTX2File(true);
    encoder.setSliceSourceImage(0, pixels, 8, 8, false);
    encoder.setPerceptual(false);
    encoder.setQualityLevel(128);
    encoder.setUASTC(true); encoder.setKTX2UASTCSupercompression(false);
    encoder.setMipGen(true);
    const destination = new Uint8Array(65536);
    const length = encoder.encode(destination);
    assert(length>0);
    return destination.slice(0, length);
  } finally {
    encoder.delete();
  }
}
const b=readFileSync('tests/fixtures/gltf/ktx2-spheres.glb')
const raw=k.read(b.subarray(b.indexOf(Buffer.from([171,75,84,88]))))
Object.assign(raw.dataFormatDescriptor[0],{colorModel:1,transferFunction:1,bytesPlane:[4,0,0,0,0,0,0,0],samples:[0,1,2,15].map((channelType,i)=>({bitOffset:i*8,bitLength:7,channelType,samplePosition:[0,0,0,0],sampleLower:0,sampleUpper:255}))})
for(const size of [16,4])raw.levels.push({levelData:new Uint8Array(size).fill(size),uncompressedByteLength:size})
for(const c of [k.read(await encodeBasisFixture()),raw]){
 assert.equal(c.supercompressionScheme,0)
 let control
 for(const scheme of [0,2]){
 const bytes=k.write({...c,supercompressionScheme:scheme,levels:c.levels.map(l=>({...l,levelData:scheme?zstdCompressSync(l.levelData):l.levelData}))})
 const check=k.read(bytes)
 for(const [i,l] of check.levels.entries()){
 const payload=scheme?zstdDecompressSync(l.levelData):l.levelData
 assert.equal(l.uncompressedByteLength,payload.length)
 assert.deepEqual([...payload],[...c.levels[i].levelData])
 }
 console.log('verified',check.vkFormat,check.supercompressionScheme,check.levels.map(l=>[l.levelData.length,l.uncompressedByteLength]))
 try{
 const out=await transcodeKTX2BasisTexture(bytes,{targetFormat:'rgba8'})
 console.log('decoded',out.isUASTC,out.mipLevels.map(m=>[m.width,m.height,m.data.length,...m.data.slice(0,4)]))
 if(!scheme)control=out.mipLevels
 else{assert.deepEqual(out.mipLevels,control);console.log('byte identical')}
 }catch(e){console.log(e.stack.slice(0,480))}
 }
}
```

```text
verified 0 0 [ [ 64, 64 ], [ 16, 16 ], [ 16, 16 ], [ 16, 16 ] ]
decoded true [
  [
      8,   8, 256, 32,
    128, 224, 255
  ],
  [
      4,   4,  64, 32,
    128, 224, 255
  ],
  [
      2,   2,  16, 32,
    128, 224, 255
  ],
  [
      1,   1,   4, 32,
    128, 224, 255
  ]
]
verified 0 2 [ [ 26, 64 ], [ 25, 16 ], [ 25, 16 ], [ 25, 16 ] ]
decoded true [
  [
      8,   8, 256, 32,
    128, 224, 255
  ],
  [
      4,   4,  64, 32,
    128, 224, 255
  ],
  [
      2,   2,  16, 32,
    128, 224, 255
  ],
  [
      1,   1,   4, 32,
    128, 224, 255
  ]
]
byte identical
verified 37 0 [ [ 64, 64 ], [ 16, 16 ], [ 4, 4 ] ]
Error: Invalid KTX2 mip dimensions
verified 37 2 [ [ 17, 64 ], [ 17, 16 ], [ 13, 4 ] ]
Error: Invalid KTX2 mip dimensions
```

## 542probe.sh

```sh
TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx --input-type=module -e '
import {createAssetImportPreflightReport as inspect} from "./packages/assets/src/AssetImportPreflight.ts"
import {createBuiltinFormatRegistry} from "./packages/assets/src/BuiltinFormatRegistry.ts"
import {loadRenderableAsset} from "./packages/assets/src/loadRenderableAsset.ts"
const registry=createBuiltinFormatRegistry()
import {BUILTIN_MODEL_FORMATS} from "./packages/assets/src/BuiltinModelFormats.ts"
for (const ext of ["gltf","glb",...BUILTIN_MODEL_FORMATS.flatMap(x=>x.extensions)]) {
 const url="https://example.invalid/model."+ext
 const report=inspect(url)
 console.log(ext,report.status,report.adapterRegistered,registry.select({url}).id)
}
const payload = "0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0 0 0 255"
const x = await loadRenderableAsset("data:text/plain,"+encodeURIComponent(payload),{format:"xyz"})
const y = x.format.asset
console.log(JSON.stringify({format:x.selectedFormat, colors:y.meshes[0].colors??null, fields:y.scientific.attributes, losses:y.scientificLosses, material:y.materials[0].baseColorFactor}))
await x.dispose()
'
```

```text
gltf supported true gltf
glb supported true gltf
obj supported false obj
fbx convert-required false fbx
usd convert-required false usd
usda convert-required false usd
usdz convert-required false usd
dae convert-required false collada
3mf supported false model3mf
amf blocked false amf
3ds blocked false legacy3ds
wrl blocked false vrml
vrml blocked false vrml
ldr blocked false ldraw
mpd blocked false ldraw
dat blocked false ldraw
kmz blocked false kmz
ply supported false ply
stl supported false stl
vox supported false vox
pcd blocked false pcd
pdb blocked false pdb
vtk blocked false vtk
xyz blocked false xyz
gcode blocked false gcode
gco blocked false gcode
nc blocked false gcode
md2 blocked false md2
svg blocked false svg
{"format":"xyz","colors":[],"fields":{"extra":{"components":3,"data":{"0":255,"1":0,"2":0,"3":0,"4":255,"5":0,"6":0,"7":0,"8":255}}},"losses":[{"code":"SCIENTIFIC_RENDER_ATTRIBUTE_LOSS","message":"Source attributes, units and metadata remain in scientific data but are not mapped to rendered material or geometry."}],"material":[0.8,0.8,0.8,1]}
```

## 542legacy.mts

```ts
import {loadRenderableAsset} from './packages/assets/src/loadRenderableAsset.ts'
import { createHash } from "node:crypto";
import { deflateRawSync, deflateSync } from "node:zlib";
// Small generated specimens: values are chosen here to exercise the public
// format grammars rather than adapted from another engine's test corpus.
const amf=`<?xml version="1.0"?><amf unit="millimeter" version="1.1">
  <material id="7"><color><r>1</r><g>0</g><b>0</b><a>1</a></color></material>
  <object id="1"><mesh><vertices>
   <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
   <vertex><coordinates><x>10</x><y>0</y><z>0</z></coordinates></vertex>
   <vertex><coordinates><x>0</x><y>0</y><z>10</z></coordinates></vertex>
   <vertex><coordinates><x>0</x><y>10</y><z>0</z></coordinates></vertex>
  </vertices><volume materialid="7"><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle>
   <triangle><v1>0</v1><v2>3</v2><v3>1</v3></triangle><triangle><v1>0</v1><v2>2</v2><v3>3</v3></triangle>
   <triangle><v1>1</v1><v2>3</v2><v3>2</v3></triangle></volume></mesh></object></amf>`;
const vrml=`#VRML V2.0 utf8
Transform { translation 2 3 4 children [
 DEF triangle Shape { appearance Appearance { material Material { diffuseColor 1 0 0 } }
  geometry IndexedFaceSet { solid FALSE coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0] } coordIndex [0 1 2 3 -1] } }
 USE triangle
] }`;
const ldraw=`0 FILE main.ldr
1 4 10 0 0 1 0 0 0 1 0 0 0 1 part.dat
1 1 0 20 0 1 0 0 0 1 0 0 0 1 part.dat
0 FILE part.dat
3 16 0 0 0 10 0 0 0 10 0
0 NOFILE`;
const dae=`<COLLADA version="1.4.1">
 <library_images><image id="im"><init_from>original.png</init_from></image></library_images>
 <library_effects><effect id="fx"><profile_COMMON>
 <newparam sid="surf"><surface type="2D"><init_from>im</init_from></surface></newparam>
 <newparam sid="samp"><sampler2D><source>surf</source></sampler2D></newparam>
 <technique sid="common"><lambert><diffuse><texture texture="samp" texcoord="UV"/></diffuse></lambert></technique>
 </profile_COMMON></effect></library_effects>
 <library_materials><material id="mat"><instance_effect url="#fx"/></material></library_materials>
 <library_geometries><geometry id="g"><mesh><source id="p"><float_array id="a" count="9">0 0 0 1 0 0 0 1 0</float_array>
 <technique_common><accessor source="#a" count="3" stride="3"/></technique_common></source>
 <vertices id="v"><input semantic="POSITION" source="#p"/></vertices><triangles count="1" material="M"><input semantic="VERTEX" source="#v"/><p>0 1 2</p></triangles>
 </mesh></geometry></library_geometries>
 <library_visual_scenes><visual_scene id="s"><node id="n"><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="M" target="#mat"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
 <scene><instance_visual_scene url="#s"/></scene></COLLADA>`;
const kml=`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><Model><Location><longitude>1</longitude><latitude>2</latitude></Location><Link><href>models/model.dae</href></Link><ResourceMap><Alias><sourceHref>original.png</sourceHref><targetHref>images/red.png</targetHref></Alias></ResourceMap></Model></Placemark></Document></kml>`;
const sha=(input:string|Uint8Array)=>createHash("sha256").update(input).digest("hex");
const dataUrl=(input:string|Uint8Array)=>`data:application/octet-stream;base64,${Buffer.from(input).toString("base64")}`;
function crc32(bytes:Uint8Array):number {let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(id:number,...pieces:Buffer[]):Buffer {const body=Buffer.concat(pieces),head=Buffer.alloc(6);head.writeUInt16LE(id);head.writeUInt32LE(body.length+6,2);return Buffer.concat([head,body]);}
function u16(...numbers:number[]):Buffer {const out=Buffer.alloc(numbers.length*2);numbers.forEach((n,i)=>out.writeUInt16LE(n,i*2));return out;}
function f32(...numbers:number[]):Buffer {const out=Buffer.alloc(numbers.length*4);numbers.forEach((n,i)=>out.writeFloatLE(n,i*4));return out;}
function tds():Buffer {
 const material=chunk(0xafff,chunk(0xa000,Buffer.from("red\0")),chunk(0xa020,chunk(0x0011,Buffer.from([255,0,0]))));
 const points=chunk(0x4110,u16(3),f32(0,0,0, 1,0,0, 0,0,1));
 const faces=chunk(0x4120,u16(1),u16(0,1,2,0),chunk(0x4130,Buffer.from("red\0"),u16(1,0)));
 const uv=chunk(0x4140,u16(3),f32(0,0,1,0,0,1));
 return chunk(0x4d4d,chunk(0x3d3d,material,chunk(0x4000,Buffer.from("triangle\0"),chunk(0x4100,points,faces,uv))));
}
function zip(files:Array<[string,Uint8Array]>,compress=false):Buffer {
 const local:Buffer[]=[],directory:Buffer[]=[];let offset=0;
 for(const [filename,content] of files){
  const name=Buffer.from(filename),payload=compress?deflateRawSync(content):Buffer.from(content),crc=crc32(content),method=compress?8:0;
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(method,8);l.writeUInt32LE(crc,14);l.writeUInt32LE(payload.length,18);l.writeUInt32LE(content.length,22);l.writeUInt16LE(name.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(method,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(payload.length,20);c.writeUInt32LE(content.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(offset,42);
  local.push(l,name,payload);directory.push(c,name);offset+=l.length+name.length+payload.length;
 }
 const dir=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,dir,end]);
}
function png():Buffer {
 const pchunk=(type:string,data:Buffer)=>{const header=Buffer.alloc(4),kind=Buffer.from(type),crc=Buffer.alloc(4);header.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([kind,data])));return Buffer.concat([header,kind,data,crc]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pchunk("IHDR",ihdr),pchunk("IDAT",deflateSync(Buffer.from([0,255,0,0,255]))),pchunk("IEND",Buffer.alloc(0))]);
}
function atom(serial: number, x: number, y: number, z: number, element: string): string {
  const line = Array<string>(80).fill(" ");
  const put = (at: number, text: string) => { for (let i = 0; i < text.length; i++) line[at + i] = text[i]!; };
  put(0, "ATOM  "); put(6, String(serial).padStart(5)); put(12, element.padStart(4));
  put(17, "MOL"); put(21, "A"); put(22, "   1");
  put(30, x.toFixed(3).padStart(8)); put(38, y.toFixed(3).padStart(8)); put(46, z.toFixed(3).padStart(8));
  put(54, "  1.00"); put(60, " 12.50"); put(76, element.padStart(2));
  return line.join("");
}
const kmz=zip([["doc.kml",Buffer.from(kml)],["models/model.dae",Buffer.from(dae)],["images/red.png",png()]],true)
const pdb=[atom(1,1,2,3,"C"),atom(2,4,5,6,"O"),"CONECT    1    2"].join("\n")
for(const [format,data] of Object.entries({amf,"3ds":tds(),kmz,pdb})){
  const url="https://example.invalid/model."+format
  const backup=globalThis.fetch
  globalThis.fetch=async (u)=>{ if(String(u)===url)return new Response(data); return backup(u) }
  try{
    const x=await loadRenderableAsset(url)
    const a=x.format.asset
    console.log(format,x.selectedFormat,a.meshes.length,a.images.length,a.createScene().collectRenderables().length,a.loaderDiagnostics.unsupportedFeatures)
    await x.dispose()
    console.log("disposed",a.disposed)
  } catch(e){console.log(format,e.message)}
  finally{globalThis.fetch=backup}
}
```

```text
amf amf 1 0 1 []
disposed true
3ds legacy3ds 1 0 1 [ '3DS_UNIT_ASSUMED_METERS' ]
disposed true
kmz kmz 1 1 1 [
  'material-texcoord-binding-approximated',
  'KMZ_UNSUPPORTED_GEOGRAPHIC_LOCATION'
]
disposed true
pdb pdb 2 0 2 [
  'Source attributes, units and metadata remain in scientific data but are not mapped to rendered material or geometry.'
]
disposed true
```

## 651probe.sh

```sh
TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx --input-type=module <<'JS'
import {createProductionRuntimePostprocess as compile} from './packages/engine/src/agent-api/compiler/postprocess.ts';
import {createPostChainHandle} from './packages/engine/src/agent-api/post/postChain.ts';
import {effects} from './packages/engine/src/public/index.ts';
import {planPostGraph} from './packages/rendering/src/post/PostGraph.ts';
const c={width:640,height:360};
import {recordAuthoredPostContext,Prd03PostSurface} from './packages/engine/src/agent-api/postBridge.ts';
import {resolveQrFlags} from './packages/engine/src/contracts/flags.ts';
const flags=resolveQrFlags({ options:['post'] });
recordAuthoredPostContext({flags,options:{}},{canvas:c});
new Prd03PostSurface(flags,c).setQualityTier('ultra');
const gap=compile[Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")];
const op=effects.pass.toneMap({glsl:'vec3 toneMap(vec3 c){ return c; }'});
createPostChainHandle(effects.chain({passes:[op]}),p=>{console.log("tone",op.insertAt,"to",p.insertAt);return ()=>{}})
for(let nodes of [[effects.antiAlias({mode:"taa"})],[effects.screenSpaceReflections()],[effects.ambientOcclusion(),effects.volumetricFog({density:.4})],[effects.ambientOcclusion()],[effects.depthOfField({focusDistance:1})]]){
  const s={nodes:nodes.map(n=>n.toJSON()),camera:{near:.1,far:100}}
  const p=compile(s,[],640,360,true,{canvas:c});
  console.log(s.nodes.map(n=>n.effect),p.v2,p.pipeline?.antiAliasing,p.pipeline?.ao,p.pipeline?.dof,gap(s,c,undefined,['ssr','ssr:msaa']));
}
console.log(planPostGraph({ssr:{},taa:{},dof:{},motionBlur:{},antiAliasing:'taa',toneMapping:'aces',outputColorSpace:'srgb',exposure:1,alphaMode:'opaque',bloom:{},dither:true,depthRange:{near:.1,far:100,projection:'perspective'}},c));
JS
```

```text
tone before-tonemap to after-tonemap
[ 'anti-alias' ] true taa undefined undefined {
  code: 'DEPTH_POSTPROCESS_UNSUPPORTED',
  missing: [ 'depth-textures', 'taa' ]
}
[ 'screen-space-reflections' ] true taa undefined undefined {
  code: 'DEPTH_POSTPROCESS_UNSUPPORTED',
  missing: [ 'depth-textures', 'taa' ]
}
[ 'ambient-occlusion', 'volumetric-fog' ] true taa {
  radius: 0.74,
  intensity: 0.42,
  falloff: 1,
  directions: 4,
  steps: 6,
  halfRes: false,
  temporal: true,
  multiBounce: true,
  fallbackStrength: 0.6
} undefined {
  code: 'DEPTH_POSTPROCESS_UNSUPPORTED',
  missing: [ 'depth-textures', 'taa' ]
}
[ 'ambient-occlusion' ] true taa {
  radius: 0.74,
  intensity: 0.42,
  falloff: 1,
  directions: 4,
  steps: 6,
  halfRes: false,
  temporal: true,
  multiBounce: true,
  fallbackStrength: 0.6
} undefined {
  code: 'DEPTH_POSTPROCESS_UNSUPPORTED',
  missing: [ 'depth-textures', 'taa' ]
}
[ 'depth-of-field' ] true taa undefined {
  focusDistance: 1,
  fStop: 2.8,
  focalLengthMm: 50,
  maxBlurPx: 4,
  halfRes: true,
  sensorHeightMm: 24
} {
  code: 'DEPTH_POSTPROCESS_UNSUPPORTED',
  missing: [ 'depth-textures', 'taa' ]
}
{
  stages: [
    { name: 'S1-depth-prep', format: 'r32f', width: 640, height: 360 },
    {
      name: 'prd10.underwaterDistortion',
      format: 'rgba16f',
      width: 640,
      height: 360
    },
    { name: 'S3-ssr', format: 'rgba16f', width: 320, height: 180 },
    { name: 'S5-taa', format: 'rgba16f', width: 640, height: 360 },
    { name: 'S6-dof', format: 'rgba16f', width: 320, height: 180 },
    {
      name: 'S7-motion-blur',
      format: 'rgba16f',
      width: 640,
      height: 360
    },
    { name: 'S9-bloom', format: 'rgba16f', width: 320, height: 180 },
    {
      name: 'S10-composite',
      format: 'rgba16f',
      width: 640,
      height: 360
    },
    {
      name: 'OUT-output-pass',
      format: 'rgba8',
      width: 640,
      height: 360
    },
    { name: 'S12-finalize', format: 'rgba8', width: 640, height: 360 }
  ],
  skipped: [
    { name: 'S3-ssr', reason: 'post-v2-deferred:phase-3' },
    { name: 'S5-taa', reason: 'post-v2-deferred:phase-4' },
    { name: 'S6-dof', reason: 'post-v2-deferred:phase-4' },
    { name: 'S7-motion-blur', reason: 'post-v2-deferred:phase-4' }
  ]
}
```

## 716.probe.mts

```ts
import {CubicInterpolant,LinearInterpolant} from "./packages/math/src/Interpolant.ts";
import {AudioContextManager} from "./packages/audio/src/AudioContextManager.ts";
import {descriptorToAuraLightData} from "./packages/engine/src/agent-api/compiler/lights.ts";
import {glyphBasis} from "./packages/engine/src/agent-api/nodes/helperGlyphs.ts";
for(const C of [CubicInterpolant,LinearInterpolant]){const s=new C([0,1,1,2],[0,3,4,8],1); console.log(C.name,...[0,.5,1,1.5,2].map(t=>s.evaluate(t)[0]))}
const calls=[];function fake(key){return {state:'running',close:async()=>calls.push(key),createGain:()=>{}}}; const mgr=new AudioContextManager({context:fake('first')});mgr.setContext(fake('second'));await mgr.dispose();console.log("dispose closed",calls);
for (const y of [.9,.98,1]) {const direction=[0,y,Math.sqrt(1-y*y)];const light=descriptorToAuraLightData({kind:'rect-area',direction,authoredWidth:4,authoredHeight:1});const glyph=glyphBasis(direction);console.log(direction,light.right,glyph.right,"abs(width-axis dot)",Math.abs(light.right.reduce((s,a,i)=>s+a*glyph.right[i],0)))}
```

```text
CubicInterpolant NaN -Infinity NaN -Infinity 8
LinearInterpolant 0 1.5 4 6 8
dispose closed [ 'second' ]
[ 0, 0.9, 0.4358898943540673 ] [ 1, 0, 0 ] [ -1, 0, 0 ] abs(width-axis dot) 1
[ 0, 0.98, 0.1989974874213242 ] [ 1, 0, 0 ] [ 0, 0.1989974874213242, -0.98 ] abs(width-axis dot) 0
[ 0, 1, 0 ] [ 0, 0, 1 ] [ 0, 0, -1 ] abs(width-axis dot) 1
```
