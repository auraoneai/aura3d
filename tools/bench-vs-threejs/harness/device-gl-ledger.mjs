// Track API-visible storage, including mip chains and transient allocations.
// Driver-private memory is not observable. Refuse formats we cannot account for.
const groups = [
  [1, "R8 R8_SNORM R8I R8UI ALPHA LUMINANCE RED STENCIL_INDEX8"],
  [2, "RG8 RG8_SNORM RG8I RG8UI R16F R16I R16UI RGBA4 RGB565 RGB5_A1 DEPTH_COMPONENT16 LUMINANCE_ALPHA RG"],
  [3, "RGB RGB8 SRGB8 RGB8_SNORM RGB8I RGB8UI DEPTH_COMPONENT24"],
  [4, "RGBA RGBA8 RGBA8_SNORM SRGB8_ALPHA8 RGBA8I RGBA8UI R32F R32I R32UI RG16F RG16I RG16UI RGB10_A2 RGB10_A2UI R11F_G11F_B10F RGB9_E5 DEPTH24_STENCIL8 DEPTH_COMPONENT32F"],
  [6, "RGB16F RGB16I RGB16UI"],
  [8, "RGBA16F RGBA16I RGBA16UI RG32F RG32I RG32UI DEPTH32F_STENCIL8"],
  [12, "RGB32F RGB32I RGB32UI"],
  [16, "RGBA32F RGBA32I RGBA32UI"]
];

export function hook(target, name, decorate, undo) {
  const original = target[name];
  if (typeof original !== "function") return;
  const own = Object.getOwnPropertyDescriptor(target, name);
  const wrapped = decorate(original.bind(target));
  target[name] = wrapped;
  undo.push(() => {
    if (target[name] !== wrapped) return;
    if (own) Object.defineProperty(target, name, own);
    else delete target[name];
  });
}

