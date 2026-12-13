import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Geometry,
  createPlanarProjectionMatrix,
  Sampler,
  Texture,
  TextureBinding,
  WebGL2Device,
  type DrawCommand
} from "../../../packages/rendering/src";

afterEach(() => { vi.useRealTimers(); });

describe("WebGL2 render-state isolation", () => {
  it("deletes WebGL resource handles on device disposal", async () => {
    vi.useFakeTimers();
    const { canvas, gl } = createFakeWebGL2Canvas();
    gl.state.fenceSignaled = false;
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const indexBuffer = geometry.indexBuffer?.upload(device);
    const shader = device.createShaderProgram({
      label: "resource-deletion-test",
      marker: "@aura3d-test:resource-deletion",
      vertex: `
        #version 300 es
        // @aura3d-test:resource-deletion
        in vec3 a_position;
        void main() {
          gl_Position = vec4(a_position, 1.0);
        }
      `,
      fragment: `
        #version 300 es
        // @aura3d-test:resource-deletion
        precision mediump float;
        out vec4 outColor;
        void main() {
          outColor = vec4(1.0);
        }
      `
    });
    const renderbufferTarget = device.createRenderTarget({ width: 4, height: 4, label: "delete-renderbuffer-target" });
    const depthTextureTarget = device.createRenderTarget({ width: 4, height: 4, label: "delete-depth-texture-target", depth: "texture" });

    device.setRenderTarget(renderbufferTarget);
    device.beginFrame(4, 4);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexFormat: geometry.vertexBuffer.format,
      vertexCount: geometry.vertexBuffer.vertexCount,
      indexBuffer,
      indexType: "uint16",
      indexCount: geometry.indexBuffer?.count,
      shader
    });
    device.endFrame();

    device.setRenderTarget(depthTextureTarget);
    device.dispose();

    expect(gl.state.deletions.buffers).toBeGreaterThanOrEqual(2);
    expect(gl.state.deletions.textures).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(gl.state.deletions.textures).toBe(0);
    gl.state.fenceSignaled = true;
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBeGreaterThanOrEqual(3);
    expect(new Set(gl.state.deletedTextureHandles).size).toBe(gl.state.deletions.textures);
    const textureDeletes = gl.state.deletions.textures;
    device.dispose();
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBe(textureDeletes);
    expect(gl.state.deletions.framebuffers).toBeGreaterThanOrEqual(2);
    expect(gl.state.deletions.renderbuffers).toBeGreaterThanOrEqual(1);
    expect(gl.state.deletions.vertexArrays).toBeGreaterThanOrEqual(1);
    expect(gl.state.deletions.programs).toBeGreaterThanOrEqual(1);
    expect(gl.state.deletions.shaders).toBeGreaterThanOrEqual(2);
  });

  it("reapplies depth, blend, cull, viewport, and framebuffer state instead of leaking prior draws or targets", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const indexBuffer = geometry.indexBuffer?.upload(device);
    const target = device.createRenderTarget({ width: 16, height: 8, label: "state-target" });

    device.setRenderTarget(target);
    device.beginFrame(16, 8);
    expect(gl.state.framebuffer).toBeTruthy();
    expect(gl.state.viewport).toEqual([0, 0, 16, 8]);

    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      indexBuffer,
      indexType: "uint16",
      indexCount: geometry.indexBuffer?.count,
      renderState: {
        depthTest: false,
        depthWrite: false,
        cullMode: "front",
        blend: true,
        depthCompare: "always"
      }
    });
    expect(gl.state.enabled.has(gl.DEPTH_TEST)).toBe(false);
    expect(gl.state.depthMask).toBe(false);
    expect(gl.state.depthFunc).toBe(gl.ALWAYS);
    expect(gl.state.enabled.has(gl.CULL_FACE)).toBe(true);
    expect(gl.state.cullFace).toBe(gl.FRONT);
    expect(gl.state.enabled.has(gl.BLEND)).toBe(true);

    device.draw(opaqueCommand(vertexBuffer, indexBuffer));
    expect(gl.state.enabled.has(gl.DEPTH_TEST)).toBe(true);
    expect(gl.state.depthMask).toBe(true);
    expect(gl.state.depthFunc).toBe(gl.LEQUAL);
    expect(gl.state.enabled.has(gl.CULL_FACE)).toBe(true);
    expect(gl.state.cullFace).toBe(gl.BACK);
    expect(gl.state.enabled.has(gl.BLEND)).toBe(false);
    device.endFrame();

    device.setRenderTarget(null);
    device.beginFrame(32, 18);
    expect(gl.state.framebuffer).toBe(null);
    expect(gl.state.viewport).toEqual([0, 0, 32, 18]);
    device.draw(opaqueCommand(vertexBuffer, indexBuffer));
    device.endFrame();
  });

  it("starts texture uniform binding at unit zero for each draw", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const shader = device.createShaderProgram({
      label: "texture-state-test",
      marker: "@aura3d-test:texture-state",
      vertex: `
        // @aura3d-test:texture-state
        void main() {
          gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
        }
      `,
      fragment: `
        // @aura3d-test:texture-state
        precision mediump float;
        uniform sampler2D u_textureA;
        uniform sampler2D u_textureB;
        out vec4 outColor;
        void main() {
          outColor = texture(u_textureA, vec2(0.5)) + texture(u_textureB, vec2(0.5));
        }
      `
    });
    const textureA = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) });
    const textureB = new Texture({ width: 1, height: 1, data: new Uint8Array([0, 255, 0, 255]) });

    device.beginFrame(8, 8);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      shader,
      uniforms: new Map([
        ["u_textureA", new TextureBinding({ name: "u_textureA", texture: textureA })],
        ["u_textureB", new TextureBinding({ name: "u_textureB", texture: textureB })]
      ])
    });
    expect(gl.state.uniformSamplers.get("u_textureA")).toBe(0);
    expect(gl.state.uniformSamplers.get("u_textureB")).toBe(1);
    expect(gl.state.activeTextureUnit).toBe(1);

    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      shader,
      uniforms: new Map([
        ["u_textureA", new TextureBinding({ name: "u_textureA", texture: textureA })]
      ])
    });
    expect(gl.state.uniformSamplers.get("u_textureA")).toBe(0);
    expect(gl.state.activeTextureUnit).toBe(0);
    device.endFrame();
  });

  it("uploads sRGB textures with WebGL2 sRGB internal formats and leaves linear textures unconverted", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const shader = device.createShaderProgram({
      label: "texture-colorspace-test",
      marker: "@aura3d-test:texture-colorspace",
      vertex: `
        // @aura3d-test:texture-colorspace
        void main() {
          gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
        }
      `,
      fragment: `
        // @aura3d-test:texture-colorspace
        precision mediump float;
        uniform sampler2D u_albedo;
        uniform sampler2D u_normal;
        out vec4 outColor;
        void main() {
          outColor = texture(u_albedo, vec2(0.5)) + texture(u_normal, vec2(0.5));
        }
      `
    });
    const albedo = new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([180, 120, 60, 255]) });
    const normal = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) });

    device.beginFrame(8, 8);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      shader,
      uniforms: new Map([
        ["u_albedo", new TextureBinding({ name: "u_albedo", texture: albedo, expectedColorSpace: "srgb" })],
        ["u_normal", new TextureBinding({ name: "u_normal", texture: normal, expectedColorSpace: "linear" })]
      ])
    });
    device.endFrame();

    expect(gl.state.textureUploads.map((upload) => upload.internalFormat)).toEqual([gl.SRGB8_ALPHA8, gl.RGBA]);
  });

  it.each([
    { min: "linear-mipmap-linear", mag: "linear", glMin: "LINEAR_MIPMAP_LINEAR", glMag: "LINEAR", anisotropy: 8 },
    { min: "nearest-mipmap-linear", mag: "nearest", glMin: "NEAREST_MIPMAP_LINEAR", glMag: "NEAREST", anisotropy: undefined },
    { min: "linear-mipmap-nearest", mag: "linear", glMin: "LINEAR_MIPMAP_NEAREST", glMag: "LINEAR", anisotropy: undefined }
  ] as const)("binds $min/$mag with compatible anisotropy", ({ min, mag, glMin, glMag, anisotropy }) => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const extension = { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff };
    const getParameter = gl.getParameter.bind(gl);
    Object.assign(gl, {
      getExtension: (name: string) => name === "EXT_texture_filter_anisotropic" ? extension : null,
      getParameter: (parameter: number) => parameter === extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT ? 16 : getParameter(parameter)
    });
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const shader = device.createShaderProgram({
      label: "mipmap-sampler-test",
      marker: "@aura3d-test:mipmap-sampler",
      vertex: `
        // @aura3d-test:mipmap-sampler
        void main() {
          gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
        }
      `,
      fragment: `
        // @aura3d-test:mipmap-sampler
        precision mediump float;
        uniform sampler2D u_albedo;
        out vec4 outColor;
        void main() {
          outColor = texture(u_albedo, vec2(0.5));
        }
      `
    });
    const texture = new Texture({ width: 2, height: 2, data: new Uint8Array(16) });

    device.beginFrame(8, 8);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      shader,
      uniforms: new Map([
        ["u_albedo", new TextureBinding({
          name: "u_albedo",
          texture,
          sampler: new Sampler({ minFilter: min, magFilter: mag, maxAnisotropy: 8 })
        })]
      ])
    });
    device.endFrame();

    expect(gl.state.samplerParameters).toContainEqual({ parameter: gl.TEXTURE_MIN_FILTER, value: gl[glMin] });
    expect(gl.state.samplerParameters).toContainEqual({ parameter: gl.TEXTURE_MAG_FILTER, value: gl[glMag] });
    expect(gl.state.samplerParameters.find(entry => entry.parameter === extension.TEXTURE_MAX_ANISOTROPY_EXT)?.value).toBe(anisotropy);
  });

  it("does not leak active texture state while allocating render targets", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const sentinelTexture = { id: "sentinel-texture" };

    gl.activeTexture(gl.TEXTURE0 + 3);
    gl.bindTexture(gl.TEXTURE_2D, sentinelTexture as WebGLTexture);
    const target = device.createRenderTarget({ width: 8, height: 8, label: "texture-state-target" });

    expect(target.label).toBe("texture-state-target");
    expect(gl.state.activeTextureUnit).toBe(3);
    expect(gl.state.textureBindings.get(3)).toBe(sentinelTexture);
  });

  it("does not leak framebuffer or renderbuffer bindings while allocating render targets", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const sentinelFramebuffer = { id: "sentinel-framebuffer" };
    const sentinelRenderbuffer = { id: "sentinel-renderbuffer" };

    gl.bindFramebuffer(gl.FRAMEBUFFER, sentinelFramebuffer as WebGLFramebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, sentinelRenderbuffer as WebGLRenderbuffer);
    const target = device.createRenderTarget({ width: 8, height: 8, label: "framebuffer-state-target" });

    expect(target.label).toBe("framebuffer-state-target");
    expect(gl.state.framebuffer).toBe(sentinelFramebuffer);
    expect(gl.state.renderbuffer).toBe(sentinelRenderbuffer);
  });

  it("allocates sampleable depth texture targets without falling back to renderbuffers", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const sentinelTexture = { id: "sentinel-depth-texture" };

    gl.activeTexture(gl.TEXTURE0 + 4);
    gl.bindTexture(gl.TEXTURE_2D, sentinelTexture as WebGLTexture);
    const target = device.createRenderTarget({ width: 8, height: 8, label: "sampleable-depth-target", depth: "texture" });

    expect(target.depthTexture).toMatchObject({
      width: 8,
      height: 8,
      format: "depth24",
      label: "sampleable-depth-target-depth"
    });
    expect(gl.state.framebufferTextureAttachments.some((entry) => entry.attachment === gl.DEPTH_STENCIL_ATTACHMENT)).toBe(true);
    expect(gl.state.framebufferRenderbufferAttachments.some((entry) => entry.attachment === gl.DEPTH_STENCIL_ATTACHMENT)).toBe(false);
    expect(gl.state.activeTextureUnit).toBe(4);
    expect(gl.state.textureBindings.get(4)).toBe(sentinelTexture);
  });

  it("allocates and resolves a four-sample offscreen color and depth target", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const target = device.createRenderTarget({
      width: 8,
      height: 8,
      label: "multisample-target",
      sampleCount: 4
    });

    expect(target.sampleCount).toBe(4);
    expect(gl.state.multisampleAllocations).toEqual([
      { samples: 4, internalFormat: gl.RGBA8, width: 8, height: 8 },
      { samples: 4, internalFormat: gl.DEPTH24_STENCIL8, width: 8, height: 8 }
    ]);
    device.beginFrame(8, 8);
    device.setRenderTarget(target);
    device.clear([0, 0, 0, 1]);
    device.setRenderTarget(null);
    device.endFrame();
    expect(gl.state.framebufferBlits).toContainEqual({
      mask: gl.COLOR_BUFFER_BIT,
      filter: gl.NEAREST
    });
    expect(device.getDiagnostics().maxRenderTargetSampleCount).toBe(4);
    device.dispose();
  });

  it("keeps default depth render targets on renderbuffers unless callers request depth textures", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const target = device.createRenderTarget({ width: 8, height: 8, label: "default-depth-target" });

    expect(target.depthTexture).toBeUndefined();
    expect(gl.state.framebufferRenderbufferAttachments.some((entry) => entry.attachment === gl.DEPTH_STENCIL_ATTACHMENT)).toBe(true);
  });

  it("binds renderer-owned sampleable depth textures without attempting an rgba upload", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const target = device.createRenderTarget({ width: 8, height: 8, label: "sample-depth-bind", depth: "texture" });
    const shader = device.createShaderProgram({
      label: "sample-depth-bind-shader",
      marker: "@aura3d-test:sample-depth-bind",
      vertex: `
        // @aura3d-test:sample-depth-bind
        void main() {
          gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
        }
      `,
      fragment: `
        // @aura3d-test:sample-depth-bind
        precision mediump float;
        uniform sampler2D u_sceneDepth;
        out vec4 outColor;
        void main() {
          outColor = vec4(texture(u_sceneDepth, vec2(0.5)).rrr, 1.0);
        }
      `
    });

    expect(target.depthTexture).toBeDefined();
    device.beginFrame(8, 8);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      shader,
      uniforms: new Map([
        ["u_sceneDepth", new TextureBinding({ name: "u_sceneDepth", texture: target.depthTexture!, required: true })]
      ])
    });
    device.endFrame();

    expect(gl.state.uniformSamplers.get("u_sceneDepth")).toBe(0);
    expect(gl.state.depthTextureUploadAttempts).toBe(1);
  });

  it("does not leak active texture state while uploading render-target pixels", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const target = device.createRenderTarget({ width: 2, height: 2, label: "pixel-upload-target" });
    const sentinelTexture = { id: "sentinel-upload-texture" };

    gl.activeTexture(gl.TEXTURE0 + 2);
    gl.bindTexture(gl.TEXTURE_2D, sentinelTexture as WebGLTexture);
    device.writeRenderTargetPixels(target, new Uint8Array(2 * 2 * 4));

    expect(gl.state.activeTextureUnit).toBe(2);
    expect(gl.state.textureBindings.get(2)).toBe(sentinelTexture);
  });

  it("runs LDR bloom as bright, ping-pong blur, and LUT composite fullscreen stages", async () => {
    vi.useFakeTimers();
    const { canvas, gl } = createFakeWebGL2Canvas();
    gl.state.fenceSignaled = false;
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 4, height: 2, label: "native-bloom-source" });
    const output = device.createRenderTarget({ width: 4, height: 2, label: "native-bloom-output" });
    const sentinelUnit1 = { id: "sentinel-unit-1" };
    const sentinelUnit2 = { id: "sentinel-unit-2" };
    const sentinelUnit4 = { id: "sentinel-unit-4" };

    gl.activeTexture(gl.TEXTURE0 + 1);
    gl.bindTexture(gl.TEXTURE_2D, sentinelUnit1 as WebGLTexture);
    gl.activeTexture(gl.TEXTURE0 + 2);
    gl.bindTexture(gl.TEXTURE_2D, sentinelUnit2 as WebGLTexture);
    gl.activeTexture(gl.TEXTURE0 + 4);
    gl.bindTexture(gl.TEXTURE_2D, sentinelUnit4 as WebGLTexture);

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "bloom", options: { threshold: 0.73, intensity: 0.45, radius: 2 } },
        { name: "tone-mapping", options: { exposure: 1.08, operator: "filmic" } }
      ],
      outputTarget: output,
      toneMappingDefaults: { outputColorSpace: "srgb" }
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources).toHaveLength(5);
    expect(drawSources[0]).toContain("u_brightLut");
    expect(drawSources[1]).toContain("u_horizontal");
    expect(drawSources[2]).toContain("u_horizontal");
    expect(drawSources[3]).toContain("u_compositeLut");
    expect(drawSources[4]).toContain("u_hasToneMapping");
    expect(gl.state.fullscreenDraws[0]?.framebuffer).toBe(gl.state.fullscreenDraws[2]?.framebuffer);
    expect(gl.state.fullscreenDraws[1]?.framebuffer).toBe(gl.state.fullscreenDraws[3]?.framebuffer);
    expect(gl.state.fullscreenDraws[0]?.framebuffer).not.toBe(gl.state.fullscreenDraws[1]?.framebuffer);
    expect(gl.state.fullscreenDraws[4]?.framebuffer).toBe(gl.state.framebuffer);

    expect(gl.state.textureUploads).toContainEqual(expect.objectContaining({
      internalFormat: gl.RGBA8,
      width: 2048,
      height: 256,
      dataLength: 2048 * 256 * 4
    }));
    expect(gl.state.textureUploads).toContainEqual(expect.objectContaining({
      internalFormat: gl.RGBA8,
      width: 256,
      height: 256,
      dataLength: 256 * 256 * 4
    }));
    expect(gl.state.activeTextureUnit).toBe(4);
    expect(gl.state.textureBindings.get(1)).toBe(sentinelUnit1);
    expect(gl.state.textureBindings.get(2)).toBe(sentinelUnit2);
    expect(gl.state.textureBindings.get(4)).toBe(sentinelUnit4);

    device.dispose();
    expect(gl.state.deletions.programs).toBeGreaterThanOrEqual(4);
    const beforeFence = gl.state.deletions.textures;
    await vi.advanceTimersByTimeAsync(0);
    expect(gl.state.deletions.textures).toBe(beforeFence);
    gl.state.fenceSignaled = true;
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBeGreaterThanOrEqual(6);
    expect(new Set(gl.state.deletedTextureHandles).size).toBe(gl.state.deletions.textures);
    const textureDeletes = gl.state.deletions.textures;
    device.dispose();
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBe(textureDeletes);
    expect(gl.state.deletions.framebuffers).toBeGreaterThanOrEqual(4);
  });

  it("keeps cinematic bloom centered across the complete mip pyramid and full-size presentation", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 640, height: 360, label: "cinematic-bloom-source" });
    const output = device.createRenderTarget({ width: 640, height: 360, label: "cinematic-bloom-output" });

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "bloom", options: { quality: "cinematic", threshold: 1, intensity: 1, radius: 1, softKnee: 0, shoulder: 0 } },
        { name: "tone-mapping", options: { exposure: 1, operator: "aces" } }
      ],
      outputTarget: output,
      toneMappingDefaults: { outputColorSpace: "srgb" }
    });

    expect(gl.state.fullscreenDraws.map((draw) => draw.viewport.slice(2))).toEqual([
      [640, 360],
      [320, 180], [320, 180], [320, 180],
      [160, 90], [160, 90], [160, 90],
      [80, 45], [80, 45], [80, 45],
      [40, 23], [40, 23], [40, 23],
      [20, 12], [20, 12], [20, 12],
      [320, 180], [320, 180], [320, 180], [320, 180], [320, 180],
      [640, 360], [640, 360], [640, 360]
    ]);
    const downsampleSource = gl.state.fullscreenDraws
      .map((draw) => draw.program?.shaders.map((shader) => shader.source).join("\n") ?? "")
      .find((sourceText) => sourceText.includes("u_targetSize"));
    expect(downsampleSource).toContain("gl_FragCoord.xy / u_targetSize");
    expect(downsampleSource).not.toContain("(gl_FragCoord.xy - 0.5) * u_texelSize");
    expect(gl.state.fullscreenDraws.at(-1)?.framebuffer).toBe(gl.state.framebuffer);

    device.dispose();
  });

  it("runs LDR outline as an integer Sobel, circular dilation, and LUT blend stage", async () => {
    vi.useFakeTimers();
    const { canvas, gl } = createFakeWebGL2Canvas();
    gl.state.fenceSignaled = false;
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-outline-source" });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-outline-output" });
    const sentinelUnit3 = { id: "sentinel-outline-unit-3" };
    gl.activeTexture(gl.TEXTURE0 + 3);
    gl.bindTexture(gl.TEXTURE_2D, sentinelUnit3 as WebGLTexture);

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "outline", options: { color: [240, 90, 30, 192], width: 3, threshold: 0.21, opacity: 0.7 } },
        { name: "fxaa", options: { edgeThreshold: 0.1 } }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources).toHaveLength(2);
    expect(drawSources[0]).toContain("u_boundHigh");
    expect(drawSources[0]).toContain("squareWords");
    expect(drawSources[0]).toContain("u_blendLut");
    expect(drawSources[0]).toContain("offsetX * offsetX + offsetY * offsetY");
    expect(drawSources[1]).toContain("u_hasFxaa");
    expect(gl.state.textureUploads).toContainEqual(expect.objectContaining({
      internalFormat: gl.RGBA8,
      width: 256,
      height: 1,
      dataLength: 256 * 4
    }));
    expect(gl.state.activeTextureUnit).toBe(3);
    expect(gl.state.textureBindings.get(3)).toBe(sentinelUnit3);

    device.dispose();
    expect(gl.state.deletions.programs).toBeGreaterThanOrEqual(2);
    const beforeFence = gl.state.deletions.textures;
    await vi.advanceTimersByTimeAsync(0);
    expect(gl.state.deletions.textures).toBe(beforeFence);
    gl.state.fenceSignaled = true;
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBeGreaterThanOrEqual(5);
    expect(new Set(gl.state.deletedTextureHandles).size).toBe(gl.state.deletions.textures);
    const textureDeletes = gl.state.deletions.textures;
    device.dispose();
    await vi.advanceTimersByTimeAsync(8);
    expect(gl.state.deletions.textures).toBe(textureDeletes);
  });

  it("runs SSAO as a depth-texture fullscreen stage before FXAA", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-ssao-source", depth: "texture" });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-ssao-output", depth: false });

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "ssao", options: { radius: 2, intensity: 0.7, bias: 0.01 } },
        { name: "fxaa", options: { edgeThreshold: 0.1 } }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources).toHaveLength(2);
    expect(drawSources[0]).toContain("uniform sampler2D u_depth");
    expect(drawSources[0]).toContain("centerDepth - sampleDepth - u_bias");
    expect(drawSources[1]).toContain("u_hasFxaa");
    device.dispose();
  });

  it("runs SSR as a depth-texture reflection stage", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-ssr-source", depth: "texture" });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-ssr-output", depth: false });

    const projection = createPlanarProjectionMatrix(Math.PI / 5, 5 / 4, 0.3, 80);
    expect(() => device.presentLdrPostprocess(source, {
      passes: [{ name: "ssr", options: { intensity: 0.6, maxDistance: 8 } }], outputTarget: output,
    })).toThrow(/actual frame projection/);
    expect(gl.state.fullscreenDraws).toHaveLength(0);
    device.presentLdrPostprocess(source, {
      passes: [
        { name: "ssr", options: { intensity: 0.6, maxDistance: 8, projection } },
        { name: "fxaa", options: {} }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources).toHaveLength(2);
    expect(drawSources[0]).toContain("depthDifference(candidate, hitUV)");
    expect(drawSources[0]).toContain("u_inverseProjection * vec4");
    expect(drawSources[0]).not.toContain("u_size.y - 1 - pixel.y");
    expect(gl.state.uniformWrites).toContainEqual({ name: "u_projection", value: Array.from(projection) });
    expect(gl.state.uniformWrites).toContainEqual({ name: "u_hasNormalMask", value: 0 });
    expect(drawSources[0]).toContain("uniform sampler2D u_depth");
    expect(drawSources[1]).toContain("u_hasFxaa");
    device.dispose();
  });

  it("runs depth-of-field as a depth-texture circular blur stage", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-dof-source", depth: "texture" });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-dof-output", depth: false });

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "depth-of-field", options: { focusDepth: 0.5, focusRange: 0.1, maxRadius: 3 } },
        { name: "fxaa", options: {} }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources[0]).toContain("u_focusDepth");
    expect(drawSources[0]).toContain("offsetX * offsetX + offsetY * offsetY");
    expect(drawSources[1]).toContain("u_hasFxaa");
    device.dispose();
  });

  it("uploads an explicit velocity field and runs motion blur as a fullscreen stage", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-motion-source", depth: false });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-motion-output", depth: false });

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "motion-blur", options: { velocity: new Float32Array(5 * 4 * 2).fill(1), samples: 5, scale: 1 } },
        { name: "fxaa", options: {} }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources[0]).toContain("uniform sampler2D u_velocity");
    expect(drawSources[0]).toContain("sampleIndex >= u_samples");
    expect(gl.state.textureUploads).toContainEqual(expect.objectContaining({
      internalFormat: gl.RG32F,
      width: 5,
      height: 4,
      dataLength: 5 * 4 * 2 * Float32Array.BYTES_PER_ELEMENT
    }));
    device.dispose();
  });

  it("uploads explicit RGBA8 history and runs TAA as a fullscreen stage", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const source = device.createRenderTarget({ width: 5, height: 4, label: "native-taa-source", depth: false });
    const output = device.createRenderTarget({ width: 5, height: 4, label: "native-taa-output", depth: false });

    device.presentLdrPostprocess(source, {
      passes: [
        { name: "taa", options: { history: new Uint8Array(5 * 4 * 4).fill(96), blend: 0.25 } },
        { name: "fxaa", options: {} }
      ],
      outputTarget: output
    });

    const drawSources = gl.state.fullscreenDraws.map((draw) =>
      draw.program?.shaders.map((shader) => shader.source).join("\n") ?? ""
    );
    expect(drawSources[0]).toContain("uniform sampler2D u_history");
    expect(drawSources).toHaveLength(2);
    expect(drawSources[0]).toContain("float weight = u_blend;");
    expect(drawSources[0]).toContain("weight /= 1.0 + length");
    expect(drawSources[0]).toContain("mix(source.rgb,history.rgb,weight)");
    // Explicit byte history preserves the old blend contract; native reprojection guards stay disabled.
    expect(gl.state.uniformWrites).toContainEqual({ name: "u_temporal", value: 0 });
    expect(gl.state.uniformWrites).toContainEqual({ name: "u_blend", value: 0.25 });
    expect(drawSources[0]).not.toContain("u_storeDepth");
    expect(gl.state.textureUploads).toContainEqual(expect.objectContaining({
      internalFormat: gl.RGBA8,
      width: 5,
      height: 4,
      dataLength: 5 * 4 * 4
    }));
    device.dispose();
  });

  it("restores depth writes before clearing a new frame", () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);

    device.beginFrame(8, 8);
    device.clear([0, 0, 0, 1]);
    device.draw({
      topology: "triangles",
      vertexBuffer,
      vertexCount: geometry.vertexBuffer.vertexCount,
      renderState: {
        depthTest: true,
        depthWrite: false,
        cullMode: "none",
        blend: true,
        depthCompare: "less-equal"
      }
    });
    expect(gl.state.depthMask).toBe(false);
    device.endFrame();

    device.beginFrame(8, 8);
    device.clear([0.2, 0.2, 0.24, 1]);
    expect(gl.state.depthMask).toBe(true);
    expect(gl.state.clearDepth).toBe(1);
    device.endFrame();
  });
});

