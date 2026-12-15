import { expect, test, vi } from "vitest";
import { debugPanel, debugEnvironmentTexture } from "../../../packages/engine/src/agent-api/compiler/debugEnvironment";
import { shadowViewer, type ShadowViewMap } from "../../../packages/engine/src/agent-api/nodes/shadowViewer";
import { cascadeGlyph } from "../../../packages/engine/src/agent-api/nodes/cascadeGlyph";
import { environments } from "../../../packages/engine/src/agent-api/nodes/environments.composite";

vi.mock("../../../packages/engine/src/agent-api/sceneMath", () => ({}));
vi.mock("../../../packages/engine/src/agent-api/nodes/environments.world", () => ({worldEnvBuilders:{}}));
vi.mock("../../../packages/engine/src/agent-api/environmentsPrefiltered", () => ({prefilteredEnvBuilders:{}}));

test("signed debug walls survive equirectangular conversion and a positive quarter turn", () => {
  const rotation = Math.PI/2;
  expect(environments.debug({rotation}).toJSON()).toMatchObject({environment:"debug",rotation,background:true});
  const {width,height,data} = debugEnvironmentTexture();
  function sample(x:number,y:number,z:number) {
    const i = Math.floor(width*(0.5+Math.atan2(z,x)/(2*Math.PI)))%width;
    const j = Math.min(height-1, Math.floor(height*Math.acos(y)/Math.PI));
    return Array.from(data.subarray(4*(j*width+i),4*(j*width+i)+3));
  }
  const axes = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const;
  const colors = [[2,0,0],[0,2,2],[0,2,0],[2,0,2],[0,0,2],[2,2,0]];
  expect(axes.map(([x,y,z]) => sample(x,y,z))).toEqual(colors);
  expect(axes.map(([x,y,z]) => sample(-z,y,x))).toEqual([4,5,2,3,1,0].map(i=>colors[i]));
  expect(debugPanel(1,-0.5,-0.2)).toEqual([0.18,0.18,0.18]);
  expect(debugPanel(1,0.75,-0.3)).toEqual([4,4,4]);
  expect(debugPanel(-1,0.75,0.3)).toEqual([0,0,0]);
});

test("grounded HDRI preserves typed and URL sources, rotation and floor origin", () => {
  const config = {captureHeight:2,radius:100,origin:[1,0,3] as const,rotation:0.7};
  const node = environments.grounded({...config,url:"studio.hdr"}).toJSON();
  expect(node).toMatchObject({environment:"hdri",rotation:0.7,background:{ground:{captureHeight:2,radius:100,origin:[1,0,3]}}});
  expect(environments.grounded({...config,texture:node.texture!}).toJSON()).toEqual(node);
  expect(()=>environments.grounded({...config,url:"studio.hdr",radius:0})).toThrow(RangeError);
});

test("four changing light fits reconstruct all eight clip corners, split and blend planes", () => {
  const camera = {near:1,far:9,viewProjectionMatrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]};
  const fits = Array.from({length:4},(_,index)=>({
    index, splitFar:3+index*2, blendStart:2.5+index*2, atlas:[0,0,0.5,0.5] as const,
    drawViewProjection:[2,0,0,0, 0,4,0,0, 0,0,1,0, index,0,0,1]
  }));
  const {positions} = cascadeGlyph({camera,fits});
  fits.forEach(({index},i)=>{
    const start = i*82;
    const corners = positions.slice(start,start+24).map(([x,y,z])=>[2*x+index,4*y,z]);
    expect(new Set(corners.map(p=>p.join())).size).toBe(8);
    expect(corners.flat().every(v=>Math.abs(v)===1)).toBe(true);
    expect(positions[start+26]![2]).toBe(-0.5+i*0.5);
    expect(positions[start+48]![2]).toBe(-0.625+i*0.5);
  });
  expect(cascadeGlyph().positions).toHaveLength(0);
});

test("viewer switches light, decodes red, flips a depth layer and disposes", () => {
  const maps: Record<string,ShadowViewMap> = {
    a:{width:1,height:1,encoding:"encoded-color-depth",pixels:new Uint8Array([53,0,0,255])},
    b:{width:2,height:2,encoding:"depth-texture",pixels:new Float32Array([0,0,0,0,0.1,0.2,0.3,0.4])}
  };
  const viewport = [10,20,2,2] as const;
  const viewer = shadowViewer(id=>maps[id],{light:"a",viewport});
  expect(viewer.sample(0,0)).toBeCloseTo(53/255,6);
  viewer.select({light:"b",viewport,layer:1,flipY:true,invert:true});
  const image = {data:new Uint8ClampedArray(16)} as ImageData;
  const putImageData = vi.fn();
  viewer.draw({createImageData:()=>image,putImageData});
  expect(putImageData).toHaveBeenCalledWith(image,10,20);
  [0.7,0.6,0.9,0.8].forEach((d,i)=>expect(viewer.sample(i%2,Math.floor(i/2))).toBeCloseTo(d,5));
  viewer.setVisible(false);
  viewer.draw({createImageData:()=>image,putImageData});
  expect(putImageData).toHaveBeenCalledTimes(1);
  viewer.dispose();
  expect(()=>viewer.sample(0,0)).toThrow(/disposed/);
});

