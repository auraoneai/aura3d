import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

// Inject depth data into the actual WebGL2 prepass. This checks pixels, not headset support.
test("R187-768 calibrated real depth hides only the far card in each eye", async ({ page }) => {
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin + "/tests/browser/rendering-webgpu-harness.html");
    const results = await page.evaluate(async url => {
      const { createXRDepthOcclusion } = await import(url);
      const pass = createXRDepthOcclusion();
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 64;
      const gl = canvas.getContext("webgl2", { antialias: false, depth: true })!;
      const cards = gl.createProgram()!;
      for (const [stage, source] of [
        [gl.VERTEX_SHADER, `#version 300 es
          void main() {
            vec2 uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
            gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
          }`],
        [gl.FRAGMENT_SHADER, `#version 300 es
          precision highp float;
          out vec4 color;
          void main() {
            float z = mod(gl_FragCoord.x, 64.0) < 32.0 ? 0.5 : 2.0;
            gl_FragDepth = 10.0 / 9.9 - (1.0 / 9.9) / z;
            color = vec4(1.0);
          }`]
      ] as const) {
        const shader = gl.createShader(stage)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(cards, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(cards);
      if (!gl.getProgramParameter(cards, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(cards) || "Card linking failed");
      gl.useProgram(cards);
      gl.enable(gl.DEPTH_TEST);
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R16UI, 1, 2, 2, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array([1000, 0, 0, 1000]));
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      const results: number[] = [];
      for (const gpu of [false, true]) {
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const samples = ["left", "right"].map((eye, i) => ({
          eye, width: 1, height: 2, dataFormat: "unsigned-short", rawValueToMeters: 0.001,
          transform: [1,0,0,0, 0,-1,0,0, 0,0,1,0, 0,1,0,1],
          data: gpu ? null : new Uint16Array(i ? [0, 1000] : [1000, 0]),
          texture: gpu ? texture : null, textureType: gpu ? "texture-array" : null, imageIndex: i
        }));
        for (const [i, sample] of samples.entries()) {
          gl.viewport(i * 64, 0, 64, 64);
          const projectionMatrix = [1,0,0,0, 0,1,0,0, 0,0,-10.1/9.9,-1, 0,0,-2/9.9,0];
          pass.forEye(samples, { eye: sample.eye, projectionMatrix })(gl, false);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        const pixels = new Uint8Array(128 * 64 * 4);
        gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        if (gl.getError() !== gl.NO_ERROR) throw Error("WebGL error during occlusion");
        for (let eye = 0; eye < 2; ++eye) {
          let matched = 0;
          for (let y = 0; y < 64; ++y) for (let x = 0; x < 64; ++x) {
            const hidden = x >= 32 && Math.floor(y / 32) === eye;
            if (pixels[4 * (128 * y + 64 * eye + x)] === (hidden ? 0 : 255)) matched++;
          }
          results.push(matched / 4096);
        }
      }
      pass.dispose();
      if (!gl.isTexture(texture)) throw Error("Borrowed texture deleted");
      gl.deleteTexture(texture);
      gl.deleteProgram(cards);
      return results;
    }, server.origin + "/packages/engine/src/agent-api/xr/xrDepth.ts");
    expect(results).toHaveLength(4);
    for (const correct of results) expect(correct).toBeGreaterThanOrEqual(0.99);
  } finally {
    await server.close();
  }
});