function opaqueCommand(vertexBuffer: DrawCommand["vertexBuffer"], indexBuffer?: DrawCommand["indexBuffer"]): DrawCommand {
  return {
    topology: "triangles",
    vertexBuffer,
    vertexCount: 3,
    indexBuffer,
    indexType: "uint16",
    indexCount: indexBuffer ? 3 : undefined,
    renderState: {
      depthTest: true,
      depthWrite: true,
      cullMode: "back",
      blend: false,
      depthCompare: "less-equal"
    }
  };
}

interface FakeProgram {
  readonly id: number;
  readonly shaders: FakeShader[];
  readonly attributes: string[];
  readonly uniforms: string[];
}

interface FakeShader {
  readonly id: number;
  source: string;
}

interface FakeWebGL2State {
  activeTextureUnit: number;
  arrayBuffer: unknown;
  elementArrayBuffer: unknown;
  framebuffer: unknown;
  renderbuffer: unknown;
  vertexArray: unknown;
  currentProgram: FakeProgram | null;
  cullFace: number;
  depthFunc: number;
  depthMask: boolean;
  colorMask: [boolean, boolean, boolean, boolean];
  scissor: [number, number, number, number];
  polygonOffset: [number, number];
  stencilFunc: [number, number, number];
  stencilMask: number;
  stencilOp: [number, number, number];
  clearDepth: number;
  enabled: Set<number>;
  textureBindings: Map<number, unknown>;
  samplerBindings: Map<number, unknown>;
  uniformSamplers: Map<string, number>;
  viewport: [number, number, number, number];
  framebufferTextureAttachments: { readonly attachment: number; readonly texture: unknown }[];
  framebufferRenderbufferAttachments: { readonly attachment: number; readonly renderbuffer: unknown }[];
  textureUploads: {
    readonly internalFormat: number;
    readonly width: number | null;
    readonly height: number | null;
    readonly dataLength: number | null;
  }[];
  textureParameters: { readonly parameter: number; readonly value: number }[];
  multisampleAllocations: { readonly samples: number; readonly internalFormat: number; readonly width: number; readonly height: number }[];
  framebufferBlits: { readonly mask: number; readonly filter: number }[];
  samplerParameters: { readonly parameter: number; readonly value: number }[];
  uniformWrites: { readonly name: string; readonly value: number | number[] }[];
  fullscreenDraws: { readonly program: FakeProgram | null; readonly framebuffer: unknown; readonly viewport: readonly [number, number, number, number] }[];
  depthTextureUploadAttempts: number;
  fenceSignaled: boolean;
  deletedTextureHandles: unknown[];
  deletions: {
    buffers: number;
    textures: number;
    framebuffers: number;
    renderbuffers: number;
    vertexArrays: number;
    programs: number;
    shaders: number;
  };
}

