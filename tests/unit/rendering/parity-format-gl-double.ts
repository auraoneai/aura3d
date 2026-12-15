import { WebGL2Device } from "../../../packages/rendering/src";

export interface GlCall { readonly name: string; readonly args: readonly unknown[] }

/**
 * A recording WebGL2 double for the format tests: every constant has a unique number and a name, every call is
 * recorded with constant arguments translated back to their names, and extensions are present only when listed.
 * It allocates nothing and draws nothing; it shows which GL calls the device issues for a format.
 */
export function createFormatGlDouble(options: { readonly extensions?: readonly string[]; readonly readPixels?: (args: readonly unknown[], out: ArrayBufferView) => void; readonly bufferData?: (out: ArrayBufferView) => void } = {}) {
  const calls: GlCall[] = [];
  const names = new Map<number, string>();
  const values = new Map<string, number>([["NO_ERROR", 0], ["NONE", 0]]);
  const constant = (name: string): number => {
    let value = values.get(name);
    if (value === undefined) {
      value = 0x10000 + values.size;
      values.set(name, value);
      names.set(value, name);
    }
    return value;
  };
  const extensions = new Set(options.extensions ?? []);
  const integerFormat = (internalFormat: number): boolean => /(UI|I)$/.test(names.get(internalFormat) ?? "");
  let nextId = 1;
  const overrides: Record<string, unknown> = {
    // Keep the six consecutive cube faces separate from generated enum names.
    TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
    NO_ERROR: 0,
    NONE: 0,
    // Real bit values, so a test can tell which buffers one gl.clear call covers.
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x100,
    STENCIL_BUFFER_BIT: 0x400,
    // A fence that has already signalled: asynchronous readback finishes on the next poll.
    fenceSync: () => ({ sync: true }),
    clientWaitSync: () => constant("ALREADY_SIGNALED"),
    getBufferSubData: (_target: number, _offset: number, out: ArrayBufferView) => {
      calls.push({ name: "getBufferSubData", args: [out.constructor.name, out.byteLength] });
      options.bufferData?.(out);
    },
    getError: () => 0,
    isContextLost: () => false,
    getExtension: (name: string) => (extensions.has(name) ? {} : null),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    getParameter: (pname: number) => (pname === constant("MAX_SAMPLES") ? 4 : pname === constant("ACTIVE_TEXTURE") ? constant("TEXTURE0")
      : pname === constant("MAX_COLOR_ATTACHMENTS") || pname === constant("MAX_DRAW_BUFFERS") ? 8 : null),
    // Integer formats are not multisampled; everything else offers 4, 2 and 1 samples.
    getInternalformatParameter: (_target: number, internalFormat: number) => new Int32Array(integerFormat(internalFormat) ? [] : [4, 2, 1])
  };
  const record = (name: string) => (...args: unknown[]): unknown => {
    calls.push({ name, args: args.map((arg) => (typeof arg === "number" && names.has(arg) ? names.get(arg)! : arg)) });
    if (name === "readPixels" && ArrayBuffer.isView(args[6])) options.readPixels?.(calls.at(-1)!.args, args[6]);
    return undefined;
  };
  const gl = new Proxy({}, {
    get(_target, property) {
      const name = String(property);
      if (name in overrides) return overrides[name];
      if (/^[A-Z0-9_]+$/.test(name)) return constant(name);
      if (name.startsWith("create")) return () => { calls.push({ name, args: [] }); return { id: nextId++ }; };
      return record(name);
    }
  }) as unknown as WebGL2RenderingContext;
  const canvas = {
    getContext: (type: string) => (type === "webgl2" ? gl : null),
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  calls.length = 0;
  return { device, calls, named: (name: string) => calls.filter((call) => call.name === name) };
}
