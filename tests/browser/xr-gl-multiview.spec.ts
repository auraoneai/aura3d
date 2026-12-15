import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

// The GL extension and texture arrays are real. A headset compositor is not required.
test("R187-052/763 multiview array pixels and geometry draws match separate eye passes", async ({ page }) => {
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin + "/tests/browser/rendering-webgpu-harness.html");
    const result = await page.evaluate(async root => {
      const { WebGL2Device } = await import(root + "WebGL2Device.ts");
      const { VertexFormat } = await import(root + "VertexFormat.ts");
      const { ShaderLibrary, registerLeanUnlitShader, DEFAULT_UNLIT_SHADER_NAME } = await import(root + "ShaderLibraryCore.ts");
      const size = 64;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const device = WebGL2Device.create({ canvas, antialias: false, errorCheckMode: "strict" });
      const gl: WebGL2RenderingContext = device.xrGLContext;
      const ext = gl.getExtension("OVR_multiview2");
      const framebuffer = gl.createFramebuffer();
      const color = gl.createTexture(), depth = gl.createTexture();
      try {
        if (!ext || gl.getParameter(ext.MAX_VIEWS_OVR) < 2) return null;
        if (!framebuffer || !color || !depth) throw Error("Multiview target allocation failed");
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, color);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, size, size, 2);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, depth);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, size, size, 2);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        device.setExternalFramebuffer(framebuffer, size, size);
        const attach = (layer: number | null) => {
          for (const [point, texture] of [[gl.COLOR_ATTACHMENT0, color], [gl.DEPTH_ATTACHMENT, depth]] as const) {
            if (layer === null) ext.framebufferTextureMultiviewOVR(gl.FRAMEBUFFER, point, texture, 0, 0, 2);
            else gl.framebufferTextureLayer(gl.FRAMEBUFFER, point, texture, 0, layer);
          }
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("Incomplete eye target");
        };
        const library = new ShaderLibrary();
        registerLeanUnlitShader(library);
        const shader = device.createShaderProgram(library.compileSource(DEFAULT_UNLIT_SHADER_NAME));
        const triangle = new Float32Array([-0.25,-0.25,0, 0.25,-0.25,0, 0,0.25,0]);
        const vertexBuffer = device.createBuffer("vertex", triangle.byteLength, triangle);
        const matrix = (x: number) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];
        const draw = (x: number) => device.draw({
          shader, topology: "triangles", vertexBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3,
          uniforms: new Map<string, number | number[]>([
            ["u_modelViewProjection", matrix(x)], ["u_baseColor", [1, 0.5, 0, 1]], ["u_pointSize", 1],
            ["u_alphaCutoff", 0], ["u_roundPoints", 0], ["u_instanceCount", 0], ["u_instanceAttributeMode", 0]
          ])
        });
        const pixels = () => {
          const data = new Uint8Array(size * size * 4);
          gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
          if (gl.getError() !== gl.NO_ERROR) throw Error("Array readback failed");
          return data;
        };
        const frame = (layer: number | null) => {
          attach(layer);
          device.beginFrame(size, size);
          try {
            device.clear([0, 0, 0, 1]);
            if (layer !== null) draw(layer === 0 ? -0.25 : 0.25);
            else if (!device.withXRMultiview(matrix(0.5), () => draw(-0.25))) throw Error("Eligible multiview draw declined");
          } finally { device.endFrame(); }
          const diagnostics = device.getDiagnostics();
          if (diagnostics.lastError) throw Error(diagnostics.lastError);
          return diagnostics.drawCalls as number;
        };
        const multiview = frame(null);
        const arrays = [0, 1].map(i => { attach(i); return pixels(); });
        let separate = 0, maxError = 0;
        const centers = arrays.map((array, i) => {
          separate += frame(i);
          const reference = pixels();
          let sum = 0, covered = 0;
          for (let k = 0; k < array.length; k++) {
            maxError = Math.max(maxError, Math.abs(array[k]! - reference[k]!));
            if (k % 4 === 0 && array[k]! > 200) { sum += (k / 4) % size + 0.5; covered++; }
          }
          if (covered < 100) throw Error("Missing eye landmark");
          return sum / covered;
        });
        return { multiview, separate, maxError, centers };
      } finally {
        device.setExternalFramebuffer(null, 0, 0);
        gl.deleteFramebuffer(framebuffer);
        gl.deleteTexture(color);
        gl.deleteTexture(depth);
        device.dispose();
      }
    }, server.origin + "/packages/rendering/src/");
    test.skip(result === null, "OVR_multiview2 with two views is unavailable on this adapter");
    expect(result!.multiview).toBe(1);
    expect(result!.separate).toBe(2);
    expect(result!.maxError).toBeLessThanOrEqual(2);
    expect(Math.abs(result!.centers[0]! - 24)).toBeLessThanOrEqual(1);
    expect(Math.abs(result!.centers[1]! - 40)).toBeLessThanOrEqual(1);
  } finally { await server.close(); }
});
