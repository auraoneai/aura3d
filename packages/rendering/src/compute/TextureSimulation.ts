import { beginTimedCompute } from "../webgpu/PassTimestamps";
/** Each dependency is exposed as a texture named after its field. Expressions
 * return a vec4 at integer coordinates "cell". For example, "texelFetch(a,
 * cell, 0)" on GL and "textureLoad(a, cell, 0)" on WebGPU. */
export interface SimulationVariable {
  readonly name: string;
  readonly initial: Float32Array;
  readonly dependencies: readonly string[];
  readonly glsl?: string;
  readonly wgsl?: string;
}

export interface TextureSimulation {
  readonly steps: number;
  /** Queue one simultaneous update of all fields. */
  step(): void;
  /** Borrow the current native texture until disposal. Its identity alternates. */
  texture(name: string): unknown;
  read(name: string): Promise<Float32Array>;
  dispose(): void;
}

interface NativeTexture { createView(): unknown; destroy(): void }
interface ReadBuffer {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  destroy(): void;
}
interface SimulationDevice {
  limits: { maxTextureDimension2D: number; maxSampledTexturesPerShaderStage: number; maxBufferSize: number };
  queue: {
    writeTexture(dst: object, data: Float32Array, layout: object, size: object): void;
    submit(commands: unknown[]): void;
  };
  createShaderModule(spec: object): unknown;
  createComputePipelineAsync(spec: object): Promise<unknown>;
  createTexture(spec: object): NativeTexture;
  createBuffer(spec: object): ReadBuffer;
  createBindGroupLayout(spec: object): unknown;
  createPipelineLayout(spec: object): unknown;
  createBindGroup(spec: object): unknown;
  createCommandEncoder(): {
    copyTextureToBuffer(src: object, dst: object, size: object): void;
    beginComputePass(): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(slot: number, group: unknown): void;
      dispatchWorkgroups(x: number, y: number): void;
      end(): void;
    };
    finish(): unknown;
  };
}

type Target = { texture: unknown };
type Pair = [Target, Target];
type Field = SimulationVariable & { inputs: readonly number[]; expression: string };
interface Driver {
  pairs: Pair[];
  advance(side: number): void;
  read(index: number, side: number): Promise<Float32Array>;
  dispose(): void;
}

export async function createTextureSimulation(options: {
  readonly width: number;
  readonly height: number;
  readonly variables: readonly SimulationVariable[];
} & ({ backend: "webgpu"; device: unknown } | { backend: "webgl2"; gl: WebGL2RenderingContext })): Promise<TextureSimulation> {
  const { width, height, variables, backend } = options;
  if (backend !== "webgl2" && backend !== "webgpu") throw new Error("Unsupported simulation backend");
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid simulation dimensions");
  if (!Array.isArray(variables) || !variables.length) throw new Error("Simulation requires at least one variable");
  const names = new Map<string, number>();
  variables.forEach(({ name, initial }, i) => {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || names.has(name) ||
        /^(?:cell|targetField|resultField|main|gl_.*)$/.test(name)) throw new Error("Duplicate or invalid simulation variable " + name);
    if (!(initial instanceof Float32Array) || initial.length !== width * height * 4) throw new Error("Expected RGBA32F initial data for " + name);
    names.set(name, i);
  });
  function index(name: string) {
    const i = names.get(name);
    if (i === undefined) throw new Error("Unknown simulation variable " + name);
    return i;
  }
  const fields = variables.map((variable: SimulationVariable): Field => {
    const { dependencies } = variable;
    if (!Array.isArray(dependencies) || new Set(dependencies).size !== dependencies.length) throw new Error("Invalid simulation dependencies");
    const expression = backend === "webgpu" ? variable.wgsl : variable.glsl;
    if (typeof expression !== "string" || !expression.trim()) throw new Error("Missing " + backend + " expression for " + variable.name);
    return { ...variable, dependencies: [...dependencies], inputs: dependencies.map(index), expression };
  });
  const driver = options.backend === "webgpu"
    ? await webgpu(options.device as SimulationDevice, width, height, fields)
    : webgl(options.gl, width, height, fields);
  let steps = 0;
  let disposed = false;
  function side() {
    if (disposed) throw new Error("Simulation disposed");
    return steps % 2;
  }
  return {
    get steps() { return steps; },
    step() { driver.advance(side()); steps++; },
    texture(name) { return driver.pairs[index(name)][side()].texture; },
    async read(name) { return driver.read(index(name), side()); },
    dispose() {
      if (!disposed) driver.dispose();
      disposed = true;
    }
  };
}