function createFakeWebGL2Canvas(): {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext & { readonly state: FakeWebGL2State };
} {
  const gl = createFakeWebGL2Context();
  return {
    canvas: {
      getContext(type: string) {
        return type === "webgl2" ? gl : null;
      },
      addEventListener() {},
      removeEventListener() {}
    } as unknown as HTMLCanvasElement,
    gl
  };
}

function createFakeWebGL2Context(): WebGL2RenderingContext & { readonly state: FakeWebGL2State } {
  let nextId = 1;
  const state: FakeWebGL2State = {
    activeTextureUnit: 0,
    arrayBuffer: null,
    elementArrayBuffer: null,
    framebuffer: null,
    renderbuffer: null,
    vertexArray: null,
    currentProgram: null,
    cullFace: 0x0405,
    depthFunc: 0x0203,
    depthMask: true,
    colorMask: [true, true, true, true],
    scissor: [0, 0, 0, 0],
    polygonOffset: [0, 0],
    stencilFunc: [0x0207, 0, 0xff],
    stencilMask: 0xff,
    stencilOp: [0x1e00, 0x1e00, 0x1e00],
    clearDepth: 1,
    enabled: new Set<number>(),
    textureBindings: new Map<number, unknown>(),
    samplerBindings: new Map<number, unknown>(),
    uniformSamplers: new Map<string, number>(),
    viewport: [0, 0, 0, 0],
    framebufferTextureAttachments: [],
    framebufferRenderbufferAttachments: [],
    textureUploads: [],
    textureParameters: [],
    multisampleAllocations: [],
    framebufferBlits: [],
    samplerParameters: [],
    fullscreenDraws: [],
    uniformWrites: [],
    depthTextureUploadAttempts: 0,
    fenceSignaled: true,
    deletedTextureHandles: [],
    deletions: {
      buffers: 0,
      textures: 0,
      framebuffers: 0,
      renderbuffers: 0,
      vertexArrays: 0,
      programs: 0,
      shaders: 0
    }
  };
  const gl = {
    ACTIVE_TEXTURE: 0x84e0,
    ALREADY_SIGNALED: 0x911a,
    TIMEOUT_EXPIRED: 0x911b,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    ACTIVE_ATTRIBUTES: 0x8b89,
    ACTIVE_UNIFORMS: 0x8b86,
    ARRAY_BUFFER: 0x8892,
    ARRAY_BUFFER_BINDING: 0x8894,
    ALWAYS: 0x0207,
    BACK: 0x0405,
    BLEND: 0x0be2,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_BUFFER_BIT: 0x4000,
    COMPILE_STATUS: 0x8b81,
    CULL_FACE: 0x0b44,
    CURRENT_PROGRAM: 0x8b8d,
    COLOR_WRITEMASK: 0x0c23,
    DECR: 0x1e03,
    DECR_WRAP: 0x8508,
    DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_ATTACHMENT: 0x8d00,
    DEPTH_COMPONENT: 0x1902,
    DEPTH_COMPONENT16: 0x81a5,
    DEPTH_COMPONENT24: 0x81a6,
    DEPTH24_STENCIL8: 0x88f0,
    DEPTH_STENCIL: 0x84f9,
    DEPTH_STENCIL_ATTACHMENT: 0x821a,
    DEPTH_TEST: 0x0b71,
    DEPTH_WRITEMASK: 0x0b72,
    DYNAMIC_DRAW: 0x88e8,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    ELEMENT_ARRAY_BUFFER_BINDING: 0x8895,
    FLOAT: 0x1406,
    RG: 0x8227,
    RG32F: 0x8230,
    FRAGMENT_SHADER: 0x8b30,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    FRAMEBUFFER_BINDING: 0x8ca6,
    READ_FRAMEBUFFER_BINDING: 0x8caa,
    DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    READ_BUFFER: 0x0c02,
    DRAW_BUFFER0: 0x8825,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    FRONT: 0x0404,
    FUNC_ADD: 0x8006,
    GEQUAL: 0x0206,
    GREATER: 0x0204,
    EQUAL: 0x0202,
    INCR: 0x1e02,
    INCR_WRAP: 0x8507,
    INVERT: 0x150a,
    KEEP: 0x1e00,
    LESS: 0x0201,
    LEQUAL: 0x0203,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    LINEAR_MIPMAP_NEAREST: 0x2701,
    LINES: 0x0001,
    LINK_STATUS: 0x8b82,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_SAMPLES: 0x8d57,
    MIRRORED_REPEAT: 0x8370,
    NEAREST: 0x2600,
    NEAREST_MIPMAP_LINEAR: 0x2702,
    NEAREST_MIPMAP_NEAREST: 0x2700,
    NEVER: 0x0200,
    NO_ERROR: 0,
    NONE: 0,
    NOTEQUAL: 0x0205,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    POINTS: 0x0000,
    RENDERER: 0x1f01,
    RENDERBUFFER: 0x8d41,
    RENDERBUFFER_BINDING: 0x8ca7,
    REPEAT: 0x2901,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    POLYGON_OFFSET_FILL: 0x8037,
    REPLACE: 0x1e01,
    SCISSOR_TEST: 0x0c11,
    SRGB8_ALPHA8: 0x8c43,
    SRC_ALPHA: 0x0302,
    STENCIL_TEST: 0x0b90,
    STENCIL_BUFFER_BIT: 0x0400,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    SAMPLER_BINDING: 0x8919,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TRIANGLES: 0x0004,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNSIGNED_BYTE: 0x1401,
    UNSIGNED_INT: 0x1405,
    UNSIGNED_INT_24_8: 0x84fa,
    UNSIGNED_SHORT: 0x1403,
    VENDOR: 0x1f00,
    VERTEX_ARRAY_BINDING: 0x85b5,
    VERTEX_SHADER: 0x8b31,
    VIEWPORT: 0x0ba2,
    drawingBufferWidth: 4,
    drawingBufferHeight: 2,
    state,
    getParameter(parameter: number) {
      if (parameter === this.MAX_VERTEX_ATTRIBS) return 8;
      if (parameter === this.MAX_SAMPLES) return 4;
      if (parameter === this.VENDOR) return "aura3d";
      if (parameter === this.RENDERER) return "fake-webgl2";
      if (parameter === this.CURRENT_PROGRAM) return state.currentProgram;
      if (parameter === this.ARRAY_BUFFER_BINDING) return state.arrayBuffer;
      if (parameter === this.ELEMENT_ARRAY_BUFFER_BINDING) return state.elementArrayBuffer;
      if (parameter === this.FRAMEBUFFER_BINDING) return state.framebuffer;
      if (parameter === this.READ_FRAMEBUFFER_BINDING) return state.framebuffer;
      if (parameter === this.READ_BUFFER || parameter === this.DRAW_BUFFER0) return this.COLOR_ATTACHMENT0;
      if (parameter === this.RENDERBUFFER_BINDING) return state.renderbuffer;
      if (parameter === this.ACTIVE_TEXTURE) return this.TEXTURE0 + state.activeTextureUnit;
      if (parameter === this.TEXTURE_BINDING_2D) return state.textureBindings.get(state.activeTextureUnit) ?? null;
      if (parameter === this.SAMPLER_BINDING) return state.samplerBindings.get(state.activeTextureUnit) ?? null;
      if (parameter === this.VERTEX_ARRAY_BINDING) return state.vertexArray;
      if (parameter === this.VIEWPORT) return state.viewport;
      if (parameter === this.COLOR_WRITEMASK) return state.colorMask;
      if (parameter === this.DEPTH_WRITEMASK) return state.depthMask;
      return null;
    },
    getExtension() {
      return null;
    },
    createBuffer() {
      return { id: nextId++ };
    },
    deleteBuffer() {
      state.deletions.buffers += 1;
    },
    bindBuffer(target: number, buffer: unknown) {
      if (target === this.ARRAY_BUFFER) state.arrayBuffer = buffer;
      if (target === this.ELEMENT_ARRAY_BUFFER) state.elementArrayBuffer = buffer;
    },
    bufferData() {},
    bufferSubData() {},
    getBufferSubData() {},
    createShader() {
      return { id: nextId++, source: "" } as FakeShader;
    },
    shaderSource(shader: FakeShader, source: string) {
      shader.source = source;
    },
    compileShader() {},
    getShaderParameter() {
      return true;
    },
    getShaderInfoLog() {
      return "";
    },
    deleteShader() {
      state.deletions.shaders += 1;
    },
    createProgram() {
      return { id: nextId++, shaders: [], attributes: [], uniforms: [] } as unknown as FakeProgram;
    },
    attachShader(program: FakeProgram, shader: FakeShader) {
      program.shaders.push(shader);
    },
    linkProgram(program: FakeProgram) {
      const source = program.shaders.map((shader) => shader.source).join("\n");
      program.attributes.splice(0, program.attributes.length, ...parseNames(source, /\b(?:in|attribute)\s+\w+\s+(\w+)/g));
      program.uniforms.splice(0, program.uniforms.length, ...parseNames(source, /\buniform\s+\w+\s+(\w+)/g));
    },
    deleteProgram() {
      state.deletions.programs += 1;
    },
    getProgramParameter(program: FakeProgram, parameter: number) {
      if (parameter === this.LINK_STATUS) return true;
      if (parameter === this.ACTIVE_ATTRIBUTES) return program.attributes.length;
      if (parameter === this.ACTIVE_UNIFORMS) return program.uniforms.length;
      return 0;
    },
    getProgramInfoLog() {
      return "";
    },
    getActiveAttrib(program: FakeProgram, index: number) {
      const name = program.attributes[index];
      return name ? { name, type: this.FLOAT, size: 1 } : null;
    },
    getAttribLocation(program: FakeProgram, name: string) {
      return program.attributes.indexOf(name);
    },
    getActiveUniform(program: FakeProgram, index: number) {
      const name = program.uniforms[index];
      return name ? { name, type: this.FLOAT, size: 1 } : null;
    },
    createTexture() {
      return { id: nextId++ };
    },
    bindTexture(_target: number, texture: unknown) {
      state.textureBindings.set(state.activeTextureUnit, texture);
    },
    texParameteri(_target: number, parameter: number, value: number) {
      state.textureParameters.push({ parameter, value });
    },
    createSampler() {
      return { id: nextId++ };
    },
    bindSampler(unit: number, sampler: unknown) {
      state.samplerBindings.set(unit, sampler);
    },
    samplerParameteri(_sampler: unknown, parameter: number, value: number) {
      state.samplerParameters.push({ parameter, value });
    },
    samplerParameterf(_sampler: unknown, parameter: number, value: number) {
      state.samplerParameters.push({ parameter, value });
    },
    deleteSampler() {},
    texImage2D(_target: number, _level: number, internalFormat: number, ...args: unknown[]) {
      const width = typeof args[0] === "number" ? args[0] : null;
      const height = typeof args[1] === "number" ? args[1] : null;
      const data = args[5];
      const dataLength = ArrayBuffer.isView(data) ? data.byteLength : null;
      state.textureUploads.push({ internalFormat, width, height, dataLength });
      if (internalFormat === this.DEPTH_COMPONENT24 || internalFormat === this.DEPTH24_STENCIL8) state.depthTextureUploadAttempts += 1;
    },
    texSubImage2D() {},
    pixelStorei() {},
    generateMipmap() {},
    createFramebuffer() {
      return { id: nextId++ };
    },
    createRenderbuffer() {
      return { id: nextId++ };
    },
    bindFramebuffer(target: number, framebuffer: unknown) {
      if (target === this.FRAMEBUFFER || target === this.READ_FRAMEBUFFER || target === this.DRAW_FRAMEBUFFER) state.framebuffer = framebuffer;
    },
    readBuffer() {},
    drawBuffers() {},
    bindRenderbuffer(target: number, renderbuffer: unknown) {
      if (target === this.RENDERBUFFER) state.renderbuffer = renderbuffer;
    },
    renderbufferStorage() {},
    renderbufferStorageMultisample(_target: number, samples: number, internalFormat: number, width: number, height: number) {
      state.multisampleAllocations.push({ samples, internalFormat, width, height });
    },
    blitFramebuffer(
      _sourceX0: number, _sourceY0: number, _sourceX1: number, _sourceY1: number,
      _targetX0: number, _targetY0: number, _targetX1: number, _targetY1: number,
      mask: number, filter: number
    ) {
      state.framebufferBlits.push({ mask, filter });
    },
    framebufferRenderbuffer(_target: number, attachment: number, _renderbufferTarget: number, renderbuffer: unknown) {
      state.framebufferRenderbufferAttachments.push({ attachment, renderbuffer });
    },
    framebufferTexture2D(_target: number, attachment: number, _textureTarget: number, texture: unknown) {
      state.framebufferTextureAttachments.push({ attachment, texture });
    },
    checkFramebufferStatus() {
      return this.FRAMEBUFFER_COMPLETE;
    },
    fenceSync() { return { id: nextId++ }; },
    clientWaitSync() { return state.fenceSignaled ? this.ALREADY_SIGNALED : this.TIMEOUT_EXPIRED; },
    deleteSync() {},
    deleteTexture(texture: unknown) {
      state.deletions.textures += 1;
      state.deletedTextureHandles.push(texture);
    },
    deleteFramebuffer() {
      state.deletions.framebuffers += 1;
    },
    deleteRenderbuffer() {
      state.deletions.renderbuffers += 1;
    },
    createVertexArray() {
      return { id: nextId++ };
    },
    bindVertexArray(vertexArray: unknown) {
      state.vertexArray = vertexArray;
    },
    deleteVertexArray() {
      state.deletions.vertexArrays += 1;
    },
    enable(capability: number) {
      state.enabled.add(capability);
    },
    disable(capability: number) {
      state.enabled.delete(capability);
    },
    isEnabled(capability: number) {
      return state.enabled.has(capability);
    },
    depthFunc(func: number) {
      state.depthFunc = func;
    },
    depthMask(enabled: boolean) {
      state.depthMask = enabled;
    },
    colorMask(red: boolean, green: boolean, blue: boolean, alpha: boolean) {
      state.colorMask = [red, green, blue, alpha];
    },
    viewport(x: number, y: number, width: number, height: number) {
      state.viewport = [x, y, width, height];
    },
    scissor(x: number, y: number, width: number, height: number) {
      state.scissor = [x, y, width, height];
    },
    clearColor() {},
    clearDepth(depth: number) {
      state.clearDepth = depth;
    },
    clearStencil() {},
    clear() {},
    useProgram(program: FakeProgram) {
      state.currentProgram = program;
    },
    // QR-01 T0-02 binds UBO blocks at link; the fake reports "no such block" (GL_INVALID_INDEX).
    getUniformBlockIndex() {
      return 0xffffffff;
    },
    uniformBlockBinding() {},
    getUniformLocation(program: FakeProgram, name: string) {
      return program.uniforms.includes(name.replace(/\[0\]$/, "")) ? { name: name.replace(/\[0\]$/, "") } : null;
    },
    uniform1f(location: { readonly name: string } | null, value: number) {
      if (location) state.uniformWrites.push({ name: location.name, value });
    },
    uniform2f() {},
    uniform2i() {},
    uniformMatrix4fv(location: { readonly name: string } | null, transpose: boolean, value: Float32Array) {
      if (transpose) throw new Error("WebGL matrix upload must not transpose");
      if (location) state.uniformWrites.push({ name: location.name, value: Array.from(value) });
    },
    uniform4fv() {},
    uniform3fv() {},
    uniform2fv() {},
    activeTexture(texture: number) {
      state.activeTextureUnit = texture - this.TEXTURE0;
    },
    uniform1i(location: { readonly name: string }, unit: number) {
      state.uniformSamplers.set(location.name, unit);
      state.uniformWrites.push({ name: location.name, value: unit });
    },
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    disableVertexAttribArray() {},
    vertexAttrib4f() {},
    cullFace(mode: number) {
      state.cullFace = mode;
    },
    polygonOffset(factor: number, units: number) {
      state.polygonOffset = [factor, units];
    },
    stencilFunc(func: number, reference: number, mask: number) {
      state.stencilFunc = [func, reference, mask];
    },
    stencilMask(mask: number) {
      state.stencilMask = mask;
    },
    stencilOp(fail: number, depthFail: number, depthPass: number) {
      state.stencilOp = [fail, depthFail, depthPass];
    },
    blendFunc() {},
    blendFuncSeparate() {},
    blendEquationSeparate() {},
    drawArrays() {
      state.fullscreenDraws.push({ program: state.currentProgram, framebuffer: state.framebuffer, viewport: [...state.viewport] });
    },
    drawElements() {},
    drawArraysInstanced() {},
    drawElementsInstanced() {},
    readPixels() {},
    flush() {},
    getError() {
      return this.NO_ERROR;
    }
  };
  return gl as unknown as WebGL2RenderingContext & { readonly state: FakeWebGL2State };
}