export function observeGL(gl, undo) {
  const sizes = new Map();
  for (const [bytes, names] of groups) {
    for (const name of names.split(" ")) if (gl[name] !== undefined) sizes.set(gl[name], bytes);
  }
  const allocations = new Map(), images = new Map(), framebuffers = new WeakMap();
  let live = 0, peak = 0, serial = 0, compileMs = 0, failure;
  let passes = [], target = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const fail = message => { failure ??= message; };
  function allocate(object, bytes) {
    if (!object || !Number.isSafeInteger(bytes) || bytes < 0) return fail("unknown GL allocation");
    live += bytes - (allocations.get(object) ?? 0);
    peak = Math.max(peak, live);
    if (bytes) allocations.set(object, bytes);
    else allocations.delete(object);
  }
  function after(name, record, object = gl) {
    hook(object, name, invoke => (...args) => {
      const result = invoke(...args);
      record(...args);
      return result;
    }, undo);
  }
  for (const kind of ["Texture", "Buffer", "Renderbuffer"]) after("delete" + kind, object => {
    if (object) { images.delete(object); allocate(object, 0); }
  });
  after("bufferData", type => {
    const binding = ["ARRAY_BUFFER", "ELEMENT_ARRAY_BUFFER", "PIXEL_PACK_BUFFER", "PIXEL_UNPACK_BUFFER",
      "COPY_READ_BUFFER", "COPY_WRITE_BUFFER", "TRANSFORM_FEEDBACK_BUFFER", "UNIFORM_BUFFER"].find(key => gl[key] === type);
    if (!binding) return fail("unknown GL buffer binding");
    allocate(gl.getParameter(gl[binding + "_BINDING"]), gl.getBufferParameter(type, gl.BUFFER_SIZE));
  });
  function renderbuffer() {
    const read = key => gl.getRenderbufferParameter(gl.RENDERBUFFER, gl["RENDERBUFFER_" + key]);
    allocate(gl.getParameter(gl.RENDERBUFFER_BINDING),
      read("WIDTH") * read("HEIGHT") * Math.max(1, read("SAMPLES")) * sizes.get(read("INTERNAL_FORMAT")));
  }
  after("renderbufferStorage", renderbuffer);
  after("renderbufferStorageMultisample", renderbuffer);

  function binding(type) {
    const face = type >= gl.TEXTURE_CUBE_MAP_POSITIVE_X && type <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z;
    const key = face || type === gl.TEXTURE_CUBE_MAP ? "CUBE_MAP" :
      type === gl.TEXTURE_2D_ARRAY ? "2D_ARRAY" : type === gl.TEXTURE_3D ? "3D" : "2D";
    return gl.getParameter(gl["TEXTURE_BINDING_" + key]);
  }
  function image(type, level, format, w, h, d, pixelType, count = 1) {
    const object = binding(type);
    let bytes = sizes.get(format);
    if ([gl.RGBA, gl.RGB, gl.ALPHA, gl.LUMINANCE, gl.LUMINANCE_ALPHA].includes(format) &&
        pixelType !== gl.UNSIGNED_BYTE) return fail("unsupported unsized GL format");
    if (!bytes || !object) return fail("unknown GL texture format");
    const levels = images.get(object) ?? new Map();
    images.set(object, levels);
    for (let i = 0; i < count; i++) {
      levels.set(type + "/" + (level + i), { type, w, h, d, format, pixelType,
        bytes: w * h * d * bytes * (type === gl.TEXTURE_CUBE_MAP ? 6 : 1) });
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      if (type === gl.TEXTURE_3D) d = Math.max(1, d >> 1);
    }
    allocate(object, [...levels.values()].reduce((sum, l) => sum + l.bytes, 0));
  }
  after("texStorage2D", (type, count, format, w, h) => image(type, 0, format, w, h, 1, null, count));
  after("texStorage3D", (type, count, format, w, h, d) => image(type, 0, format, w, h, d, null, count));
  after("texImage2D", (type, level, format, ...args) => {
    if (args.length === 3) {
      const [, pixelType, src] = args;
      image(type, level, format, src.videoWidth || src.naturalWidth || src.width,
        src.videoHeight || src.naturalHeight || src.height, 1, pixelType);
    } else image(type, level, format, args[0], args[1], 1, args[4]);
  });
  after("texImage3D", (type, level, format, w, h, d, border, external, pixelType) =>
    image(type, level, format, w, h, d, pixelType));
  after("generateMipmap", type => {
    const levels = images.get(binding(type));
    if (!levels) return fail("unknown GL mip chain");
    for (const [key, base] of [...levels]) {
      if (!key.endsWith("/0")) continue;
      const { w, h, d, format, pixelType } = base;
      image(base.type, 0, format, w, h, d, pixelType,
        1 + Math.floor(Math.log2(Math.max(w, h, type === gl.TEXTURE_3D ? d : 1))));
    }
  });
  for (const name of ["compressedTexImage2D", "compressedTexImage3D", "copyTexImage2D"]) {
    after(name, () => fail("untracked GL allocation: " + name));
  }
  after("bindFramebuffer", (type, object) => {
    if (type !== gl.READ_FRAMEBUFFER) target = object;
  });
  function draw(mode, count, instances = 1) {
    if (target && !framebuffers.has(target)) framebuffers.set(target, ++serial);
    const name = target ? "framebuffer-" + framebuffers.get(target) : "display";
    if (passes.at(-1)?.name !== name) passes.push({ name, draws: 0, triangles: 0 });
    const pass = passes.at(-1);
    pass.draws++;
    if (mode === gl.TRIANGLES) pass.triangles += Math.floor(count / 3) * instances;
    if (mode === gl.TRIANGLE_STRIP || mode === gl.TRIANGLE_FAN) pass.triangles += Math.max(count - 2, 0) * instances;
  }
  after("drawArrays", (mode, first, count) => draw(mode, count));
  after("drawElements", (mode, count) => draw(mode, count));
  after("drawArraysInstanced", (mode, first, count, instances) => draw(mode, count, instances));
  after("drawElementsInstanced", (mode, count, type, offset, instances) => draw(mode, count, instances));
  after("drawRangeElements", (mode, start, end, count) => draw(mode, count));
  const multi = gl.getExtension("WEBGL_multi_draw");
  if (multi) {
    for (const arrays of [true, false]) for (const instanced of [true, false]) {
      const name = "multiDraw" + (arrays ? "Arrays" : "Elements") + (instanced ? "Instanced" : "") + "WEBGL";
      after(name, (...args) => {
        const c = arrays ? 3 : 1, n = args.length - 3;
        for (let i = 0; i < args.at(-1); i++) draw(args[0], args[c][args[c + 1] + i],
          instanced ? args[n][args[n + 1] + i] : 1);
      }, multi);
    }
  }
  for (const name of ["compileShader", "linkProgram"]) hook(gl, name, invoke => (...args) => {
    const start = performance.now();
    try { return invoke(...args); } finally { compileMs += performance.now() - start; }
  }, undo);
  return {
    // readPixels accepts an undersized or converted source on some drivers.
    // Check the allocation backing the actual attachment before readback.
    verifyTarget(target, width, height, format) {
      const prior = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
      try {
        const query = key => gl.getFramebufferAttachmentParameter(gl.READ_FRAMEBUFFER,
          target.attachment ?? gl.COLOR_ATTACHMENT0, key);
        const texture = query(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
        if (query(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) !== gl.TEXTURE ||
            query(gl.FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL) !== 0) throw new Error("expected level-zero GL texture");
        const source = images.get(texture)?.get(gl.TEXTURE_2D + "/0");
        if (!source || source.format !== format || source.w !== width || source.h !== height) {
          throw new Error("invalid GL capture target format or dimensions");
        }
        return texture;
      } finally { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prior); }
    },
    begin() { passes = []; },
    read() {
      if (failure) throw new Error(failure);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error("GL context lost or error");
      const sample = { passes, gpuBytes: peak, steadyBytes: live, compileMs };
      peak = live;
      compileMs = 0;
      return sample;
    }
  };
}
