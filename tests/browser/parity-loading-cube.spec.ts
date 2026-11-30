import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: a cube texture from six image URLs (`texture.loadCube`).
 *
 * The six PNG faces are encoded in this file and served by route interception; nothing is downloaded.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** An 8-bit RGBA PNG of one colour, written by the PNG specification (IHDR, IDAT, IEND). */
function solidPng(size: number, color: readonly [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: size }, () => Buffer.from([...color, 255])))]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))
  ]);
}

const FACES: readonly { readonly name: string; readonly color: readonly [number, number, number] }[] = [
  { name: "px", color: [255, 0, 0] }, { name: "nx", color: [0, 255, 0] }, { name: "py", color: [0, 0, 255] },
  { name: "ny", color: [255, 255, 0] }, { name: "pz", color: [255, 0, 255] }, { name: "nz", color: [0, 255, 255] }
];

test.describe("parity loading: cube texture from six URLs", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("texture.loadCube decodes six images and each face reaches the GPU with its own colour", async ({ page }) => {
    test.setTimeout(120_000);
    const requested: string[] = [];
    await page.route("**/fixtures/parity-loading/cube/*.png", async (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop()!.replace(".png", "");
      requested.push(name);
      await route.fulfill({ status: 200, contentType: "image/png", body: solidPng(4, FACES.find((face) => face.name === name)!.color) });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ engineUrl, names }) => {
      const { texture } = await import(engineUrl);
      const handle = await texture.loadCube(names.map((name: string) => `/fixtures/parity-loading/cube/${name}.png`));
      const backing = handle.texture;
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) throw new Error("WebGL2 context was not created");
      // Upload the six faces as a cube map, then read each face back through a framebuffer.
      const cube = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
      const targets: Record<string, number> = {
        px: gl.TEXTURE_CUBE_MAP_POSITIVE_X, nx: gl.TEXTURE_CUBE_MAP_NEGATIVE_X, py: gl.TEXTURE_CUBE_MAP_POSITIVE_Y,
        ny: gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, pz: gl.TEXTURE_CUBE_MAP_POSITIVE_Z, nz: gl.TEXTURE_CUBE_MAP_NEGATIVE_Z
      };
      for (const face of backing.cubeFaces) {
        const level = face.mipLevels[0];
        gl.texImage2D(targets[face.face]!, 0, gl.RGBA8, level.width, level.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, level.data);
      }
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      const read: Record<string, number[]> = {};
      let complete = true;
      for (const name of names) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, targets[name]!, cube, 0);
        complete = complete && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        const pixel = new Uint8Array(4);
        gl.readPixels(1, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        read[name] = Array.from(pixel);
      }
      const summary = {
        dimension: backing.dimension, width: backing.width, height: backing.height, colorSpace: backing.colorSpace,
        order: backing.cubeFaces.map((face: { face: string }) => face.face), complete, read, glError: gl.getError()
      };
      handle.dispose();
      return summary;
    }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, names: FACES.map((face) => face.name) });

    expect([...requested].sort()).toEqual(FACES.map((face) => face.name).sort());
    expect(result).toMatchObject({ dimension: "cube", width: 4, height: 4, colorSpace: "srgb", complete: true, glError: 0 });
    expect(result.order).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
    for (const face of FACES) expect(result.read[face.name], face.name).toEqual([...face.color, 255]);
    expect(pageErrors).toEqual([]);
  });
});
