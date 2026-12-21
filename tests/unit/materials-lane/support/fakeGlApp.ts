/**
 * Mounts a scene with `createAuraApp` on a recording WebGL2 context (tests/support/fakeWebGl2.ts). The context links
 * every program, reflects vertex attributes from the vertex stage only, and advertises the float colour-buffer
 * extensions unless `hdr: false`. It executes no GLSL; tests read the linked program sources.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { makeFakeGl } from "../../../support/fakeWebGl2";

const preprocessed = new Map<string, string>();
/** The source after the GLSL preprocessor (glslangValidator -E), so `#ifdef`-disabled uniforms are not counted active. */
export function preprocess(source: string, stage: "vert" | "frag"): string {
  const key = `${stage}\n${source}`;
  const known = preprocessed.get(key);
  if (known !== undefined) return known;
  const dir = mkdtempSync(join(tmpdir(), "a3d-mat-pp-"));
  let result = source;
  try {
    writeFileSync(join(dir, `s.${stage}`), source);
    const res = spawnSync("glslangValidator", ["-E", join(dir, `s.${stage}`)], { encoding: "utf8" });
    if (res.status === 0 && res.stdout) result = res.stdout;
  } catch { /* tool missing: keep the raw source (an overestimate) */ } finally { rmSync(dir, { recursive: true, force: true }); }
  preprocessed.set(key, result);
  return result;
}

