import { afterEach, expect, it, vi } from "vitest";
import { openXRDevicePresentation } from "../../../packages/engine/src/agent-api/xr/XRDevicePresentation";
import { identityMat4 } from "@aura3d/scene";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { preparedGeneratedStaticUnlitPair } from "./static-generated-unlit-fake-webgl";

afterEach(() => { vi.unstubAllGlobals(); });

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

it("selects the exact second-eye VP in generated opaque geometry and declines mono batch tickets", () => {
  const { device, generated, commands, ticket, gl, nativeDraws, dispose } = preparedGeneratedStaticUnlitPair();
  try {
    generated.reflect = (record, defaults) => record.vertex.includes("u_xrRightVP") ? {
      ...defaults, uniforms: [...defaults.uniforms, { name: "u_xrRightVP", type: gl.FLOAT_MAT4, size: 1 }]
    } : defaults;
    const before = nativeDraws.length;
    const right = [0.8, 0, 0, 0, 0, 0.9, 0, 0, 0.05, 0, -1, -1, -0.025, 0, -0.2, 0];
    expect(device.withXRMultiview(identity, () => {
      expect(device.submitStaticGeneratedUnlitPair(ticket, { onAttempt: vi.fn(), onSubmitted: vi.fn() })).toBe("declined");
      device.draw(commands[0]);
    }, right)).toBe(true);
    expect(nativeDraws).toHaveLength(before + 1);
    const draw = nativeDraws.at(-1)!;
    expect(draw.program?.shaders[0]?.source).toContain("gl_ViewID_OVR == 0u ? u_viewProjection : u_xrRightVP");
    expect(draw.uniforms.get("u_xrRightVP")).toEqual(new Float32Array(right));
    expect(device.withXRMultiview(identity, () => {
      device.draw({ ...commands[0], renderState: { ...commands[0].renderState!, blend: true } });
    }, right)).toBe(false);
    expect(device.withXRMultiview(identity, () => {
      expect(device.declineXRMultiview()).toBe(true);
      device.draw(commands[0]);
    }, right)).toBe(false);
    expect(nativeDraws).toHaveLength(before + 1);
    expect(device.declineXRMultiview()).toBe(false);
    device.draw(commands[0]);
    device.draw(commands[0]);
    expect(nativeDraws).toHaveLength(before + 3);
    expect(nativeDraws.at(-1)?.uniforms.has("u_xrRightVP")).toBe(false);
    device.endFrame();
  } finally { dispose(); }
});

it("rechecks the extension across compatibility and restores, and replays incomplete or incompatible pairs", async () => {
  const attach = vi.fn();
  const ext = { MAX_VIEWS_OVR: 8, framebufferTextureMultiviewOVR: attach };
  let supported = true, limit = 1;
  const gl = {
    getExtension: () => supported ? ext : null, getParameter: () => limit,
    makeXRCompatible: vi.fn(async () => { supported = false; }),
    isContextLost: () => false, createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(),
    framebufferTextureLayer: vi.fn(), checkFramebufferStatus: vi.fn(() => 1), FRAMEBUFFER_COMPLETE: 1,
    FRAMEBUFFER: 11, COLOR_ATTACHMENT0: 12, DEPTH_ATTACHMENT: 13
  };
  const viewport = { x: 0, y: 0, width: 40, height: 40 };
  const colorTexture = {}, depthStencilTexture = {};
  const eyes = [
    { eye: "left", projectionMatrix: identity, transform: { matrix: identity } },
    { eye: "right", projectionMatrix: identity, transform: { matrix: [...identity.slice(0, 12), 0.125, 0, 0, 1] } }
  ] as const;
  vi.stubGlobal("XRWebGLBinding", class {
    createProjectionLayer() { return {}; }
    getViewSubImage(_layer: unknown, view: typeof eyes[number]) {
      return { viewport, colorTexture, depthStencilTexture, textureWidth: 40, textureHeight: 40, imageIndex: view.eye === "left" ? 2 : 3 };
    }
  });
  const device = {
    xrGLContext: gl as unknown as WebGL2RenderingContext,
    setViewport: vi.fn(), resetViewport: vi.fn(), setExternalFramebuffer: vi.fn(),
    withXRMultiview: vi.fn((_transform: readonly number[], draw: () => void, right: readonly number[]) => {
      expect(right[12]).toBe(-0.125);
      draw();
      return true;
    })
  };
  const session = { enabledFeatures: ["layers"], updateRenderState: vi.fn() };
  const open = () => openXRDevicePresentation(device, session, "webgl-multiview", {});
  expect(await open()).toBeNull();
  limit = 2;
  expect(await open()).toBeNull();
  expect(session.updateRenderState).not.toHaveBeenCalled();
  supported = true;
  gl.makeXRCompatible.mockResolvedValue(undefined);
  const driver = (await open())!;
  const render = vi.fn();
  driver.draw(eyes, render);
  expect(render).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledWith(11, 12, colorTexture, 0, 2, 2);
  expect(attach).toHaveBeenCalledWith(11, 13, depthStencilTexture, 0, 2, 2);
  gl.checkFramebufferStatus.mockReturnValueOnce(0);
  driver.draw(eyes, render);
  driver.draw(eyes, render, { eyeMasks: { left: 1, right: 2 } });
  driver.draw([{ ...eyes[0], projectionMatrix: Array(16).fill(0) }, eyes[1]], render);
  supported = false;
  driver.draw(eyes, render);
  expect(render).toHaveBeenCalledTimes(9);
  expect(device.withXRMultiview).toHaveBeenCalledTimes(1);
  expect(gl.framebufferTextureLayer).toHaveBeenCalledTimes(16);
  expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(5);
  driver.dispose();
});

it("requests a stereo replay before first-eye culling can lose a right-only marker", async () => {
  const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
  const geometry = Geometry.triangle(), material = new UnlitMaterial();
  const modelMatrix = identityMat4();
  modelMatrix[12] = 3;
  const source = { frustumCulling: true, xrViewId: "left", renderItems: [{ geometry, material, modelMatrix }] };
  const decline = vi.fn(() => true);
  const begin = vi.spyOn(renderer.device, "beginFrame");
  renderer.device.declineXRMultiview = decline;
  try {
    renderer.render(source, { viewProjectionMatrix: identityMat4() });
    expect(decline).toHaveBeenCalledOnce();
    expect(begin).not.toHaveBeenCalled();
    decline.mockReturnValue(false);
    const right = identityMat4();
    right[12] = -3;
    expect(renderer.render(source, { viewProjectionMatrix: identityMat4() }).visibleObjects).toBe(0);
    expect(renderer.render({ ...source, xrViewId: "right" }, { viewProjectionMatrix: right }).visibleObjects).toBe(1);
  } finally {
    renderer.dispose();
    geometry.dispose();
    material.dispose();
  }
});
