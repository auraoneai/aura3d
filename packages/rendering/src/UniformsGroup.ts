import type { RenderDevice } from "./RenderDevice";
import { UniformLayout, type UniformFieldDescriptor } from "./UniformLayout";
import { UniformBlock } from "./resources/UniformBlock";

export type UniformGroupValue = number | readonly number[] | Float32Array;
export interface UniformGroupField extends UniformFieldDescriptor {
  readonly value: UniformGroupValue;
}

// Slots 0 and 1 belong to AuraFrame and AuraLights. Reserve the rest of
// the WebGL2 minimum per-stage budget for portable blocks.
export const FIRST_SHARED_UNIFORM = 2;
export const MAX_SHARED_UNIFORMS = 10;

function identifier(name: string): void {
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) || /^(gl_|aura$|AuraShared)/.test(name)) {
    throw new Error(`Invalid shared uniform identifier: ${name}`);
  }
}

function definition(fields: readonly UniformGroupField[]) {
  for (const field of fields) {
    identifier(field.name);
    if (!["float", "vec2", "vec3", "vec4", "mat4"].includes(field.type)) throw new Error("Invalid uniform group type");
    if ((field.arrayLength ?? 1) > 1 && (field.type === "float" || field.type === "vec2")) {
      throw new Error("Shared uniform arrays require a 16-byte stride. Use vec3, vec4 or mat4");
    }
  }
  const layout = new UniformLayout(fields.map(({ value: _, ...field }) => field));
  if (layout.byteLength > 16384) throw new Error("Uniform group exceeds the portable 16 KiB limit");
  layout.fields.forEach(Object.freeze);
  Object.freeze(layout.fields);
  Object.freeze(layout);
  const fingerprint = JSON.stringify(layout.fields.map(f => [f.name, f.type, f.arrayLength, f.offset, f.byteLength]));
  const defaults = Object.freeze(fields.map(field => Object.freeze({
    ...field, value: typeof field.value === "number" ? field.value : Object.freeze(Array.from(field.value))
  })));
  const reflect = (backend: "webgl2" | "webgpu") => Object.freeze({
    byteLength: layout.byteLength,
    fields: Object.freeze(layout.fields.map(field => {
      const type = backend === "webgl2" ? field.type : field.type === "float" ? "f32"
        : field.type === "mat4" ? "mat4x4<f32>" : `${field.type}<f32>`;
      const count = field.arrayLength ?? 1;
      return Object.freeze({ ...field, shaderType: count === 1 ? type :
        backend === "webgl2" ? `${type}[${count}]` : `array<${type}, ${count}>` });
    }))
  });
  return Object.freeze({ layout, fingerprint, defaults, webgl2: reflect("webgl2"), webgpu: reflect("webgpu") });
}

/**
 * Shared numeric material data. Each device gets one buffer, irrespective
 * of material count or binding order. Final material release frees all
 * buffers. dispose() closes admission and lets existing owners finish.
 */
export class UniformsGroup {
  readonly definition: ReturnType<typeof definition>;
  private readonly values: Record<string, UniformGroupValue> = Object.create(null);
  private packed: Float32Array;
  private revision = 0;
  private readonly resources = new Map<RenderDevice, { block: UniformBlock; revision: number }>();
  private readonly owners = new Set<object>();
  private closed = false;

  constructor(readonly name: string, fields: readonly UniformGroupField[]) {
    identifier(name);
    this.definition = definition(fields);
    for (const field of this.definition.defaults) this.values[field.name] = field.value;
    this.packed = this.pack(this.values);
  }

  get fingerprint(): string { return this.definition.fingerprint; }
  get ownerCount(): number { return this.owners.size; }
  get disposed(): boolean { return this.closed && !this.owners.size; }

  private pack(values: Record<string, UniformGroupValue>): Float32Array {
    const data = this.definition.layout.pack(values);
    if (!data.every(Number.isFinite)) throw new Error("Uniform group requires finite float32 values");
    return data;
  }

  set(name: string, value: UniformGroupValue): this {
    if (this.disposed) throw new Error("Disposed uniform group");
    this.definition.layout.getField(name);
    const next = typeof value === "number" ? value : Array.from(value);
    const packed = this.pack({ ...this.values, [name]: next });
    if (!this.packed.every((n, i) => Object.is(n, packed[i]))) this.revision++;
    this.values[name] = next;
    this.packed = packed;
    return this;
  }

  copy(name = this.name): UniformsGroup {
    return new UniformsGroup(name, this.definition.defaults.map(field => ({ ...field, value: this.values[field.name]! })));
  }

