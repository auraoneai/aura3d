import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, matrix rows R187-314/316/317/318/320/331 (Stream E): raw-device vertex-stream and uniform-group
 * pixels on WebGL2 and WebGPU. Each case draws into a fresh 128 x 128 target and reads exact pixels back; shader-side
 * equality checks make half-float values visible as green/red instead of 8-bit approximations. A missing WebGPU adapter
 * fails the run; it is never skipped into a pass.
 *
 * Remote: SPECS="@headed-xvfb tests/browser/r187-matrix-170-373-streams.spec.ts" tools/remote-acr/run.sh
 */
test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader"
    ]
  }
});

type Backend = "webgl2" | "webgpu";
type Color = number[];
interface Result {
  readonly backend: string;
  readonly samples: Record<string, Color>;
  readonly values: Record<string, unknown>;
  readonly lastError: string | null;
}

test.describe("@headed-xvfb R187 vertex streams and uniform groups", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`${backend} R187-314/316/317/318/320/331 vertex streams and uniform groups`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      await openPage(page, server.origin);
      const result = await streamCases(page, backend);
      await testInfo.attach(`${backend}-r187-streams`, { body: JSON.stringify(result, null, 2), contentType: "application/json" });
      expect(result.backend).toBe(backend);
      expect(result.lastError).toBeNull();
      expect(errors).toEqual([]);

      const near = (name: string, expected: readonly number[], tolerance = 4): void => {
        const actual = result.samples[name];
        expect(actual, `missing sample ${name}`).toBeDefined();
        expected.forEach((value, index) => expect(Math.abs(actual![index]! - value), `${name} channel ${index}`).toBeLessThanOrEqual(tolerance));
      };
      const green = [0, 255, 0, 255], black = [0, 0, 0, 255];
      const values = result.values;

      // R187-314: twelve custom scalars plus position resolve to locations 1..12 and all reach the shader.
      expect(values.scalarLocations).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      near("twelveScalars", green);
      expect(String(values.scalarOverflow)).toMatch(/occupied by live inputs \[0, 1, 2, 3\]/);

      // R187-316: binary16 storage at a 4-byte vec2 stride read back exactly by the shader.
      expect(values.halfStride).toBe(4);
      for (const name of ["halfUnit", "halfSubnormal", "halfMaxFinite"]) near(name, green);

      // R187-318 and R187-320: one interleaved instance stream (color at 0, other at 4, stride 8), shader 0.5*color + 0.5*other.
      const rec0 = [128, 0, 128, 255], rec1 = [0, 128, 128, 255], rec1Edited = [128, 128, 255, 255];
      near("d1i0", rec0); near("d1i1", rec1); near("d1i0Edited", rec0); near("d1i1Edited", rec1Edited);
      near("d2i0", rec0); near("d2i1", rec0); near("d2i2", rec1); near("d2i3", rec1);
      near("d2i0Edited", rec0); near("d2i1Edited", rec0); near("d2i2Edited", rec1Edited); near("d2i3Edited", rec1Edited);
      near("d2Gap", black);
      // The edit of one 4-byte field is uploaded as a partial write, never the whole stream.
      expect(values.d1EditBytes).toBeGreaterThan(0);
      expect(values.d1EditBytes).toBeLessThanOrEqual(8);
      expect(values.d2EditBytes).toBeGreaterThan(0);
      expect(values.d2EditBytes).toBeLessThanOrEqual(8);

      // R187-331: one shared group, two owners, one upload per edit, buffer released after the final owner.
      expect(values.groupUploads).toBe(2);
      expect(values.groupReleased).toEqual([false, false, true]);
      expect(values.groupBufferDisposed).toBe(true);
      if (backend === "webgl2") {
        near("groupLeft", [255, 0, 0, 255]); near("groupRight", [255, 0, 0, 255]);
        near("groupLeftEdited", green); near("groupRightEdited", green);
      }

      // R187-317: external buffer views (WebGL2 only, like three's GLBufferAttribute).
      if (backend === "webgl2") {
        near("externalDraw", green);
        expect(values.externalUploads).toBe(0);
        expect(values.externalWrite).toBe("EXTERNAL_BUFFER_READONLY");
        expect(values.externalStale).toBe("EXTERNAL_BUFFER_STALE");
        expect(values.externalOverflow).toBe("BUFFER_OVERFLOW");
        expect(values.callerBufferAliveAfterDispose).toBe(true);
        expect(values.disposedViewRejected).toBe("INVALID_RESOURCE");
      } else {
        expect(values.externalSupported).toBe(false);
      }
    });
  }
});

