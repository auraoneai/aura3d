import { RenderDeviceError } from "../RenderDevice";

type GL = WebGL2RenderingContext;
const active = new WeakMap<object, object>();

/** Reserve before accessing the context. A failed constructor must release its own reservation only. */
export function reserveSurface(canvas: object): () => void {
  if (active.has(canvas)) throw new RenderDeviceError("WebGL2 canvas already in use", "WEBGL2_CANVAS_IN_USE");
  const owner = {};
  active.set(canvas, owner);
  return () => { if (active.get(canvas) === owner) active.delete(canvas); };
}

/** Only used at explicit integration boundaries, never in the draw loop. */
export function captureContext(gl: GL): () => void {
  const restore: (() => void)[] = [];
  const read = (key: number) => gl.getParameter(key);
  const remember = (apply: (...args: number[]) => void, ...keys: number[]) => {
    const values = keys.map(read);
    restore.push(() => apply(...values));
  };
  const flags = [gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.DITHER, gl.POLYGON_OFFSET_FILL,
    gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE, gl.SCISSOR_TEST, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD];
  for (const flag of flags) {
    const enabled = gl.isEnabled(flag);
    restore.push(() => enabled ? gl.enable(flag) : gl.disable(flag));
  }
  const viewport = read(gl.VIEWPORT), scissor = read(gl.SCISSOR_BOX), clear = read(gl.COLOR_CLEAR_VALUE);
  const mask = read(gl.COLOR_WRITEMASK), depth = read(gl.DEPTH_WRITEMASK), range = read(gl.DEPTH_RANGE);
  const blend = read(gl.BLEND_COLOR), coverage = read(gl.SAMPLE_COVERAGE_VALUE), invert = read(gl.SAMPLE_COVERAGE_INVERT);
  restore.push(() => {
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
    gl.clearColor(clear[0], clear[1], clear[2], clear[3]);
    gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
    gl.depthMask(depth);
    gl.depthRange(range[0], range[1]);
    gl.blendColor(blend[0], blend[1], blend[2], blend[3]);
    gl.sampleCoverage(coverage, invert);
  });
  remember(v => gl.depthFunc(v), gl.DEPTH_FUNC);
  remember(v => gl.clearDepth(v), gl.DEPTH_CLEAR_VALUE);
  remember(v => gl.clearStencil(v), gl.STENCIL_CLEAR_VALUE);
  remember(v => gl.frontFace(v), gl.FRONT_FACE);
  remember(v => gl.cullFace(v), gl.CULL_FACE_MODE);
  remember(v => gl.lineWidth(v), gl.LINE_WIDTH);
  remember((a,b) => gl.polygonOffset(a,b), gl.POLYGON_OFFSET_FACTOR, gl.POLYGON_OFFSET_UNITS);
  remember((a,b) => gl.blendEquationSeparate(a,b), gl.BLEND_EQUATION_RGB, gl.BLEND_EQUATION_ALPHA);
  remember((a,b,c,d) => gl.blendFuncSeparate(a,b,c,d), gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA);
  for (const side of [gl.FRONT, gl.BACK]) {
    const front = side === gl.FRONT;
    remember(v => gl.stencilMaskSeparate(side,v), front ? gl.STENCIL_WRITEMASK : gl.STENCIL_BACK_WRITEMASK);
    remember((a,b,c) => gl.stencilFuncSeparate(side,a,b,c), front ? gl.STENCIL_FUNC : gl.STENCIL_BACK_FUNC,
      front ? gl.STENCIL_REF : gl.STENCIL_BACK_REF, front ? gl.STENCIL_VALUE_MASK : gl.STENCIL_BACK_VALUE_MASK);
    remember((a,b,c) => gl.stencilOpSeparate(side,a,b,c), front ? gl.STENCIL_FAIL : gl.STENCIL_BACK_FAIL,
      front ? gl.STENCIL_PASS_DEPTH_FAIL : gl.STENCIL_BACK_PASS_DEPTH_FAIL, front ? gl.STENCIL_PASS_DEPTH_PASS : gl.STENCIL_BACK_PASS_DEPTH_PASS);
  }
  for (const key of [gl.PACK_ALIGNMENT, gl.UNPACK_ALIGNMENT, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
    gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS,
    gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_IMAGES, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS]) {
    remember(value => gl.pixelStorei(key,value), key);
  }
  const program = read(gl.CURRENT_PROGRAM), vao = read(gl.VERTEX_ARRAY_BINDING), renderbuffer = read(gl.RENDERBUFFER_BINDING);
  const draw = read(gl.DRAW_FRAMEBUFFER_BINDING), source = read(gl.READ_FRAMEBUFFER_BINDING);
  restore.push(() => {
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
  });
  const slots = read(gl.MAX_UNIFORM_BUFFER_BINDINGS);
  for (let i = 0; i < slots; i++) {
    const buffer = gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, i);
    const offset = gl.getIndexedParameter(gl.UNIFORM_BUFFER_START, i), size = gl.getIndexedParameter(gl.UNIFORM_BUFFER_SIZE, i);
    restore.push(() => buffer && size ? gl.bindBufferRange(gl.UNIFORM_BUFFER,i,buffer,offset,size) : gl.bindBufferBase(gl.UNIFORM_BUFFER,i,buffer));
  }
  for (const [target, key] of [[gl.ARRAY_BUFFER, gl.ARRAY_BUFFER_BINDING], [gl.ELEMENT_ARRAY_BUFFER, gl.ELEMENT_ARRAY_BUFFER_BINDING],
    [gl.PIXEL_PACK_BUFFER, gl.PIXEL_PACK_BUFFER_BINDING], [gl.PIXEL_UNPACK_BUFFER, gl.PIXEL_UNPACK_BUFFER_BINDING],
    [gl.COPY_READ_BUFFER, gl.COPY_READ_BUFFER_BINDING], [gl.COPY_WRITE_BUFFER, gl.COPY_WRITE_BUFFER_BINDING], [gl.UNIFORM_BUFFER, gl.UNIFORM_BUFFER_BINDING]]) {
    const binding = read(key);
    restore.push(() => gl.bindBuffer(target, binding));
  }
  const unit = read(gl.ACTIVE_TEXTURE), units = read(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
  try {
    for (let i = 0; i < units; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      const sampler = read(gl.SAMPLER_BINDING), image = read(gl.TEXTURE_BINDING_2D), volume = read(gl.TEXTURE_BINDING_3D);
      const array = read(gl.TEXTURE_BINDING_2D_ARRAY), cube = read(gl.TEXTURE_BINDING_CUBE_MAP);
      restore.push(() => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindSampler(i, sampler);
        gl.bindTexture(gl.TEXTURE_2D, image);
        gl.bindTexture(gl.TEXTURE_3D, volume);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, array);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
      });
    }
  } finally { gl.activeTexture(unit); }
  return () => {
    if (gl.isContextLost()) return;
    try { for (const apply of restore) apply(); }
    finally { gl.activeTexture(unit); }
  };
}

export function resetForeignState(gl: GL): void {
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  for (const flag of [gl.RASTERIZER_DISCARD, gl.SAMPLE_COVERAGE, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.POLYGON_OFFSET_FILL,
    gl.SCISSOR_TEST, gl.STENCIL_TEST, gl.BLEND, gl.CULL_FACE]) gl.disable(flag);
  gl.enable(gl.DITHER);
  gl.colorMask(true,true,true,true);
  gl.depthMask(true);
  gl.depthRange(0,1);
  gl.frontFace(gl.CCW);
  gl.cullFace(gl.BACK);
  gl.blendEquation(gl.FUNC_ADD);
  gl.stencilMask(0xffffffff);
  gl.lineWidth(1);
  for (const key of [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS, gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT,
    gl.UNPACK_SKIP_IMAGES, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL]) gl.pixelStorei(key,0);
  gl.pixelStorei(gl.PACK_ALIGNMENT,4);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.BROWSER_DEFAULT_WEBGL);
  gl.activeTexture(gl.TEXTURE0);
}