  retain(owner: object): void {
    if (this.closed) throw new Error("Disposed uniform group cannot acquire a new owner");
    this.owners.add(owner);
  }

  release(owner: object): void {
    if (this.owners.delete(owner) && !this.owners.size) this.freeBuffers();
  }

  private freeBuffers(): void {
    const resources = [...this.resources.values()];
    this.resources.clear();
    for (const { block } of resources) block.dispose();
  }

  dispose(): void {
    this.closed = true;
    if (!this.owners.size) this.freeBuffers();
  }

  bind(device: RenderDevice, index = 0): void {
    if (this.disposed) throw new Error("Disposed uniform group");
    if (!device.bindUniformBuffer || !Number.isInteger(index) || index < 0 || index >= MAX_SHARED_UNIFORMS) {
      throw new Error("Invalid shared uniform binding");
    }
    let resource = this.resources.get(device);
    if (!resource || resource.block.buffer.disposed) {
      resource?.block.dispose();
      const fields = this.definition.webgl2.fields.map(f => [f.name, f.shaderType] as const);
      const block = new UniformBlock(device, this.name, fields, { trackPartialUpdates: true });
      resource = { block, revision: -1 };
      this.resources.set(device, resource);
    }
    const { block } = resource;
    const changed = resource.revision !== this.revision;
    if (changed) block.data.set(this.packed);
    // Native blocks also check generation and context restoration on upload.
    if (changed || device.generation !== undefined || device.onDeviceLost || device.onDeviceRestored) block.upload();
    resource.revision = this.revision;
    device.bindUniformBuffer(block.buffer, FIRST_SHARED_UNIFORM + index);
  }

  declarations(index: number): { glsl: string; wgsl: string } {
    const type = `AuraShared${index}`;
    const glsl = this.definition.layout.fields.map(f =>
      `  highp ${f.type} ${f.name}${(f.arrayLength ?? 1) > 1 ? `[${f.arrayLength}]` : ""};`).join("\n");
    const wgsl = this.definition.webgpu.fields.map(f => `  ${f.name}: ${f.shaderType},`).join("\n");
    return {
      glsl: `layout(std140) uniform ${type} {\n${glsl}\n} ${this.name};`,
      wgsl: `struct ${type} {\n${wgsl}\n};\n@group(1) @binding(${index}) var<uniform> ${this.name}: ${type};`
    };
  }
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function preset(name: string, fields: readonly UniformGroupField[]) {
  const schema = definition(fields);
  return Object.freeze({ ...schema, create: (instance = name) => new UniformsGroup(instance, schema.defaults) });
}

/** Immutable layout metadata and factories for independently editable shared groups. */
export const UniformsLib = Object.freeze({
  frame: preset("frame", [
    { name: "viewMatrix", type: "mat4", value: identity },
    { name: "projectionMatrix", type: "mat4", value: identity },
    { name: "cameraPosition", type: "vec3", value: [0, 0, 0] },
    { name: "time", type: "float", value: 0 },
    { name: "resolution", type: "vec2", value: [1, 1] }
  ]),
  fog: preset("fog", [
    { name: "color", type: "vec3", value: [1, 1, 1] },
    { name: "density", type: "float", value: 0 },
    { name: "distanceRange", type: "vec2", value: [1, 1000] }
  ]),
  lights: preset("lights", [
    { name: "ambient", type: "vec3", value: [0, 0, 0] },
    { name: "sunDirection", type: "vec3", value: [0, 1, 0] },
    { name: "sunColor", type: "vec3", value: [1, 1, 1] },
    { name: "sunIntensity", type: "float", value: 1 },
    { name: "lightCount", type: "float", value: 0 },
    { name: "lightData", type: "vec4", arrayLength: 96, value: Array(384).fill(0) }
  ]),
  mapTransforms: preset("mapTransforms", [
    { name: "baseColor", type: "mat4", value: identity },
    { name: "normal", type: "mat4", value: identity },
    { name: "metallicRoughness", type: "mat4", value: identity }
  ]),
  physicalLobes: preset("physicalLobes", [
    { name: "metalness", type: "float", value: 0 },
    { name: "roughness", type: "float", value: 1 },
    { name: "ior", type: "float", value: 1.5 },
    { name: "transmission", type: "float", value: 0 },
    { name: "clearcoat", type: "float", value: 0 },
    { name: "clearcoatRoughness", type: "float", value: 0 },
    { name: "sheenColor", type: "vec3", value: [0, 0, 0] },
    { name: "sheenRoughness", type: "float", value: 1 },
    { name: "iridescence", type: "float", value: 0 },
    { name: "anisotropy", type: "float", value: 0 },
    { name: "dispersion", type: "float", value: 0 }
  ])
});