function parseNames(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match[1]!).filter((name, index, names) => names.indexOf(name) === index);
}

describe("WebGL2 viewport / scissor / external framebuffer (SC-01, XR)", () => {
  const makeDevice = () => {
    const { canvas, gl } = createFakeWebGL2Canvas();
    return { device: WebGL2Device.create({ canvas }), gl };
  };
  const drawTriangle = (device: WebGL2Device): void => {
    const geometry = Geometry.triangle();
    const vertexBuffer = geometry.vertexBuffer.upload(device);
    const shader = device.createShaderProgram({
      label: "viewport-draw",
      marker: "@aura3d-test:viewport-draw",
      vertex: "#version 300 es\n// @aura3d-test:viewport-draw\nin vec3 a_position;\nvoid main(){gl_Position=vec4(a_position,1.0);}",
      fragment: "#version 300 es\n// @aura3d-test:viewport-draw\nprecision mediump float;\nout vec4 o;\nvoid main(){o=vec4(1.0);}"
    });
    device.draw({ topology: "triangles", vertexBuffer, vertexFormat: geometry.vertexBuffer.format, vertexCount: geometry.vertexBuffer.vertexCount, shader });
  };

  it("applies a frame-scoped viewport and scissor to GL and resets both at beginFrame", () => {
    const { device, gl } = makeDevice();
    device.beginFrame(16, 8);
    device.setViewport(2, 3, 6, 4);
    expect(gl.state.viewport).toEqual([2, 3, 6, 4]);
    device.setScissor(1, 1, 3, 3);
    device.setScissorTest(true);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(true);
    expect(gl.state.scissor).toEqual([1, 1, 3, 3]);
    device.endFrame();
    device.beginFrame(16, 8);
    expect(gl.state.viewport).toEqual([0, 0, 16, 8]);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(false);
  });

  it("keeps the device-level scissor in force for draws with no per-draw scissor", () => {
    const { device, gl } = makeDevice();
    device.beginFrame(16, 8);
    device.setViewport(4, 0, 8, 8);
    device.setScissor(4, 0, 8, 8);
    device.setScissorTest(true);
    drawTriangle(device);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(true);
    expect(gl.state.scissor).toEqual([4, 0, 8, 8]);
    expect(gl.state.viewport).toEqual([4, 0, 8, 8]);
    device.setScissorTest(false);
    drawTriangle(device);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(false);
    device.endFrame();
  });

  it("scopes the override to the target it was set on, restoring it on return", () => {
    const { device, gl } = makeDevice();
    const target = device.createRenderTarget({ width: 4, height: 4, label: "shadow-like" });
    device.beginFrame(16, 8);
    device.setViewport(2, 2, 8, 4);
    device.setScissor(2, 2, 8, 4);
    device.setScissorTest(true);
    device.setRenderTarget(target);
    expect(gl.state.viewport).toEqual([0, 0, 4, 4]);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(false);
    device.setRenderTarget(null);
    expect(gl.state.viewport).toEqual([2, 2, 8, 4]);
    expect(gl.state.enabled.has(gl.SCISSOR_TEST)).toBe(true);
    device.endFrame();
  });

  it("a persistent viewport survives beginFrame, stays off render targets, and resetViewport clears it", () => {
    const { device, gl } = makeDevice();
    const target = device.createRenderTarget({ width: 4, height: 4, label: "post" });
    device.beginFrame(16, 8);
    device.setViewport(1, 1, 4, 4, { persistent: true });
    expect(gl.state.viewport).toEqual([1, 1, 4, 4]);
    device.endFrame();
    device.beginFrame(16, 8);
    expect(gl.state.viewport).toEqual([1, 1, 4, 4]);
    device.setRenderTarget(target);
    expect(gl.state.viewport).toEqual([0, 0, 4, 4]);
    device.setRenderTarget(null);
    expect(gl.state.viewport).toEqual([1, 1, 4, 4]);
    device.resetViewport();
    expect(gl.state.viewport).toEqual([0, 0, 16, 8]);
    device.endFrame();
  });

  it("setExternalFramebuffer redirects canvas rendering to the XR framebuffer until called with null", () => {
    const { device, gl } = makeDevice();
    const xrFramebuffer = gl.createFramebuffer();
    const target = device.createRenderTarget({ width: 4, height: 4, label: "offscreen" });
    device.setExternalFramebuffer(xrFramebuffer, 32, 24);
    expect(gl.state.framebuffer).toBe(xrFramebuffer);
    expect(gl.state.viewport).toEqual([0, 0, 32, 24]);
    device.beginFrame(16, 8);
    expect(gl.state.framebuffer).toBe(xrFramebuffer);
    expect(gl.state.viewport).toEqual([0, 0, 32, 24]);
    device.setRenderTarget(target);
    expect(gl.state.framebuffer).not.toBe(xrFramebuffer);
    device.setRenderTarget(null);
    expect(gl.state.framebuffer).toBe(xrFramebuffer);
    device.endFrame();
    device.setExternalFramebuffer(null, 0, 0);
    expect(gl.state.framebuffer).toBeNull();
    device.beginFrame(16, 8);
    expect(gl.state.framebuffer).toBeNull();
    expect(gl.state.viewport).toEqual([0, 0, 16, 8]);
    device.endFrame();
  });

  it("rejects invalid viewport and external-framebuffer dimensions", () => {
    const { device, gl } = makeDevice();
    expect(() => device.setViewport(0, 0, 0, 4)).toThrow();
    expect(() => device.setExternalFramebuffer(gl.createFramebuffer(), 0, 4)).toThrow();
    expect(() => device.setScissor(0, 0, -1, 4)).toThrow();
  });

  it("the present pass binds the external framebuffer and honours the persistent viewport", () => {
    const { device, gl } = makeDevice();
    const xrFramebuffer = gl.createFramebuffer();
    const source = device.createRenderTarget({ width: 640, height: 360, label: "xr-post-source" });
    device.setExternalFramebuffer(xrFramebuffer, 800, 600);
    device.setViewport(10, 5, 100, 50, { persistent: true });
    device.presentLdrPostprocess(source, {
      passes: [{ name: "tone-mapping", options: { exposure: 1, operator: "aces" } }],
      toneMappingDefaults: { outputColorSpace: "srgb" }
    });
    const toXr = gl.state.fullscreenDraws.filter((draw) => draw.framebuffer === xrFramebuffer);
    expect(toXr).toHaveLength(1);
    expect(toXr[0]!.viewport).toEqual([10, 5, 100, 50]);
    // the persistent viewport is still in force for the next frame after presenting
    device.beginFrame(800, 600);
    expect(gl.state.viewport).toEqual([10, 5, 100, 50]);
    device.endFrame();
  });

  it("the present pass without a persistent viewport covers the whole output", () => {
    const { device, gl } = makeDevice();
    const xrFramebuffer = gl.createFramebuffer();
    const source = device.createRenderTarget({ width: 640, height: 360, label: "xr-post-source-full" });
    device.setExternalFramebuffer(xrFramebuffer, 800, 600);
    device.beginFrame(800, 600);
    device.endFrame();
    device.presentLdrPostprocess(source, {
      passes: [{ name: "tone-mapping", options: { exposure: 1, operator: "aces" } }],
      toneMappingDefaults: { outputColorSpace: "srgb" }
    });
    const toXr = gl.state.fullscreenDraws.filter((draw) => draw.framebuffer === xrFramebuffer);
    expect(toXr).toHaveLength(1);
    expect(toXr[0]!.viewport).toEqual([0, 0, 800, 600]);
  });
});

