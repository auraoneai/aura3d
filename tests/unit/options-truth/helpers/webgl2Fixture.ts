// Native-shaped WebGL2 context for the options-truth tests: records program sources, scalar/vec3 uniforms, 3-D texture
// uploads and draws on the real WebGL2Device path (no pixels).
import { WebGL2Device } from "../../../../packages/rendering/src/WebGL2Device";

/** Native-shaped WebGL2 context recording program sources, float uniforms and draws (no pixels). */
export function webgl2Fixture() {
  const constants = new Map<string, number>();
  const value = (name: string): number => {
    if (!constants.has(name)) constants.set(name, constants.size + 1);
    return constants.get(name)!;
  };
  const state = { currentProgram: null as unknown, framebuffer: null as unknown,
    shaders: new Map<unknown, string>(), programs: new Map<unknown, string[]>(),
    draws: [] as { program: string[]; framebuffer: unknown; floats: Map<string, number>; vec3s: Map<string, readonly number[]> }[], floats: new Map<unknown, Map<string, number>>(),
    vec3s: new Map<unknown, Map<string, readonly number[]>>(), texImage3D: [] as unknown[][] };
  let nextId = 0;
  const gl = new Proxy({ drawingBufferColorSpace: "srgb" } as Record<string, unknown>, {
    get(target, property) {
      const name = String(property);
      if (name === "drawingBufferColorSpace") return "srgb";
      if (name === "drawingBufferWidth" || name === "drawingBufferHeight") return 8;
      if (name === "getContextAttributes") return () => ({ alpha: false, premultipliedAlpha: false });
      if (name === "NO_ERROR") return 0;
      if (name === "getError") return () => 0;
      if (name === "getParameter") return (parameter: number) => {
        if (parameter === value("CURRENT_PROGRAM")) return state.currentProgram;
        if (parameter === value("FRAMEBUFFER_BINDING") || parameter === value("DRAW_FRAMEBUFFER_BINDING") || parameter === value("READ_FRAMEBUFFER_BINDING")) return state.framebuffer;
        if (parameter === value("READ_BUFFER") || parameter === value("DRAW_BUFFER0")) return value("COLOR_ATTACHMENT0");
        return 8;
      };
      if (name === "shaderSource") return (shader: unknown, source: string) => { state.shaders.set(shader, source); };
      if (name === "attachShader") return (program: unknown, shader: unknown) => {
        state.programs.set(program, [...(state.programs.get(program) ?? []), state.shaders.get(shader) ?? ""]);
      };
      if (name === "useProgram") return (program: unknown) => { state.currentProgram = program; };
      if (name === "bindFramebuffer") return (_t: number, fb: unknown) => { state.framebuffer = fb; };
      if (name === "checkFramebufferStatus") return () => value("FRAMEBUFFER_COMPLETE");
      if (name === "getExtension") return (ext: string) => ext === "EXT_color_buffer_float" ? {} : null;
      if (name === "getShaderParameter") return () => true;
      if (name === "getProgramParameter") return (_p: unknown, parameter: number) => parameter === value("LINK_STATUS") ? true : 0;
      if (name === "getUniformBlockIndex") return () => value("INVALID_INDEX");
      if (name === "getUniformLocation") return (_p: unknown, uniform: string) => uniform;
      if (name === "uniform1f" || name === "uniform1i") return (uniform: string, scalar: number) => {
        const m = state.floats.get(state.currentProgram) ?? new Map<string, number>();
        m.set(uniform, scalar);
        state.floats.set(state.currentProgram, m);
      };
      if (name === "uniform3f") return (uniform: string, x: number, y: number, z: number) => {
        const m = state.vec3s.get(state.currentProgram) ?? new Map<string, readonly number[]>();
        m.set(uniform, [x, y, z]);
        state.vec3s.set(state.currentProgram, m);
      };
      if (name === "texImage3D") return (...args: unknown[]) => { state.texImage3D.push(args); };
      if (name === "drawArrays") return () => {
        state.draws.push({ program: state.programs.get(state.currentProgram) ?? [], framebuffer: state.framebuffer,
          floats: new Map(state.floats.get(state.currentProgram) ?? []), vec3s: new Map(state.vec3s.get(state.currentProgram) ?? []) });
      };
      if (name === "fenceSync") return () => null;
      if (name === "isContextLost") return () => false;
      if (/^[A-Z0-9_]+$/.test(name)) return value(name);
      if (name.startsWith("create")) return () => ({ id: ++nextId });
      return Reflect.get(target, property) ?? (() => undefined);
    }
  }) as unknown as WebGL2RenderingContext;
  const canvas = { getContext: () => gl, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  return { device, state };
}

