import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { instrument } from "./instrument.mjs";
import { decodeProbes } from "./probe-data.mjs";
import { vertexTap, fragmentTap } from "./taps.mjs";
import { sampleFrame } from "./fixture.mjs";

test("visual tap reconciles shuffled GPU tree and root batches with original PCG indices", () => {
  const scene = { nodes: [{}, {kind:"forest", instanceIds:[8,12],transforms:[{position:[2,0,-4]},{position:[3,0,-5]}]},
    { transforms:[{position:[-1,0,3]},{position:[-2,0,3]}] }] };
  const state = { width:5,height:2 };
  const metadata = { fits:[{},{}], submissionFrameId:12 };
  const probes = { rootIndices:[0,1], depths:[0,20,40,60,80] };
  const pixels = {
    color:new Float32Array([0,1,1,1, 0,1,0.7,1, 1,1,0.4,1, 1,1,0.1,1, 1,1,0.01,1,
      3,0,-5,2, 2,0,-4,2, 0,0,0,3, 0,0,0,0, 0,0,0,0]),
    roots:new Float32Array([-2,0.002,3,1, -1,0,3,1]),
    origins:new Float32Array([-2,0,3,1, -1,0,3,1])
  };
  const decode = () => decodeProbes(pixels,scene,state,metadata,probes);
  const result = decode();
  assert.deepEqual([...result.treeIds],[13,9,0,0,0,0,0,0,0,0]);
  assert.deepEqual([...result.rootXYZ],[-1,0,3,-2,Math.fround(0.002),3]);
  assert.equal(result.planes[0].visibility[5],0);
  assert.equal(result.planes[1].visibility[5],1);
  assert.equal(result.transmission[4],Math.fround(0.01));
  pixels.origins[3]=0;
  assert.throws(decode,/incomplete/);
  pixels.color[20]=22;
  assert.throws(decode,/unknown submitted tree/);
});

test("timing loads author two PCF cascades without installing shader taps", async () => {
  let options,disposed;
  const canvas = { getContext(){throw new Error("unexpected device probe");} };
  const aura = { lights:{directional: spec => spec} };
  const handle = await instrument("loadAura",{backend:"webgl2",canvas,aura},(_,input) => {
    options = input;
    return {frame:index=>index, dispose(){disposed=true;}};
  },sampleFrame);
  assert.equal(handle.frame(0),0);
  assert.equal(options.readFoliage,undefined);
  assert.equal(options.readCascadeVisibility,undefined);
  const {shadow} = options.aura.lights.directional({shadow:{filter:"pcf"}});
  assert.deepEqual(shadow,{filter:"pcf", cascades:2,maxDistance:96,splitLambda:0.5,blend:0.1});
  handle.dispose();
  assert.ok(disposed);
});

const version = "#version 300 es\nprecision highp float;\n";
const validator = spawnSync("glslangValidator",["--version"]);
function check(stage, source) {
  const result = spawnSync("glslangValidator", ["--stdin","-S",stage],{ input:source,encoding:"utf8" });
  assert.equal(result.status,0,result.stdout+result.stderr);
}
for (const aura of [true,false]) {
  test("WebGL2 "+(aura?"native":"control")+" visual probes preserve the shader entrypoint", () => {
    const vertex = version + (aura ? `
      uniform mat4 u_modelMatrix;
      in vec3 a_position;
      out vec3 v_worldPosition;
      void main(){mat4 instanceMatrix=mat4(1.); vec4 a3dWorld=vec4(a_position,1.);
        v_worldPosition = a3dWorld.xyz;
        gl_Position=a3dWorld;}
    ` : `
      #define USE_INSTANCING
      uniform mat4 modelMatrix;
      in mat4 instanceMatrix;
      in vec3 position;
      out vec3 vViewPosition;
      void main(){vec3 transformed=position; vec4 mvPosition=vec4(position,1.);
        vViewPosition = - mvPosition.xyz;
        gl_Position=mvPosition;}
    `);
    const fragment = version + "#define FOG_EXP2\n" + (aura ? `
      out vec4 outColor;
      int a3dSplit;
      float a3dFogFactor(float d,float h){return d;}
      float a3dForwardLightShadow(float a,float b,vec3 c,vec3 d,vec3 e){return a;}
      float a3dCascadeVisibility(float kind, float castsShadow, vec3 world, vec3 normal, vec3 direction) {
        float visibility = a3dForwardLightShadow(kind, castsShadow, world, normal, direction);
        return visibility;
      }
      void main(){outColor=vec4(1.);}
    ` : `
      #define USE_CSM 1
      #define gl_FragColor result
      out vec4 result;
      uniform float fogDensity;
      in float vFogDepth;
      struct S {vec2 shadowMapSize; float shadowIntensity; float shadowBias; float shadowRadius;};
      uniform S directionalLightShadows[2];
      uniform sampler2D directionalShadowMap[2];
      in vec4 vDirectionalShadowCoord[2];
      float getShadow(sampler2D s,vec2 m,float i,float b,float r,vec4 c){return i;}
      void main(){
        float fogFactor = 1.0 - exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
        gl_FragColor=vec4(fogFactor);
      }
    `);
    const vert = vertexTap(vertex,aura), frag = fragmentTap(fragment,aura);
    assert.match(vert,/gl_Position = b04Pixel/);
    assert.match(frag,/b04DepthStep/);
    assert.match(frag,aura?/a3dSplit = 1; b04Visibility.y/ : /getShadow\(directionalShadowMap\[1\]/);
    assert.equal(fragmentTap("void main() {}",aura),"void main() {}");
    if (validator.status===0) { check("vert",vert); check("frag",frag); }
  });
}
