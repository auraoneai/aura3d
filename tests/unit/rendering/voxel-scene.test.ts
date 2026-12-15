import { describe, expect, it } from "vitest";
import { Scene } from "@aura3d/scene";
import { AdvancedLightingState } from "../../../packages/engine/src/agent-api/app/advancedLightingState";
import { VoxelIndirectLighting, type VoxelSceneSource } from "../../../packages/rendering/src/lighting/VoxelIndirectLighting";

function room() {
  const scene = new Scene();
  const wall = scene.createMesh({ renderable: { geometry: "quad", material: "black" } });
  const panel = scene.createMesh({ renderable: { geometry: "panel", material: "lamp" } });
  scene.root.addChild(wall);
  scene.root.addChild(panel);
  wall.transform.setPosition(0, 0, 8.5);
  panel.transform.setPosition(0, 0, 4.5);
  const indices = [0,1,2,0,2,3];
  const emission: [number,number,number] = [4,2,1];
  const source: VoxelSceneSource = {
    scene, geometry: key => ({ positions: key === "quad" ? [0,0,0,16,0,0,16,16,0,0,16,0] : [5,5,0,11,5,0,11,11,0,5,11,0], indices }),
    surface: key => ({ radiance: key === "lamp" ? emission : [0,0,0] })
  };
  return { panel, wall, source, indices, emission };
}

const bounds = { min: [0,0,0], max: [16,16,16] } as const;

describe("incremental scene voxel lighting", () => {
  it.each(["low", "medium", "high"] as const)("tracks moving emitters before frame capture with %s memory limits", quality => {
    const { source, panel, wall, emission } = room();
    source.scene.root.addChild(source.scene.createMesh({ renderable: { geometry: "quad", material: "black" } }));
    const volume = new VoxelIndirectLighting({ bounds, quality });
    const state = new AdvancedLightingState();
    state.setInvalidator(() => {});
    state.installConsumer({ validateIndirect() {}, validateLightmap() {} });
    const detach = state.attachIndirect({ kind: "voxel", volume, scene: source });
    const energy = () => volume.sampleIndirect([8,8,0], [0,0,1])[0];
    const ticket = state.captureSnapshot();
    const exposed = energy();
    expect(exposed).toBeGreaterThan(0);
    expect(volume.lastSceneUpdate?.baseBytes).toBe(16 * volume.resolution[0] ** 3);
    expect(volume.lastSceneUpdate?.updateMs).toBeGreaterThanOrEqual(0);
    state.snapshot();
    expect(volume.lastSceneUpdate).toMatchObject({ dirtyBricks: 0, voxelWrites: 0 });
    ticket.assertCurrent();
    panel.transform.setPosition(0,0,12.5);
    state.snapshot();
    const blocked = energy();
    if (process.env.A3D_VOXEL_METRICS === "1") {
      console.info(JSON.stringify({ quality, exposed, blocked, ...volume.lastSceneUpdate }));
    }
    expect(blocked).toBeLessThan(exposed * 0.05);
    expect(volume.lastSceneUpdate!.dirtyBricks).toBeGreaterThan(0);
    expect(volume.lastSceneUpdate!.dirtyBricks).toBeLessThan(volume.lastSceneUpdate!.totalBricks);
    expect(() => ticket.assertCurrent()).toThrow(/STALE/);
    wall.visible = false;
    state.snapshot();
    const uncovered = energy();
    expect(uncovered).toBeGreaterThan(blocked);
    emission[0] *= 2;
    state.snapshot();
    expect(energy()).toBeCloseTo(uncovered * 2);
    detach();
    panel.visible = false;
    state.snapshot();
    expect(energy()).toBeCloseTo(uncovered * 2);
    state.dispose();
    volume.dispose();
  });

  it("keeps overlapping surfaces and partial edge bricks identical to a fresh rebuild", () => {
    const { source, panel, indices } = room();
    const volume = new VoxelIndirectLighting({ bounds, resolution: [13,14,15] });
    panel.transform.setPosition(0,0,9.9);
    volume.collectScene(source);
    const texture = volume.renderData().texture;
    const before = volume.snapshot();
    indices[0] = 8;
    expect(() => volume.collectScene(source)).toThrow(/index/);
    expect(volume.snapshot()).toEqual(before);
    indices[0] = 0;
    panel.visible = false;
    volume.collectScene(source);
    const fresh = new VoxelIndirectLighting({ bounds, resolution: volume.resolution });
    fresh.collectScene(source);
    expect(volume.snapshot().rgba).toEqual(fresh.snapshot().rgba);
    expect(volume.renderData().texture).toBe(texture);
    expect(texture.getMipLevel(0)?.data).toEqual(fresh.renderData().texture.getMipLevel(0)?.data);
    volume.clear();
    volume.collectScene(source);
    expect(volume.snapshot().rgba).toEqual(fresh.snapshot().rgba);
    volume.dispose();
    fresh.dispose();
  });
});