async function webgpu(device: SimulationDevice, width: number, height: number, fields: Field[]): Promise<Driver> {
  if (!device?.limits || !device.createComputePipelineAsync) throw new Error("Simulation requires a WebGPU device");
  const size = { width, height };
  const bytesPerRow = Math.ceil(width * 16 / 256) * 256;
  if (Math.max(width, height) > device.limits.maxTextureDimension2D || bytesPerRow * height > device.limits.maxBufferSize ||
      fields.some(f => f.inputs.length > device.limits.maxSampledTexturesPerShaderStage)) throw new Error("Simulation exceeds WebGPU limits");
  const textures: NativeTexture[] = [];
  const dispose = () => textures.forEach(texture => texture.destroy());
  function allocate() {
    const texture = device.createTexture({ size, format: "rgba32float", usage: 0x0f }); // copy src/dst, sampled, storage
    textures.push(texture);
    return { texture, view: texture.createView() };
  }
  try {
    const pairs = fields.map(field => {
      const first = allocate();
      device.queue.writeTexture({ texture: first.texture }, field.initial, { bytesPerRow: width * 16 }, size);
      return [first, allocate()] as [typeof first, typeof first];
    });
    const pipelines = await Promise.all(fields.map(async ({ dependencies, inputs, expression, name }) => {
      const code = `
${dependencies.map((dep, j) => `@group(0) @binding(${j}) var ${dep}: texture_2d<f32>;`).join("\n")}
@group(0) @binding(${inputs.length}) var targetField: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  if (invocation.x >= ${width}u || invocation.y >= ${height}u) { return; }
  let cell = vec2i(invocation.xy);
  textureStore(targetField, cell, ${expression});
}`;
      const layout = device.createBindGroupLayout({ entries: [
        ...inputs.map((_, binding) => ({ binding, visibility: 4, texture: { sampleType: "unfilterable-float" } })),
        { binding: inputs.length, visibility: 4, storageTexture: { format: "rgba32float", access: "write-only" } }
      ] });
      const pipeline = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module: device.createShaderModule({ code, label: name }), entryPoint: "main" }
      });
      return { pipeline, layout, inputs };
    }));
    const passes = pipelines.map(({ pipeline, layout, inputs }, i) => {
      const groups = [0, 1].map(side => device.createBindGroup({ layout, entries: [
        ...inputs.map((dep, binding) => ({ binding, resource: pairs[dep][side].view })),
        { binding: inputs.length, resource: pairs[i][1 - side].view }
      ] }));
      return { pipeline, groups };
    });
    return {
      pairs, dispose,
      advance(side) {
        const encoder = device.createCommandEncoder();
        const pass = beginTimedCompute(device, encoder, "TextureSimulation.pass");
        for (const { pipeline, groups } of passes) {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, groups[side]);
          pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        }
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
      async read(i, side) {
        const buffer = device.createBuffer({ size: bytesPerRow * height, usage: 9 }); // map read + copy dst
        try {
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer({ texture: pairs[i][side].texture }, { buffer, bytesPerRow }, size);
          device.queue.submit([encoder.finish()]);
          await buffer.mapAsync(1);
          const src = new Float32Array(buffer.getMappedRange());
          const out = new Float32Array(width * height * 4);
          for (let y = 0; y < height; y++) {
            const start = y * bytesPerRow / 4;
            out.set(src.subarray(start, start + width * 4), y * width * 4);
          }
          return out;
        } finally { buffer.destroy(); }
      }
    };
  } catch (error) { dispose(); throw error; }
}