export function fakeGlCanvas(options: { readonly hdr?: boolean; readonly size?: number } = {}) {
  const fake = makeFakeGl();
  const size = options.size ?? 64;
  const ext: Record<string, unknown> = options.hdr === false ? {} : { EXT_color_buffer_float: {}, OES_texture_float_linear: {}, EXT_color_buffer_half_float: {}, EXT_float_blend: {} };
  const link = (fake.gl as unknown as { linkProgram(p: unknown): void }).linkProgram;
  const baseGetParameter = (fake.gl as unknown as { getParameter(p: number): unknown }).getParameter;
  const limits = new Map<number, number>([
    // Apple GPUs through ANGLE/Metal (Chrome on macOS): 16 per stage, 32 combined.
    [Reflect.get(fake.gl as object, "MAX_TEXTURE_IMAGE_UNITS") as number, 16],
    [Reflect.get(fake.gl as object, "MAX_VERTEX_TEXTURE_IMAGE_UNITS") as number, 16],
    [Reflect.get(fake.gl as object, "MAX_COMBINED_TEXTURE_IMAGE_UNITS") as number, 32]
  ]);
  const overrides: Record<string, unknown> = {
    getParameter: (parameter: number) => limits.get(parameter) ?? baseGetParameter(parameter),
    // Honour explicit `layout(location = N)` declarations as a real link does.
    getAttribLocation: (program: { shaders: { source: string }[]; attrs: string[] }, name: string) => {
      const vertex = program.shaders.find((shader) => /gl_Position/.test(shader.source));
      const explicit = vertex?.source.match(new RegExp(`layout\\s*\\(\\s*location\\s*=\\s*(\\d+)\\s*\\)\\s*in\\s+\\w+\\s+${name}\\s*;`));
      if (explicit) return Number(explicit[1]);
      return program.attrs.indexOf(name);
    },
    getExtension: (name: string) => ext[name] ?? null,
    getSupportedExtensions: () => Object.keys(ext),
    linkProgram: (program: { shaders: { source: string }[]; attrs: string[] }) => {
      link(program);
      const vertex = program.shaders.find((shader) => /gl_Position/.test(shader.source));
      if (vertex) program.attrs = [...new Set([...vertex.source.matchAll(/\b(?:in|attribute)\s+\w+\s+(\w+)\s*;/g)].map((m) => m[1]!))];
      // A real link reports only active uniforms: drop names the program never uses beyond their declaration. The
      // preprocessor runs first (glslangValidator -E when installed), so uses inside inactive #if blocks do not count.
      const text = program.shaders.map((shader) => preprocess(shader.source, /gl_Position/.test(shader.source) ? "vert" : "frag").replace(/\/\/[^\n]*/g, "")).join("\n");
      (program as unknown as { uniforms: string[] }).uniforms = (program as unknown as { uniforms: string[] }).uniforms.filter((name) => {
        const uses = text.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0;
        const declarations = text.match(new RegExp(`\\buniform\\s+(?:highp\\s+|mediump\\s+|lowp\\s+)?\\w+\\s+${name}\\b`, "g"))?.length ?? 0;
        return uses > declarations;
      });
    }
  };
  // Reflect each uniform with the GL type and array size its declaration names, so matrix and sampler uniforms bind
  // the way they do on a real context (the shared fake reports every uniform as one float).
  const TYPE_NAMES: Readonly<Record<string, string>> = {
    float: "FLOAT", vec2: "FLOAT_VEC2", vec3: "FLOAT_VEC3", vec4: "FLOAT_VEC4", int: "INT", ivec2: "INT_VEC2", ivec3: "INT_VEC3", ivec4: "INT_VEC4",
    uint: "UNSIGNED_INT", bool: "BOOL", mat2: "FLOAT_MAT2", mat3: "FLOAT_MAT3", mat4: "FLOAT_MAT4",
    sampler2D: "SAMPLER_2D", samplerCube: "SAMPLER_CUBE", sampler3D: "SAMPLER_3D", sampler2DArray: "SAMPLER_2D_ARRAY",
    sampler2DShadow: "SAMPLER_2D_SHADOW", usampler2D: "UNSIGNED_INT_SAMPLER_2D", isampler2D: "INT_SAMPLER_2D"
  };
  // The WebGL 2 enum values the renderer's binder keys uniform types by (the shared fake numbers constants itself).
  const GL_ENUM: Readonly<Record<string, number>> = {
    FLOAT: 0x1406, FLOAT_VEC2: 0x8b50, FLOAT_VEC3: 0x8b51, FLOAT_VEC4: 0x8b52, INT: 0x1404, INT_VEC2: 0x8b53, INT_VEC3: 0x8b54,
    INT_VEC4: 0x8b55, UNSIGNED_INT: 0x1405, BOOL: 0x8b56, FLOAT_MAT2: 0x8b5a, FLOAT_MAT3: 0x8b5b, FLOAT_MAT4: 0x8b5c,
    SAMPLER_2D: 0x8b5e, SAMPLER_CUBE: 0x8b60, SAMPLER_3D: 0x8b5f, SAMPLER_2D_ARRAY: 0x8dc1, SAMPLER_2D_SHADOW: 0x8b62,
    UNSIGNED_INT_SAMPLER_2D: 0x8dd2, INT_SAMPLER_2D: 0x8dca
  };
  const glConstant = (name: string) => GL_ENUM[name] ?? (Reflect.get(fake.gl as object, name) as number);
  const uniformInfo = new WeakMap<object, { name: string; type: number; size: number }[]>();
  overrides.getActiveUniform = (program: { shaders: { source: string }[]; uniforms: string[] }, index: number) => {
    let list = uniformInfo.get(program);
    if (!list) {
      const declared = new Map<string, { type: string; size: number }>();
      for (const shader of program.shaders) {
        for (const match of shader.source.matchAll(/\buniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(\w+)\s+(\w+)(?:\[(\d+)\])?\s*;/g)) {
          declared.set(match[2]!, { type: match[1]!, size: match[3] ? Number(match[3]) : 1 });
        }
      }
      list = program.uniforms.map((name) => {
        const entry = declared.get(name);
        const type = TYPE_NAMES[entry?.type ?? "float"] ?? "FLOAT";
        return { name: entry && entry.size > 1 ? `${name}[0]` : name, type: glConstant(type), size: entry?.size ?? 1 };
      });
      uniformInfo.set(program, list);
    }
    return list[index] ?? null;
  };
  for (const [name, value] of Object.entries(GL_ENUM)) overrides[name] = value;
  const gl = new Proxy(fake.gl as object, { get: (target, key) => Reflect.get(overrides, key) ?? Reflect.get(target, key) });
  class FakeCanvas {
    width = size; height = size; style = {}; parentElement = null; clientWidth = size; clientHeight = size; dataset = {};
    getBoundingClientRect() { return { width: size, height: size, left: 0, top: 0, right: size, bottom: size }; }
    setAttribute() {} hasAttribute() { return true; } getAttribute() { return null; }
    getContext() { return gl; } addEventListener() {} removeEventListener() {}
  }
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.stubGlobal("window", { innerWidth: size, innerHeight: size, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, location: { href: "http://localhost/", search: "" } });
  return { canvas: new FakeCanvas() as unknown as HTMLCanvasElement, programSources: fake.programSources, calls: fake.calls };
}