describe("E1 wave 2: device primitive counters", () => {
  it("getDiagnostics() counts triangles, lines and points per frame (info().render.triangles was always 0)", () => {
    const { canvas } = createFakeWebGL2Canvas();
    const device = WebGL2Device.create({ canvas });
    const geometry = Geometry.triangle();
    // The counter exercise draws four vertices and nine indices; allocate real
    // ranges for both instead of relying on the old unchecked short buffers.
    const vertexBuffer = device.createBuffer("vertex", geometry.vertexBuffer.format.stride * 4);
    const indexBuffer = device.createBuffer("index", 18, new Uint16Array([0, 1, 2, 0, 1, 2, 0, 1, 2]));
    const shader = device.createShaderProgram({
      label: "e1-triangle-count",
      marker: "@aura3d-test:e1-triangle-count",
      vertex: `
        #version 300 es
        // @aura3d-test:e1-triangle-count
        in vec3 a_position;
        void main() { gl_Position = vec4(a_position, 1.0); gl_PointSize = 1.0; }
      `,
      fragment: `
        #version 300 es
        // @aura3d-test:e1-triangle-count
        precision mediump float;
        out vec4 outColor;
        void main() { outColor = vec4(1.0); }
      `
    });
    const base = { vertexBuffer, vertexFormat: geometry.vertexBuffer.format, vertexCount: geometry.vertexBuffer.vertexCount, shader } as const;
    const indexed = { ...base, indexBuffer, indexType: "uint16" as const, indexCount: 9 };
    device.beginFrame(4, 4);
    device.draw({ ...base, topology: "triangles", vertexCount: 3 });
    device.draw({ ...indexed, topology: "triangles", instanceCount: 10 });
    device.draw({ ...base, topology: "lines", vertexCount: 4 });
    device.draw({ ...base, topology: "points", vertexCount: 3 });
    device.multiDrawElementsInstanced([{ ...indexed, topology: "triangles", instanceCount: 4 }]);
    device.endFrame();
    expect(device.getDiagnostics().triangles).toBe(1 + 3 * 10 + 3 * 4);
    expect(device.getDiagnostics().lines).toBe(2);
    expect(device.getDiagnostics().points).toBe(3);

    device.beginFrame(4, 4);
    device.draw({ ...base, topology: "triangles", vertexCount: 3 });
    device.endFrame();
    expect(device.getDiagnostics().triangles).toBe(1);
    expect(device.getDiagnostics().lines).toBe(0);
    device.resetFrameCounters();
    expect(device.getDiagnostics().triangles).toBe(0);
  });
});
