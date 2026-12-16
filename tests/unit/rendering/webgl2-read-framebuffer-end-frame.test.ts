import { describe, expect, it } from "vitest";
import { WebGL2Device, type WebGL2RenderTarget } from "../../../packages/rendering/src/WebGL2Device";

function createWebGL2FramebufferFixture() {
  const constants = new Map<string, number>([
    ["NO_ERROR", 0], ["NONE", 0], ["COLOR_ATTACHMENT0", 0x8ce0], ["DRAW_BUFFER0", 0x8825],
    ["COLOR_BUFFER_BIT", 0x4000], ["DEPTH_BUFFER_BIT", 0x0100], ["STENCIL_BUFFER_BIT", 0x0400],
    ["FRAMEBUFFER", 0x8d40], ["READ_FRAMEBUFFER", 0x8ca8], ["DRAW_FRAMEBUFFER", 0x8ca9],
    ["FRAMEBUFFER_BINDING", 0x8ca6], ["DRAW_FRAMEBUFFER_BINDING", 0x8ca6], ["READ_FRAMEBUFFER_BINDING", 0x8caa],
    ["FRAMEBUFFER_COMPLETE", 0x8cd5]
  ]);
  const constant = (name: string): number => {
    if (!constants.has(name)) constants.set(name, 0x2000 + constants.size);
    return constants.get(name)!;
  };
  let nextId = 0;
  const create = (kind: string) => ({ id: ++nextId, kind });
  let drawFramebuffer: unknown = null;
  let readFramebuffer: unknown = null;
  let renderbuffer: unknown = null;
  let activeTexture = constant("TEXTURE0");
  const textureBindings = new Map<number, unknown>();
  const enabled = new Set<number>();
  const readPixelsBindings: unknown[] = [];

  const overrides: Record<string, unknown> = {
    drawingBufferWidth: 16,
    drawingBufferHeight: 16,
    getError: () => 0,
    isContextLost: () => false,
    getExtension: (name: string) => (name === "EXT_color_buffer_float" ? {} : null),
    getContextAttributes: () => ({ stencil: true }),
    fenceSync: () => create("Sync"),
    clientWaitSync: () => constant("ALREADY_SIGNALED"),
    flush: () => {},
    deleteSync: () => {},
    getParameter: (name: number) => {
      if (name === constant("MAX_SAMPLES")) return 4;
      if (name === constant("MAX_VERTEX_ATTRIBS")) return 16;
      if (name === constant("MAX_COLOR_ATTACHMENTS") || name === constant("MAX_DRAW_BUFFERS")) return 4;
      if (name === constant("ACTIVE_TEXTURE")) return activeTexture;
      if (name === constant("TEXTURE_BINDING_2D")) return textureBindings.get(constant("TEXTURE_2D")) ?? null;
      if (name === constant("FRAMEBUFFER_BINDING") || name === constant("DRAW_FRAMEBUFFER_BINDING")) return drawFramebuffer;
      if (name === constant("READ_FRAMEBUFFER_BINDING")) return readFramebuffer;
      if (name === constant("RENDERBUFFER_BINDING")) return renderbuffer;
      return 0;
    },
    bindFramebuffer: (target: number, value: unknown) => {
      if (target === constant("FRAMEBUFFER")) {
        readFramebuffer = value;
        drawFramebuffer = value;
      } else if (target === constant("READ_FRAMEBUFFER")) {
        readFramebuffer = value;
      } else if (target === constant("DRAW_FRAMEBUFFER")) {
        drawFramebuffer = value;
      }
    },
    bindRenderbuffer: (_target: number, value: unknown) => { renderbuffer = value; },
    bindTexture: (target: number, value: unknown) => { textureBindings.set(target, value); },
    activeTexture: (value: number) => { activeTexture = value; },
    enable: (cap: number) => { enabled.add(cap); },
    disable: (cap: number) => { enabled.delete(cap); },
    isEnabled: (cap: number) => enabled.has(cap),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    invalidateFramebuffer: () => {},
    blitFramebuffer: () => {},
    readPixels: () => { readPixelsBindings.push(readFramebuffer); }
  };

  const gl = new Proxy({}, {
    get(_target, property) {
      const name = String(property);
      if (name in overrides) return overrides[name];
      if (/^[A-Z0-9_]+$/.test(name)) return constant(name);
      if (name.startsWith("create")) return () => create(name.slice(6));
      return () => {};
    }
  }) as WebGL2RenderingContext;

  const canvas = { getContext: () => gl, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  return {
    device,
    gl,
    readPixelsBindings,
    get readFramebuffer() { return readFramebuffer; },
    get drawFramebuffer() { return drawFramebuffer; },
    resolve: (target: WebGL2RenderTarget, discardMultisample = false) =>
      (device as unknown as { resolveMultisampleTarget(t: WebGL2RenderTarget, discard?: boolean): void }).resolveMultisampleTarget(target, discardMultisample)
  };
}

describe("WebGL2Device READ_FRAMEBUFFER cleanup across multisample resolve and endFrame", () => {
  it("resets both READ_FRAMEBUFFER and DRAW_FRAMEBUFFER to defaultFramebuffer (null) at endFrame after MSAA resolve", () => {
    const f = createWebGL2FramebufferFixture();
    try {
      const msaa = f.device.createRenderTarget({ width: 16, height: 16, format: "rgba8", depth: true, sampleCount: 4 }) as WebGL2RenderTarget;
      f.device.beginFrame(16, 16);
      f.device.setRenderTarget(msaa);
      f.device.clear([0.1, 0.2, 0.3, 1]);
      // Resolve while msaa is still active; READ_FRAMEBUFFER would stay on the MSAA FBO without endFrame cleanup.
      f.resolve(msaa, false);
      expect(f.readFramebuffer).toBe(msaa.drawFramebuffer);

      f.device.endFrame();
      expect(f.readFramebuffer).toBeNull();
      expect(f.drawFramebuffer).toBeNull();

      // External caller doing gl.readPixels (e.g. benchmark sync) reads from default canvas FBO (null).
      f.gl.readPixels(0, 0, 1, 1, f.gl.RGBA, f.gl.UNSIGNED_BYTE, new Uint8Array(4));
      expect(f.readPixelsBindings).toEqual([null]);

      // Next frame still rebinds the active render target cleanly (stateCache was kept in sync).
      f.device.beginFrame(16, 16);
      expect(f.drawFramebuffer).toBe(msaa.drawFramebuffer);
      expect(f.readFramebuffer).toBe(msaa.drawFramebuffer);
      f.device.setRenderTarget(null);
      expect(f.drawFramebuffer).toBeNull();
      expect(f.readFramebuffer).toBeNull();
      f.device.endFrame();
      msaa.dispose();
    } finally {
      f.device.dispose();
    }
  });

  it("never leaves a discarded MSAA renderbuffer bound to READ_FRAMEBUFFER after resolveMultisampleTarget(..., true)", () => {
    const f = createWebGL2FramebufferFixture();
    try {
      const msaa = f.device.createRenderTarget({ width: 16, height: 16, format: "rgba8", depth: true, sampleCount: 4 }) as WebGL2RenderTarget;
      f.device.beginFrame(16, 16);
      f.device.setRenderTarget(msaa);
      f.device.clear([0.2, 0.3, 0.4, 1]);
      f.resolve(msaa, true);
      expect(f.readFramebuffer).toBeNull();

      // Second discard path (!needsResolve + multisampleDirty): still restores READ_FRAMEBUFFER to default (null).
      f.device.clear([0.2, 0.3, 0.4, 1]);
      f.resolve(msaa, false);
      expect(msaa.multisampleDirty).toBe(true);
      f.resolve(msaa, true);
      expect(f.readFramebuffer).toBeNull();

      f.device.endFrame();
      expect(f.readFramebuffer).toBeNull();
      expect(f.drawFramebuffer).toBeNull();
      msaa.dispose();
    } finally {
      f.device.dispose();
    }
  });

  it("resets leaked out-of-band READ_FRAMEBUFFER to defaultFramebuffer at endFrame even when stateCache already expects null", () => {
    const f = createWebGL2FramebufferFixture();
    try {
      const leakedFbo = { id: 999, kind: "LeakedMsaaFbo" } as unknown as WebGLFramebuffer;
      f.device.beginFrame(16, 16);
      // Direct GL mutation while stateCache believes null is already bound.
      f.gl.bindFramebuffer(f.gl.READ_FRAMEBUFFER, leakedFbo);
      expect(f.readFramebuffer).toBe(leakedFbo);

      f.device.endFrame();
      expect(f.readFramebuffer).toBeNull();
      expect(f.drawFramebuffer).toBeNull();
    } finally {
      f.device.dispose();
    }
  });

  it("restores external XR framebuffer (defaultFramebuffer) rather than null at endFrame when set", () => {
    const f = createWebGL2FramebufferFixture();
    try {
      const xrFbo = { id: 777, kind: "XrFramebuffer" } as unknown as WebGLFramebuffer;
      const msaa = f.device.createRenderTarget({ width: 16, height: 16, format: "rgba8", depth: true, sampleCount: 4 }) as WebGL2RenderTarget;
      f.device.setExternalFramebuffer(xrFbo, 16, 16);
      f.device.beginFrame(16, 16);
      f.device.setRenderTarget(msaa);
      f.device.clear([0, 0, 0, 1]);
      f.device.endFrame();
      expect(f.readFramebuffer).toBe(xrFbo);
      expect(f.drawFramebuffer).toBe(xrFbo);
      msaa.dispose();
    } finally {
      f.device.dispose();
    }
  });
});
