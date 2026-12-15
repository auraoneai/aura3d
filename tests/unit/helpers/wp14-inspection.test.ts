import { describe, expect, it } from "vitest";
import { helpers } from "../../../packages/engine/src/agent-api/nodes/helpers.js";
import { texture, type TextureHandle } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { AnimationTrack } from "../../../packages/animation/src/AnimationTrack.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { bindAuthoredLight, createProductionRuntimeCollectedLight, descriptorToAuraLightData, physicalLightDescriptor, updateRuntimeLight } from "../../../packages/engine/src/agent-api/compiler/lights.js";
import { setLiveNodeReader, publishFrameCollected } from "../../../packages/engine/src/contracts/liveLines.js";
import { evaluateSH9Irradiance, evaluateSH9Radiance, Texture } from "@aura3d/rendering";
import type { AuraApp, AuraLightNode, AuraLineNode, AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types.js";

function harness() {
  let offset = 2;
  const target = {
    id: "box", visible: true, position: [0,0,0] as const, setPosition() {},
    getWorldQuaternion: () => [0,0,Math.SQRT1_2,Math.SQRT1_2] as const,
    traverseAncestors(fn: (node: unknown) => void) {
      fn({ localToWorld: ([x,y,z]: AuraVec3) => [offset-y,x,z] });
    }
  };
  const handles = new Map<string, unknown>([["box", target]]);
  const app = {
    camera: { presented: () => ({ position: [0,0,5], target: [0,0,0], fov: 90 }) }, canvas: { height: 500 },
    nodes: {
      get: (id:string) => handles.get(id), has: (id:string) => handles.has(id),
      add(node: AuraLineNode) {
        const handle = { id: node.runtime!.id!, tags: node.runtime!.tags, visible: true };
        handles.set(handle.id, handle);
        return handle;
      },
      remove: (id:string) => handles.delete(id)
    }
  } as unknown as AuraApp;
  return { app, target, move() { offset++; publishFrameCollected(app.nodes, () => undefined); } };
}

describe("WP14 inspection helpers", () => {
  it("774 samples a clip and four pixel markers under a moving parent", () => {
    const h = harness();
    setLiveNodeReader(() => ({ kind: "primitive" }));
    const track = new AnimationTrack({ target: "box.position", valueType: "vector3",
      keyframes: [0,1,2,3].map(time => ({ time, value: [time,0,0] as const })) });
    const path = helpers.animationPathOf(h.app, "box", { duration: 3, tracks: [track] }, { markerSize: 10 });
    expect(path.segmentCount).toBe(108);
    expect(path.positions[199]).toEqual([2,3,0]);
    expect(path.positions[201]![0]-path.positions[200]![0]).toBeCloseTo(.2);
    h.move();
    expect(path.positions[99]).toEqual([3,1.5,0]);
    expect(track.sample(1)).toEqual([1,0,0]);
    path.dispose();
    expect(h.app.nodes.has(path.id)).toBe(false);
  });

  it("778 tracks emitter rotation and half angles", () => {
    const h = harness();
    const pose = { position: {x:0,y:0,z:0}, orientation: {x:1,y:0,z:0}, velocity: {x:0,y:0,z:0} };
    const fan = helpers.audioOf(h.app, { pose, getDirectionalCone: () => ({ innerAngle:60, outerAngle:120, outerGain:.1 }) });
    expect(fan.positions[0]![0]).toBeCloseTo(Math.cos(Math.PI/6));
    pose.orientation = {x:0,y:0,z:-1};
    h.move();
    expect(fan.positions[0]![2]).toBeCloseTo(-Math.cos(Math.PI/6));
    expect(fan.positions.at(-1)![2]).toBeCloseTo(-.5);
    fan.dispose();
  });

  it("780 keeps a 4 by 1 light and its glyph in the same rolled parent frame", () => {
    const h = harness();
    const node: AuraLightNode & { runtime: { id: string } } = {kind:"light", light:"rect", intensity:1, width:4, height:1, runtime:{id:"box"}};
    setLiveNodeReader(() => node);
    const staticFrame = descriptorToAuraLightData(physicalLightDescriptor({ ...node, rotation:[0,0,Math.PI/2] }, "rect")!);
    expect(Math.abs(staticFrame.right![1])).toBeCloseTo(1);
    const light = bindAuthoredLight(createProductionRuntimeCollectedLight({kind:"rect-area", color:[1,1,1], position:[0,0,0], direction:[0,0,-1], intensity:1, range:1,
      name:"lamp", shadowPriority:0, shadowRequested:false, authoredLight:"rect", spotAngle:0, penumbra:0 },false),
      node, 0, () => [0,0,-1]);
    updateRuntimeLight(node, h.target, [light], 0);
    const glyph = helpers.lightOf(h.app,"box");
    expect(Math.abs(light.right![1])).toBeCloseTo(1);
    expect(Math.abs(glyph.positions[0]![1])).toBeCloseTo(2);
    expect(Math.abs(glyph.positions[0]![0])).toBeCloseTo(.5);
    glyph.dispose();
  });

  it.each(["radiance","irradiance"] as const)("775–776 shares a sphere and evaluates each cell's %s", mode => {
    const coefficients = Array.from({length:8}, (_,i) => Float32Array.from({length:27}, (_,k) => (k+1)*(i+1)/1000));
    const grid = helpers.probeGridShaded({ min:[0,0,0], max:[1,1,1], divisions:[2,2,2], coefficients, mode });
    const spec = grid.toJSON();
    expect(spec.instances).toHaveLength(8);
    expect(spec.instances![7]!.position).toEqual([1,1,1]);
    const custom = spec.material!.custom!;
    createCustomShaderMaterial(custom);
    const map = (custom.uniforms!.lobes as { value: TextureHandle }).value.texture;
    for (let i=0;i<8;i++) for (const [x,y,z] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const) {
      const p = [1,y,z,x,x*y,y*z,3*z*z-1,x*z,x*x-y*y];
      const ref = mode === "radiance" ? evaluateSH9Radiance(coefficients[i]!,x,y,z) : evaluateSH9Irradiance(coefficients[i]!,[x,y,z]);
      ref.forEach((v,c) => expect(p.reduce((s,t,k) => s+t*map.data![i*36+k*4+c]!,0)).toBeCloseTo(v,5));
    }
    grid.dispose();
    expect(map.disposed).toBe(true);
  });

  it.each(["radiance", "irradiance"] as const)("776 probeShaded places one shaded probe for %s, validates inputs, and disposes its SH texture", mode => {
    const coefficients = Float32Array.from({ length: 27 }, (_, k) => (k + 1) / 100);
    const probe = helpers.probeShaded({ center: [2, -1, 3], radius: 0.35, name: "single-probe", mode, coefficients });
    const spec = probe.toJSON();
    expect(spec.name).toBe("single-probe");
    expect(spec.castShadow).toBe(false);
    expect(spec.receiveShadow).toBe(false);
    expect(spec.instances).toEqual([{ position: [2, -1, 3], scale: 0.7 }]);
    const custom = spec.material!.custom!;
    createCustomShaderMaterial(custom);
    const map = (custom.uniforms!.lobes as { value: TextureHandle }).value.texture;
    for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
      const ref = mode === "radiance" ? evaluateSH9Radiance(coefficients, x, y, z) : evaluateSH9Irradiance(coefficients, [x, y, z]);
      ref.forEach((v, c) => expect(basis.reduce((s, t, k) => s + t * map.data![k * 4 + c]!, 0)).toBeCloseTo(v, 5));
    }
    probe.dispose();
    expect(map.disposed).toBe(true);
    expect(() => probe.dispose()).not.toThrow();

    // Default center/radius/mode and invalid input rejection.
    const defaulted = helpers.probeShaded({ coefficients });
    expect(defaulted.toJSON().instances).toEqual([{ position: [0, 0, 0], scale: 0.2 }]);
    defaulted.dispose();
    expect(() => helpers.probeShaded({ center: [Number.NaN, 0, 0], coefficients })).toThrow(RangeError);
    expect(() => helpers.probeShaded({ radius: 0, coefficients })).toThrow(RangeError);
    expect(() => helpers.probeShaded({ mode: "invalid" as "radiance", coefficients })).toThrow(RangeError);
    expect(() => helpers.probeShaded({ coefficients: new Float32Array(9) })).toThrow(RangeError);
  });

  it("781 previews CPU and borrowed layers and mips with separate ownership", () => {
    const cpu = helpers.textureQuad({ source:{ width:1,height:1,data:new Uint8Array([1,2,3,4]) } });
    const upload = (cpu.toJSON().material!.custom!.uniforms!.previewMap as { value: TextureHandle }).value;
    cpu.dispose();
    expect(upload.texture.disposed).toBe(true);
    const array = texture.dataArray({ width:1,height:1,depth:2,data:new Uint8Array(8) });
    const quad = helpers.textureQuad({ source:array, layer:1, channel:"a", exposure:2 });
    const shader = quad.toJSON().material!.custom!;
    createCustomShaderMaterial(shader);
    expect(shader.glsl.fragment).toContain("ivec3(p,1)");
    expect(shader.wgsl!.fragment).toContain("textureLoad(u_previewMapTexture,p,1,0)");
    quad.dispose();
    expect(array.texture.disposed).toBe(false);
    array.dispose();
    const image = new Texture({ width:2,height:2,format:"rgba8",mipLevels:[
      {width:2,height:2,data:new Uint8Array(16)},{width:1,height:1,data:new Uint8Array(4)}] });
    const mip = helpers.textureQuad({source:image,mip:1,transfer:"srgb"});
    expect(mip.toJSON().material!.custom!.glsl.fragment).toContain("texelFetch(previewMap,p,1)");
    mip.dispose();
    image.dispose();
  });
});
