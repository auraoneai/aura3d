import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("R187-597 samples oriented HDR texels before and after WebGL2 restore", async ({ page }, testInfo) => {
  const server = await startExampleDevServer();
  try {
    await page.route("**/__r187_hdr", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>HDR restore</title>" }));
    await page.goto(`${server.origin}/__r187_hdr`);
    const result = await page.evaluate(async () => {
      const enginePath = "/packages/engine/src/public/index.ts";
      const devicePath = "/packages/rendering/src/WebGL2Device.ts";
      const texturePath = "/packages/engine/src/agent-api/nodes/texture.ts";
      const { texture } = await import(enginePath) as typeof import("../../packages/engine/src/public/index");
      const { WebGL2Device } = await import(devicePath) as typeof import("../../packages/rendering/src/WebGL2Device");
      const { auraTextureRefTexture } = await import(texturePath) as typeof import("../../packages/engine/src/agent-api/nodes/texture");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 2;
      document.body.append(canvas);
      const device = WebGL2Device.create({ canvas, antialias: false });
      const gl = canvas.getContext("webgl2")!;
      const source = [[64, 0, 0, 130], [0, 128, 0, 130], [0, 0, 192, 130], [160, 160, 0, 130]];
      const refs: Awaited<ReturnType<typeof texture.load>>[] = [];
      try {
        for (const y of ["-", "+"]) for (const x of ["+", "-"]) {
          const order = (y === "-" ? [0, 1] : [1, 0]).flatMap(row => (x === "+" ? [0, 1] : [1, 0]).map(col => row * 2 + col));
          const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=1.5\n\n${y}Y 2 ${x}X 2\n`);
          const bytes = new Uint8Array([...header, ...order.flatMap(index => source[index]!)]);
          for (const hdrPrecision of ["half", "float"] as const) {
            const url = URL.createObjectURL(new Blob([bytes]));
            try {
              // The managed loader selects Radiance by URL suffix, ignoring the fragment for transport.
              refs.push(await texture.load(`${url}#fixture.hdr`, { hdrPrecision }));
            } finally { URL.revokeObjectURL(url); }
          }
        }
        const render = () => {
          if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("Float framebuffer unavailable");
          const registry = (device as unknown as { host: { textureRegistry: { getTextureHandle(texture: NonNullable<ReturnType<typeof auraTextureRefTexture>>): WebGLTexture } } }).host.textureRegistry;
          const program = gl.createProgram()!;
          const vertex = gl.createShader(gl.VERTEX_SHADER)!;
          const fragment = gl.createShader(gl.FRAGMENT_SHADER)!;
          const fbo = gl.createFramebuffer()!;
          const output = gl.createTexture()!;
          const vao = gl.createVertexArray()!;
          try {
            gl.shaderSource(vertex, "#version 300 es\nvoid main(){ gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }");
            gl.shaderSource(fragment, "#version 300 es\nprecision highp float; uniform highp sampler2D hdr; out vec4 color; void main(){ color = texelFetch(hdr, ivec2(gl_FragCoord.xy), 0); }");
            for (const shader of [vertex, fragment]) {
              gl.compileShader(shader);
              if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader compilation failed");
              gl.attachShader(program, shader);
            }
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Program link failed");
            gl.bindTexture(gl.TEXTURE_2D, output);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 2, 2);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete HDR framebuffer");
            gl.useProgram(program);
            gl.bindVertexArray(vao);
            gl.viewport(0, 0, 2, 2);
            return refs.map(ref => {
              const handle = registry.getTextureHandle(auraTextureRefTexture(ref)!);
              gl.bindTexture(gl.TEXTURE_2D, handle);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
              gl.drawArrays(gl.TRIANGLES, 0, 3);
              const pixels = new Float32Array(16);
              gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.FLOAT, pixels);
              if (gl.getError() !== gl.NO_ERROR) throw new Error("HDR texture sampling or readback failed");
              return [...pixels];
            });
          } finally {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(fbo); gl.deleteTexture(output); gl.deleteVertexArray(vao);
            gl.deleteShader(vertex); gl.deleteShader(fragment); gl.deleteProgram(program);
          }
        };
        const before = render();
        const extension = gl.getExtension("WEBGL_lose_context");
        if (!extension) throw new Error("WEBGL_lose_context unavailable");
        const lost = new Promise<void>(resolve => canvas.addEventListener("webglcontextlost", () => resolve(), { once: true }));
        extension.loseContext();
        await lost;
        const restored = new Promise<void>(resolve => canvas.addEventListener("webglcontextrestored", () => resolve(), { once: true }));
        extension.restoreContext();
        await restored;
        return { before, after: render() };
      } finally {
        for (const ref of refs) ref.dispose();
        device.dispose();
        canvas.remove();
      }
    });
    await testInfo.attach("radiance-orientation-restore", { body: JSON.stringify(result), contentType: "application/json" });
    const expected = [0, 0, 4.5, 1, 3.75, 3.75, 0, 1, 1.5, 0, 0, 1, 0, 3, 0, 1];
    expect(result.before).toEqual(Array.from({ length: 8 }, () => expected));
    expect(result.after).toEqual(result.before);
  } finally {
    await server.close();
  }
});