function webgl(gl: WebGL2RenderingContext, width: number, height: number, fields: Field[]): Driver {
  const units = Math.max(1, ...fields.map(field => field.inputs.length));
  if (!gl?.getExtension("EXT_color_buffer_float")) throw new Error("Simulation requires EXT_color_buffer_float");
  if (Math.max(width, height) > gl.getParameter(gl.MAX_TEXTURE_SIZE) || units > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) {
    throw new Error("Simulation exceeds WebGL2 limits");
  }
  const cleanup: (() => void)[] = [];
  function dispose() { while (cleanup.length) cleanup.pop()!(); }
  // Preserve the application's framebuffer, sampling and raster state even on a failed compile.
  function isolated<T>(operation: () => T): T {
    if (gl.isContextLost()) throw new Error("Simulation context lost");
    const restore: (() => void)[] = [];
    const save = (param: number, apply: (value: any) => void) => {
      const value = gl.getParameter(param);
      restore.push(() => apply(value));
    };
    save(gl.ACTIVE_TEXTURE, value => gl.activeTexture(value));
    save(gl.DRAW_FRAMEBUFFER_BINDING, value => gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, value));
    save(gl.READ_FRAMEBUFFER_BINDING, value => gl.bindFramebuffer(gl.READ_FRAMEBUFFER, value));
    save(gl.CURRENT_PROGRAM, value => gl.useProgram(value));
    save(gl.VERTEX_ARRAY_BINDING, value => gl.bindVertexArray(value));
    save(gl.VIEWPORT, v => gl.viewport(v[0], v[1], v[2], v[3]));
    save(gl.COLOR_WRITEMASK, v => gl.colorMask(v[0], v[1], v[2], v[3]));
    try {
      for (let i = 0; i < units; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        save(gl.TEXTURE_BINDING_2D, value => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, value); });
        save(gl.SAMPLER_BINDING, value => gl.bindSampler(i, value));
        gl.bindSampler(i, null);
      }
      for (const cap of [gl.CULL_FACE, gl.DEPTH_TEST, gl.BLEND, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.RASTERIZER_DISCARD, gl.SAMPLE_COVERAGE, gl.SAMPLE_ALPHA_TO_COVERAGE]) {
        if (gl.isEnabled(cap)) {
          restore.push(() => gl.enable(cap));
          gl.disable(cap);
        }
      }
      for (const param of [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS, gl.UNPACK_ROW_LENGTH,
        gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL]) {
        save(param, value => gl.pixelStorei(param, value));
        gl.pixelStorei(param, 0);
      }
      save(gl.PIXEL_PACK_BUFFER_BINDING, value => gl.bindBuffer(gl.PIXEL_PACK_BUFFER, value));
      save(gl.PIXEL_UNPACK_BUFFER_BINDING, value => gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, value));
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.colorMask(true, true, true, true);
      return operation();
    } finally { while (restore.length) restore.pop()!(); }
  }
  function allocate(data: Float32Array | null) {
    const texture = gl.createTexture();
    if (!texture) throw new Error("Simulation texture allocation failed");
    cleanup.push(() => gl.deleteTexture(texture));
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error("Simulation framebuffer allocation failed");
    cleanup.push(() => gl.deleteFramebuffer(framebuffer));
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete simulation framebuffer");
    return { texture, framebuffer };
  }
  function shader(type: number, source: string) {
    const handle = gl.createShader(type);
    if (!handle) throw new Error("Simulation shader allocation failed");
    cleanup.push(() => gl.deleteShader(handle));
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(handle) || "Simulation shader failed");
    return handle;
  }
  try {
    return isolated(() => {
      const vao = gl.createVertexArray();
      if (!vao) throw new Error("Simulation vertex array allocation failed");
      cleanup.push(() => gl.deleteVertexArray(vao));
      const vertex = shader(gl.VERTEX_SHADER, `#version 300 es
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`);
      const pairs = fields.map(({ initial }) => [allocate(initial), allocate(null)] as [ReturnType<typeof allocate>, ReturnType<typeof allocate>]);
      const passes = fields.map(({ dependencies, inputs, expression }) => {
        const fragment = shader(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
precision highp int;
${dependencies.map(dep => `uniform highp sampler2D ${dep};`).join("\n")}
out vec4 resultField;
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  resultField = ${expression};
}`);
        const program = gl.createProgram();
        if (!program) throw new Error("Simulation program allocation failed");
        cleanup.push(() => gl.deleteProgram(program));
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Simulation link failed");
        gl.useProgram(program);
        dependencies.forEach((dep, j) => gl.uniform1i(gl.getUniformLocation(program, dep), j));
        return { program, inputs };
      });
      return {
        pairs, dispose,
        advance(side: number) {
          isolated(() => {
            gl.bindVertexArray(vao);
            passes.forEach(({ program, inputs }, i) => {
              gl.useProgram(program);
              gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pairs[i][1 - side].framebuffer);
              inputs.forEach((dep, j) => {
                gl.activeTexture(gl.TEXTURE0 + j);
                gl.bindTexture(gl.TEXTURE_2D, pairs[dep][side].texture);
              });
              gl.drawArrays(gl.TRIANGLES, 0, 3);
            });
          });
        },
        async read(i: number, side: number) {
          return isolated(() => {
            const out = new Float32Array(width * height * 4);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pairs[i][side].framebuffer);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
            return out;
          });
        }
      };
    });
  } catch (error) { dispose(); throw error; }
}