test("WebGPU overlay isolates the selected layer and records a viewport load pass", () => {
  const createView = vi.fn(()=>({}));
  const view = {light:"sun",viewport:[10,20,2,2] as const,layer:2,flipY:true,invert:true};
  const viewer = shadowViewer(()=>({width:2,height:2,encoding:"depth-texture",texture:{createView,depthOrArrayLayers:4}}),view);
  const pass = {setPipeline:vi.fn(),setViewport:vi.fn(),setBindGroup:vi.fn(),draw:vi.fn(),end:vi.fn()};
  const encoder = {beginRenderPass:vi.fn(()=>pass),finish:vi.fn()};
  const device = {createShaderModule:vi.fn(),createBindGroup:vi.fn(),createRenderPipeline:vi.fn(()=>({getBindGroupLayout:()=>({})}))};
  viewer.drawGPU(device as unknown as Parameters<typeof viewer.drawGPU>[0],encoder as unknown as Parameters<typeof viewer.drawGPU>[1],{},"rgba8unorm");
  expect(createView).toHaveBeenCalledWith(expect.objectContaining({aspect:"depth-only",baseArrayLayer:2,arrayLayerCount:1}));
  expect(device.createShaderModule).toHaveBeenCalledWith({code:expect.stringContaining("textureLoad(tile, xy, 0)")});
  expect(pass.setViewport).toHaveBeenCalledWith(10,20,2,2,0,1);
  expect(pass.draw).toHaveBeenCalledWith(3);
  expect(pass.end).toHaveBeenCalledOnce();
});

test("mounted cascade helper follows camera changes, hides and releases its node", async () => {
  const {helpers} = await import("../../../packages/engine/src/agent-api/nodes/helpers");
  const camera = {near:1,far:9,viewProjectionMatrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]};
  const drawViewProjection = camera.viewProjectionMatrix.slice();
  const fits = [{index:0,splitFar:9,drawViewProjection}];
  let frame: (()=>void) | undefined;
  let line: {visible:boolean;positions:number[][];runtime:{tags:string[]}} | undefined;
  const app = {
    onFrame: (cb:()=>void) => { frame = cb; return () => { frame = undefined; }; },
    nodes: {
      has:()=>!!line,
      get:()=>line?.runtime,
      add:(value:typeof line)=>{ line = value; return value?.runtime; },
      remove:()=>{ line = undefined; }
    }
  };
  // A 6.0 host providing its own frame need not implement the engine's lighting service.
  type Host = Pick<Parameters<typeof helpers.cascades>[0], "nodes" | "onFrame">;
  const host = { ...app as unknown as Host, lighting: "external" };
  const mounted = helpers.cascades(host, () => ({camera,fits}), { id: "external-sun" });
  expect(mounted.id).toBe("external-sun");
  expect(line?.positions[0]).toEqual([-1,-1,-1]);
  drawViewProjection[12] = 1;
  camera.viewProjectionMatrix[13] = 2;
  frame?.();
  expect(line?.positions[0]).toEqual([-2,-1,-1]);
  expect(line?.positions[24]).toEqual([-1,-3,-1]);
  mounted.setVisible(false);
  expect(line?.visible).toBe(false);
  mounted.dispose();
  expect(line).toBeUndefined();
  expect(frame).toBeUndefined();
});

test("grounded origin and capture height reach background uniforms before the shared IBL yaw", async () => {
  const {explicitEnvironmentResolution} = await import("../../../packages/engine/src/agent-api/compiler/environment");
  const {resolvePrd02EnvironmentBackground} = await import("../../../packages/rendering/src/renderer/Background");
  const {createEnvironmentBackgroundUniforms} = await import("../../../packages/rendering/src/EnvironmentBackgroundPass");
  const {createEquirectEnvironmentBackgroundOptions} = await import("../../../packages/rendering/src/EnvironmentBackgroundResources");
  const {texture} = createEquirectEnvironmentBackgroundOptions({width:4,height:2,data:new Uint8Array(32),encoding:"srgb"});
  try {
    const node = environments.grounded({url:"studio.hdr",captureHeight:2,radius:100,origin:[1,0,3],rotation:Math.PI/2});
    const resolution = explicitEnvironmentResolution(node.toJSON(),null)!;
    expect(explicitEnvironmentResolution(environments.debug().toJSON(),null)?.probe).toEqual({debug:true});
    const source = {
      environmentProbe:{background:texture.texture},environmentProbeBackgroundOptions:resolution.background,
      environmentProbeRotation:resolution.rotation
    };
    const background = resolvePrd02EnvironmentBackground(source as unknown as Parameters<typeof resolvePrd02EnvironmentBackground>[0])!;
    const uniforms = createEnvironmentBackgroundUniforms(background);
    expect(uniforms.get("u_environmentGround")).toEqual([1,0,3,2]);
    expect(uniforms.get("u_environmentGroundRadius")).toBe(100);
    expect(uniforms.get("u_environmentBackgroundRotation")).toBeCloseTo(0.25);
    expect(()=>createEnvironmentBackgroundUniforms({...background,ground:{captureHeight:1,radius:NaN}})).toThrow();
  } finally { texture.texture?.dispose(); }
});
