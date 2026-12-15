import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import type { RendererInput } from "../../../packages/rendering/src/Renderer";
import { postPassLibrary as pass } from "../../../packages/engine/src/agent-api/nodes/effects.passes";
import { drawScenePass } from "../../../packages/engine/src/agent-api/post/scenePass";
import type { PostTargetScope } from "../../../packages/engine/src/agent-api/post/targetScope";

function fixture() {
  const device = new MockRenderDevice();
  const caller = device.createRenderTarget({ width: 16, height: 16 });
  const destination = device.createRenderTarget({ width: 8, height: 8 });
  const shader = device.createShaderProgram({ label: "test", marker: "// test",
    vertex: "// test\nin vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}",
    fragment: "// test\nout vec4 color;void main(){color=vec4(1.0);}" });
  const vertexBuffer = device.createBuffer("vertex", 36);
  device.beginFrame(16, 16);
  device.setRenderTarget(caller);
  device.setViewport(1, 2, 12, 9);
  device.setScissor(3, 4, 5, 6);
  device.setScissorTest(true);
  const depth = device.getDepthConvention();
  const changeDepth = () => device.setDepthConvention({ ...depth, mode: "reversed", clearValue: 0, compare: "greater-equal", biasSign: -1 });
  const checkState = () => {
    expect(device.getRenderTarget()).toBe(caller);
    expect(device.captureState().get("viewport")).toBe("1,2,12,9");
    expect(device.captureState().get("scissor")).toBe("3,4,5,6");
    expect(device.captureState().get("scissorTest")).toBe(true);
    expect(device.getDepthConvention()).toEqual(depth);
  };
  const viewport = { x: 2, y: 1, width: 4, height: 6 };
  const target = { device, destination, viewport, loadOp: "clear", storeOp: "store", inputSpace: "display" } as const;
  const command = { topology: "triangles", vertexCount: 3, vertexBuffer, shader } as const;
  return { device, caller, destination, target, viewport, command, shader, changeDepth, checkState };
}

describe("scoped offscreen pass operations", () => {
  it("submits exactly one fullscreen draw and one geometry draw, restores on throw and expires access", () => {
    const { device, caller, destination, target, viewport, command, shader, changeDepth, checkState } = fixture();
    let retained: PostTargetScope | undefined;
    const clear = vi.spyOn(device, "clearRenderTarget");
    try {
      expect(() => pass.withTarget(target, scope => {
        retained = scope;
        expect(scope.inputSpace).toBe("display");
        scope.fullscreen({ shader, source: caller });
        scope.draw(command);
        changeDepth();
        throw new Error("injected");
      })).toThrow("injected");
      checkState();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(device.drawCommands).toHaveLength(2);
      expect(device.drawCommands[0]!.vertexBuffer.disposed).toBe(true);
      expect(device.drawCommands[0]!.uniforms?.get("u_color")).toMatchObject({ texture: caller.colorTexture });
      expect(device.drawCommands[1]!.vertexBuffer).toBe(command.vertexBuffer);
      expect(device.getDrawViewStates().map(state => state.viewport)).toEqual([viewport, viewport]);
      expect(() => retained!.draw(command)).toThrow(/EXPIRED/);
      expect(() => retained!.fullscreen({ shader })).toThrow(/EXPIRED/);
      expect(destination.disposed).toBe(false);
      pass.withTarget({ ...target, loadOp: "load" }, () => {});
      expect(clear).toHaveBeenCalledTimes(1);
      checkState();
    } finally { device.endFrame(); device.dispose(); }
  });

  it("restores after an actual submission failure and rejects a mismatched input before drawing", () => {
    const { device, target, shader, caller, checkState } = fixture();
    try {
      expect(() => pass.withTarget({ ...target, inputSpace: "linear-hdr" }, s => s.fullscreen({ shader, source: caller }))).toThrow(/INPUT/);
      checkState();
      vi.spyOn(device, "draw").mockImplementationOnce(() => { throw new Error("submission"); });
      expect(() => pass.withTarget(target, s => s.fullscreen({ shader }))).toThrow("submission");
      checkState();
      expect(device.drawCommands).toHaveLength(0);
      expect(() => pass.withTarget({ ...target, storeOp: "discard" as never }, () => {})).toThrow(/OPERATIONS/);
      expect(() => pass.withTarget({ ...target, viewport: { ...target.viewport, x: 8 } }, () => {})).toThrow(/VIEWPORT/);
    } finally { device.endFrame(); device.dispose(); }
  });

  it("declares geometry input space and load/store, scopes the override and restores the borrowed target", () => {
    const { device, destination, viewport, checkState, changeDepth } = fixture();
    const render = vi.fn((input: RendererInput) => {
      device.setRenderTarget(input.target!);
      device.setViewport(2, 1, 4, 6);
      changeDepth();
      throw new Error("geometry");
    });
    const original = { material: { name: "source" } };
    const override = { name: "override" };
    try {
      const draw = pass.draw({ renderer: { device, render }, scene: { renderItems: [original as never] }, camera: {} as never,
        destination, viewKey: "override", viewport, override: override as never, inputSpace: "display", loadOp: "load", storeOp: "store" });
      expect(() => drawScenePass(draw.sceneDraw!)).toThrow("geometry");
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0]![0]).toMatchObject({ source: { renderItems: [{ material: override }] },
        target: destination, viewport, loadOps: { color: "load", depth: "load", stencil: "load" } });
      expect(original.material.name).toBe("source");
      checkState();
    } finally { device.endFrame(); device.dispose(); }
  });
});