async function openPage(page: Page, origin: string): Promise<void> {
  const url = `${origin}/__r187_streams__.html`;
  await page.route(url, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  await page.goto(url);
}

async function streamCases(page: Page, backend: Backend): Promise<Result> {
  return page.evaluate(async (selectedBackend) => {
    const paths = ["/packages/rendering/src/index.ts", "/packages/rendering/src/webgpu.ts", "/packages/rendering/src/resources/UniformGroup.ts"];
    const [rendering, gpuModule, groups] = await Promise.all(paths.map((path) => import(path)));
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    document.body.append(canvas);
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (selectedBackend === "webgpu" && !gpu) throw new Error("WEBGPU_UNAVAILABLE: navigator.gpu");
    const adapter = selectedBackend === "webgpu" ? await gpu!.requestAdapter() : null;
    if (selectedBackend === "webgpu" && !adapter) throw new Error("WEBGPU_UNAVAILABLE: adapter");
    // R187-317: the caller's buffer is created and filled before the device adopts the same context.
    const gl = selectedBackend === "webgl2" ? canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true }) : null;
    if (selectedBackend === "webgl2" && !gl) throw new Error("WEBGL2_UNAVAILABLE");
    let callerBuffer: WebGLBuffer | null = null;
    if (gl) {
      callerBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, callerBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    const device = selectedBackend === "webgl2"
      ? rendering.WebGL2Device.create({ canvas, antialias: false, preserveDrawingBuffer: true, errorCheckMode: "strict" })
      : await gpuModule.WebGPUDevice.create({ gpu, adapter, canvas, requireNativeRendering: true });
    const { VertexBuffer, VertexFormat, ShaderModule, RenderPipeline } = rendering;
    const { UniformGroup } = groups;
    const samples: Record<string, number[]> = {};
    const values: Record<string, unknown> = {};
    const disposables: Array<{ dispose(): void }> = [];
    const errorCode = (run: () => unknown): string => {
      try { run(); return "NO_ERROR"; } catch (error) { return String((error as { code?: string }).code ?? (error as Error).message); }
    };
    const read = async (name: string, x: number, y = size / 2): Promise<void> => {
      const pixels = selectedBackend === "webgpu" ? await device.readPixelsAsync(x, y, 1, 1) : device.readPixels(x, y, 1, 1);
      samples[name] = Array.from(pixels as Uint8Array);
    };
    const target = (): void => {
      const next = device.createRenderTarget({ width: size, height: size, format: "rgba8", depth: true, label: "r187-streams" });
      disposables.push(next);
      device.setRenderTarget(next);
      device.setViewport(0, 0, size, size);
      device.clear([0, 0, 0, 1]);
    };
    const pipeline = (shader: unknown, vertexFormat: unknown) => {
      const created = new RenderPipeline({ shader: (shader as { compile(d: unknown): unknown }).compile(device), vertexFormat, requiredAttributes: [],
        renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
      disposables.push(created);
      return created;
    };
    const upload = () => device.getBufferUploadStats() as { vertexBytes: number; bytes: number; updates: number };
    const fullScreen = new VertexBuffer(VertexFormat.P3, 3);
    [[-1, -1, 0], [3, -1, 0], [-1, 3, 0]].forEach((value, i) => fullScreen.setAttribute(i, "position", value));
    const okFs = `#version 300 es
precision highp float;
in float v_ok;
out vec4 outColor;
void main() { outColor = v_ok > 0.5 ? vec4(0.0, 1.0, 0.0, 1.0) : vec4(1.0, 0.0, 0.0, 1.0); }`;
    const okWgslFs = `@fragment fn main(@location(0) ok: f32) -> @location(0) vec4<f32> { return select(vec4<f32>(1.0, 0.0, 0.0, 1.0), vec4<f32>(0.0, 1.0, 0.0, 1.0), ok > 0.5); }`;

    device.beginFrame(size, size);
    let frameActive = true;
    try {
      // R187-314
      const names = Array.from({ length: 12 }, (_, i) => `s${String(i).padStart(2, "0")}`);
      const maxAttributes = gl ? Math.min(16, gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number) : 16;
      const locations: ReadonlyMap<string, number> = rendering.assignCustomAttributeLocations(names, { maxVertexAttributes: maxAttributes, reserved: [0] });
      values.scalarLocations = [...locations.values()];
      values.scalarOverflow = errorCode(() => rendering.assignCustomAttributeLocations([...names, "s12"], { maxVertexAttributes: 16, reserved: [0, 1, 2, 3] }));
      const scalarFormat = new VertexFormat([
        { semantic: "position", components: 3, offset: 0, shaderLocation: 0 },
        ...names.map((name, i) => ({ semantic: `custom:${name}`, shaderName: `a_${name}`, components: 1, offset: 12 + i * 4, shaderLocation: locations.get(name)! }))
      ], 60);
      const scalars = new VertexBuffer(scalarFormat, 3);
      [[-1, -1, 0], [3, -1, 0], [-1, 3, 0]].forEach((value, v) => {
        scalars.setAttribute(v, "position", value);
        names.forEach((name, i) => scalars.setAttribute(v, `custom:${name}`, [i + 1]));
      });
      const scalarShader = new ShaderModule({ label: "r187-314", marker: "r187-314",
        vertex: `#version 300 es
// r187-314
layout(location=0) in vec3 a_position;
${names.map((name) => `layout(location=${locations.get(name)}) in float a_${name};`).join("\n")}
out float v_ok;
void main() { float sum = ${names.map((name) => `a_${name}`).join(" + ")}; v_ok = sum == 78.0 ? 1.0 : 0.0; gl_Position = vec4(a_position, 1.0); }`,
        fragment: `#version 300 es
// r187-314
${okFs.slice("#version 300 es\n".length)}`,
        webgpu: {
          vertex: `// r187-314
struct Output { @builtin(position) position: vec4<f32>, @location(0) ok: f32 };
@vertex fn main(@location(0) position: vec3<f32>, ${names.map((name) => `@location(${locations.get(name)}) ${name}: f32`).join(", ")}) -> Output {
 var out: Output; let sum = ${names.join(" + ")}; out.ok = select(0.0, 1.0, sum == 78.0); out.position = vec4<f32>(position, 1.0); return out;
}`,
          fragment: `// r187-314
${okWgslFs}`
        }
      });
      target();
      device.draw(pipeline(scalarShader, scalarFormat).createDrawCommand({ vertexBuffer: scalars.upload(device), vertexCount: 3 }));
      await read("twelveScalars", size / 2);

      // R187-316
      const halfFormat = new VertexFormat([
        { semantic: "position", components: 3, offset: 0, shaderLocation: 0 },
        { semantic: "custom:half", shaderName: "a_half", components: 2, offset: 0, type: "float16", bufferSlot: 1, shaderLocation: 1 }
      ], 12, [{ slot: 1, stride: 4, stepMode: "vertex" }]);
      values.halfStride = 4;
      const halfShader = new ShaderModule({ label: "r187-316", marker: "r187-316",
        vertex: `#version 300 es
// r187-316
layout(location=0) in vec3 a_position;
layout(location=1) in vec2 a_half;
uniform vec2 u_expect;
out float v_ok;
void main() { v_ok = all(equal(a_half, u_expect)) ? 1.0 : 0.0; gl_Position = vec4(a_position, 1.0); }`,
        fragment: `#version 300 es
// r187-316
${okFs.slice("#version 300 es\n".length)}`,
        portableBindings: [{ name: "u_expect", kind: "vec2" }],
        webgpu: {
          vertex: `// r187-316
/* @aura3d-bindings */
struct Output { @builtin(position) position: vec4<f32>, @location(0) ok: f32 };
@vertex fn main(@location(0) position: vec3<f32>, @location(1) half: vec2<f32>) -> Output {
 var out: Output; out.ok = select(0.0, 1.0, all(half == aura.u_expect)); out.position = vec4<f32>(position, 1.0); return out;
}`,
          fragment: `// r187-316
/* @aura3d-bindings */
${okWgslFs}`
        }
      });
      const halfPipeline = pipeline(halfShader, halfFormat);
      const smallestSubnormal = 2 ** -24;
      for (const [name, pair] of [["halfUnit", [1, -1]], ["halfSubnormal", [smallestSubnormal, 1023 * smallestSubnormal]], ["halfMaxFinite", [65504, -65504]]] as const) {
        const halves = new VertexBuffer(halfFormat, 3, 1);
        for (let v = 0; v < 3; v += 1) halves.setAttribute(v, "custom:half", [...pair]);
        target();
        device.draw(halfPipeline.createDrawCommand({ vertexBuffer: fullScreen.upload(device), vertexBuffers: [fullScreen.upload(device), halves.upload(device)],
          vertexCount: 3, uniforms: new Map([["u_expect", [...pair]]]) }));
        await read(name, size / 2);
      }

      // R187-318 / R187-320
      const instanceShader = new ShaderModule({ label: "r187-318", marker: "r187-318",
        vertex: `#version 300 es
// r187-318
layout(location=0) in vec3 a_position;
layout(location=1) in vec4 a_color;
layout(location=2) in vec4 a_other;
uniform vec2 u_layout;
out vec4 v_color;
void main() { v_color = 0.5 * a_color + 0.5 * a_other; gl_Position = vec4(a_position.x + u_layout.x + u_layout.y * float(gl_InstanceID), a_position.y, 0.0, 1.0); }`,
        fragment: `#version 300 es
// r187-318
precision highp float;
in vec4 v_color;
out vec4 outColor;
void main() { outColor = vec4(v_color.rgb, 1.0); }`,
        portableBindings: [{ name: "u_layout", kind: "vec2" }],
        webgpu: {
          vertex: `// r187-318
/* @aura3d-bindings */
struct Output { @builtin(position) position: vec4<f32>, @location(0) color: vec4<f32> };
@vertex fn main(@builtin(instance_index) instance: u32, @location(0) position: vec3<f32>, @location(1) color: vec4<f32>, @location(2) other: vec4<f32>) -> Output {
 var out: Output; out.color = 0.5 * color + 0.5 * other;
 out.position = vec4<f32>(position.x + aura.u_layout.x + aura.u_layout.y * f32(instance), position.y, 0.5, 1.0); return out;
}`,
          fragment: `// r187-318
/* @aura3d-bindings */
@fragment fn main(@location(0) color: vec4<f32>) -> @location(0) vec4<f32> { return vec4<f32>(color.rgb, 1.0); }`
        }
      });
      const px = (ndc: number): number => Math.round((ndc + 1) * size / 2);
      for (const divisor of [1, 2]) {
        const format = new VertexFormat([
          { semantic: "position", components: 3, offset: 0, shaderLocation: 0 },
          { semantic: "custom:color", shaderName: "a_color", components: 4, offset: 0, type: "uint8", normalized: true, bufferSlot: 1, shaderLocation: 1 },
          { semantic: "custom:other", shaderName: "a_other", components: 4, offset: 4, type: "uint8", normalized: true, bufferSlot: 1, shaderLocation: 2 }
        ], 12, [{ slot: 1, stride: 8, stepMode: "instance", divisor }]);
        const triangle = new VertexBuffer(format, 3);
        [[-0.15, -0.3, 0], [0.15, -0.3, 0], [0, 0.3, 0]].forEach((value, i) => triangle.setAttribute(i, "position", value));
        const records = new VertexBuffer(format, 2, 1);
        records.setAttribute(0, "custom:color", [255, 0, 0, 255]);
        records.setAttribute(1, "custom:color", [0, 255, 0, 255]);
        records.setAttribute(0, "custom:other", [0, 0, 255, 255]);
        records.setAttribute(1, "custom:other", [0, 0, 255, 255]);
        const instanceCount = 2 * divisor;
        const step = 2 / instanceCount;
        const start = -1 + step / 2;
        const centers = Array.from({ length: instanceCount }, (_, i) => px(start + step * i));
        const instancePipeline = pipeline(instanceShader, format);
        const drawAll = (): void => device.draw(instancePipeline.createDrawCommand({ vertexBuffer: triangle.upload(device),
          vertexBuffers: [triangle.upload(device), records.upload(device)], vertexCount: 3, instanceCount, uniforms: new Map([["u_layout", [start, step]]]) }));
        target(); drawAll();
        for (let i = 0; i < instanceCount; i += 1) await read(`d${divisor}i${i}`, centers[i]!);
        if (divisor === 2) await read("d2Gap", px(start + step / 2));
        records.upload(device);
        const before = upload();
        records.setAttribute(1, "custom:color", [255, 255, 255, 255]);
        records.upload(device);
        values[`d${divisor}EditBytes`] = upload().vertexBytes - before.vertexBytes;
        target(); drawAll();
        for (let i = 0; i < instanceCount; i += 1) await read(`d${divisor}i${i}Edited`, centers[i]!);
      }

      // R187-331
      const group = new UniformGroup(device, "Shared", [["tint", "vec4"], ["scale", "float"]], { binding: 0 });
      group.set("tint", [1, 0, 0, 1]).set("scale", 1);
      const drawA = group.retain(), drawB = group.retain();
      const groupBuffer = group.buffer;
      if (selectedBackend === "webgl2") {
        const groupShader = new ShaderModule({ label: "r187-331", marker: "r187-331",
          vertex: `#version 300 es
// r187-331
layout(location=0) in vec3 a_position;
uniform float u_x;
void main() { gl_Position = vec4(a_position.x * 0.2 + u_x, a_position.y * 0.2, 0.0, 1.0); }`,
          fragment: `#version 300 es
// r187-331
precision highp float;
layout(std140) uniform Shared { vec4 tint; float scale; };
out vec4 outColor;
void main() { outColor = tint * scale; }`,
          portableBindings: [{ name: "u_x", kind: "float" }]
        });
        const groupPipeline = pipeline(groupShader, VertexFormat.P3);
        const drawPair = (): void => {
          for (const [owner, x] of [[drawA, -0.5], [drawB, 0.5]] as const) {
            owner.bind();
            device.draw(groupPipeline.createDrawCommand({ vertexBuffer: fullScreen.upload(device), vertexCount: 3, uniforms: new Map([["u_x", x]]) }));
          }
        };
        target(); drawPair(); await read("groupLeft", px(-0.4)); await read("groupRight", px(0.6));
        group.set("tint", [0, 1, 0, 1]);
        target(); drawPair(); await read("groupLeftEdited", px(-0.4)); await read("groupRightEdited", px(0.6));
      } else {
        drawA.bind(); drawB.bind();
        group.set("tint", [0, 1, 0, 1]);
        drawA.bind(); drawB.bind();
      }
      values.groupUploads = group.uploads;
      values.groupReleased = [group.release(), group.release(), group.release()];
      values.groupBufferDisposed = groupBuffer.disposed;

      // R187-317
      values.externalSupported = typeof device.wrapExternalBuffer === "function";
      if (gl && callerBuffer) {
        const solid = new ShaderModule({ label: "r187-317", marker: "r187-317",
          vertex: `#version 300 es
// r187-317
layout(location=0) in vec3 a_position;
void main() { gl_Position = vec4(a_position, 1.0); }`,
          fragment: `#version 300 es
// r187-317
precision highp float;
out vec4 outColor;
void main() { outColor = vec4(0.0, 1.0, 0.0, 1.0); }`
        });
        const before = upload();
        const view = device.wrapExternalBuffer(callerBuffer, { usage: "vertex", byteLength: 36, generation: device.generation, stride: 12, count: 3 });
        const solidPipeline = pipeline(solid, VertexFormat.P3);
        target();
        device.draw(solidPipeline.createDrawCommand({ vertexBuffer: view, vertexCount: 3 }));
        await read("externalDraw", size / 2);
        values.externalUploads = upload().vertexBytes - before.vertexBytes;
        values.externalWrite = errorCode(() => device.updateBuffer(view, 0, new Float32Array(3)));
        values.externalStale = errorCode(() => device.wrapExternalBuffer(callerBuffer, { usage: "vertex", byteLength: 36, generation: device.generation + 1 }));
        values.externalOverflow = errorCode(() => device.wrapExternalBuffer(callerBuffer, { usage: "vertex", byteLength: 48 }));
        view.dispose();
        values.callerBufferAliveAfterDispose = gl.isBuffer(callerBuffer);
        values.disposedViewRejected = errorCode(() => device.draw(solidPipeline.createDrawCommand({ vertexBuffer: view, vertexCount: 3 })));
      }
      device.endFrame();
      frameActive = false;
      const diagnostics = device.getDiagnostics();
      return { backend: device.kind, samples, values, lastError: diagnostics.lastError ?? null };
    } finally {
      if (frameActive) device.endFrame();
      for (const item of disposables) item.dispose();
      device.dispose();
      canvas.remove();
    }
  }, backend);
}
