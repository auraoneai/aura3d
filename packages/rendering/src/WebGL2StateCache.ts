export interface WebGL2StateCacheDescriptor {
  readonly label: string;
  readonly backend?: "webgl2";
  readonly detail?: string;
}

export interface WebGL2StateCacheStats {
  readonly issued: number;
  readonly skipped: number;
  readonly byOperation: Readonly<Record<string, { readonly issued: number; readonly skipped: number }>>;
}

export interface WebGL2StateCacheSnapshot {
  readonly program: unknown;
  readonly vertexArray: unknown;
  readonly arrayBuffer: unknown;
  readonly elementArrayBuffer: unknown;
  readonly framebuffer: unknown;
  readonly viewport: readonly [number, number, number, number] | null;
  readonly scissor: readonly [number, number, number, number] | null;
  readonly colorMask: readonly [boolean, boolean, boolean, boolean] | null;
  readonly polygonOffset: readonly [number, number] | null;
  readonly stencilFunc: readonly [number, number, number] | null;
  readonly stencilMask: number | null;
  readonly stencilOp: readonly [number, number, number] | null;
  readonly activeTextureUnit: number | null;
  readonly depthMask: boolean | null;
  readonly depthFunc: number | null;
  readonly cullFace: number | null;
  readonly blendFunc: readonly [number, number, number, number] | null;
  readonly blendEquation: readonly [number, number] | null;
  readonly enabled: Readonly<Record<number, boolean>>;
  readonly textures: Readonly<Record<string, unknown>>;
  readonly samplers: Readonly<Record<number, unknown>>;
  readonly stats: WebGL2StateCacheStats;
}

type Operation =
  | "activeTexture"
  | "bindBuffer"
  | "bindBufferBase"
  | "bindFramebuffer"
  | "bindSampler"
  | "bindTexture"
  | "bindVertexArray"
  | "blendFunc"
  | "blendEquation"
  | "colorMask"
  | "cullFace"
  | "depthFunc"
  | "depthMask"
  | "disable"
  | "enable"
  | "polygonOffset"
  | "scissor"
  | "stencilFunc"
  | "stencilMask"
  | "stencilOp"
  | "useProgram"
  | "viewport";

interface OperationStats {
  issued: number;
  skipped: number;
}

const OPERATIONS: readonly Operation[] = [
  "activeTexture",
  "bindBuffer",
  "bindBufferBase",
  "bindFramebuffer",
  "bindSampler",
  "bindTexture",
  "bindVertexArray",
  "blendFunc",
  "blendEquation",
  "colorMask",
  "cullFace",
  "depthFunc",
  "depthMask",
  "disable",
  "enable",
  "polygonOffset",
  "scissor",
  "stencilFunc",
  "stencilMask",
  "stencilOp",
  "useProgram",
  "viewport"
];

const OP_ACTIVE_TEXTURE = 0;
const OP_BIND_BUFFER = 1;
const OP_BIND_BUFFER_BASE = 2;
const OP_BIND_FRAMEBUFFER = 3;
const OP_BIND_SAMPLER = 4;
const OP_BIND_TEXTURE = 5;
const OP_BIND_VERTEX_ARRAY = 6;
const OP_BLEND_FUNC = 7;
const OP_BLEND_EQUATION = 8;
const OP_COLOR_MASK = 9;
const OP_CULL_FACE = 10;
const OP_DEPTH_FUNC = 11;
const OP_DEPTH_MASK = 12;
const OP_DISABLE = 13;
const OP_ENABLE = 14;
const OP_POLYGON_OFFSET = 15;
const OP_SCISSOR = 16;
const OP_STENCIL_FUNC = 17;
const OP_STENCIL_MASK = 18;
const OP_STENCIL_OP = 19;
const OP_USE_PROGRAM = 20;
const OP_VIEWPORT = 21;

const OPERATION_INDEX = new Map<string, number>(OPERATIONS.map((op, index) => [op, index]));
const FAST_TEXTURE_UNIT_COUNT = 32;
const TEXTURE_2D_TARGET = 0x0de1;
const TEXTURE_CUBE_MAP_TARGET = 0x8513;

export class WebGL2StateCache {
  readonly backend = "webgl2" as const;
  private currentProgram: unknown = UNSET;
  private currentVertexArray: unknown = UNSET;
  private currentArrayBuffer: unknown = UNSET;
  private currentElementArrayBuffer: unknown = UNSET;
  private currentFramebuffer: unknown = UNSET;

  private hasViewport = false;
  private vpX = 0; private vpY = 0; private vpW = 0; private vpH = 0;

  private hasScissor = false;
  private scX = 0; private scY = 0; private scW = 0; private scH = 0;

  private hasColorMask = false;
  private cmR = true; private cmG = true; private cmB = true; private cmA = true;

  private hasPolygonOffset = false;
  private poFactor = 0; private poUnits = 0;

  private hasStencilFunc = false;
  private sfFunc = 0; private sfRef = 0; private sfMask = 0;

  private currentStencilMask: number | null = null;

  private hasStencilOp = false;
  private soFail = 0; private soDepthFail = 0; private soDepthPass = 0;

  private currentActiveTextureUnit: number | null = null;
  private currentDepthMask: boolean | null = null;
  private currentDepthFunc: number | null = null;
  private currentCullFace: number | null = null;

  private hasBlendFunc = false;
  private bfSrcRgb = 0; private bfDstRgb = 0; private bfSrcAlpha = 0; private bfDstAlpha = 0;

  private hasBlendEquation = false;
  private beRgb = 0; private beAlpha = 0;

  private readonly enabledCaps = new Map<number, boolean>();
  /** Fast flat arrays for texture units 0..31 (TEXTURE_2D / TEXTURE_CUBE_MAP / samplers) avoiding Map hashing. */
  private readonly texture2dUnits: unknown[] = new Array(FAST_TEXTURE_UNIT_COUNT).fill(UNSET);
  private readonly textureCubeUnits: unknown[] = new Array(FAST_TEXTURE_UNIT_COUNT).fill(UNSET);
  private readonly samplerUnits: unknown[] = new Array(FAST_TEXTURE_UNIT_COUNT).fill(UNSET);
  /** Overflow texture bindings keyed by `(activeUnit + 1) * 0x10000 + target`. */
  private readonly textureBindings = new Map<number, unknown>();
  /** Buffer / framebuffer targets other than ARRAY, ELEMENT_ARRAY and FRAMEBUFFER, keyed by target. */
  private readonly otherBufferBindings = new Map<number, unknown>();
  private readonly uniformBufferBindings = new Map<number, unknown>();
  private readonly otherFramebufferBindings = new Map<number, unknown>();
  private totalIssued = 0;
  private totalSkipped = 0;
  private readonly samplerBindings = new Map<number, unknown>();
  private readonly opIssued = new Int32Array(OPERATIONS.length);
  private readonly opSkipped = new Int32Array(OPERATIONS.length);

  constructor(readonly descriptor: WebGL2StateCacheDescriptor) {}

  /**
   * Other GL state shadows that must be forgotten together with this one (the sampler registry's active-unit and
   * per-unit texture bindings). `invalidate()` is the single entry point: every site that leaves GL state behind calls
   * it, so a dependent registered here can never survive an invalidation with stale entries.
   */
  private readonly dependents: Array<() => void> = [];

  onInvalidate(reset: () => void): void {
    this.dependents.push(reset);
  }

  /**
   * Forget only the color-mask and blend shadows after indexed per-attachment
   * calls (`OES_draw_buffers_indexed`): global state must be reissued on the
   * next draw because each attachment may now hold a different value.
   */
  forgetColorAttachmentState(blendCapability: number): void {
    this.hasColorMask = false;
    this.hasBlendFunc = false;
    this.hasBlendEquation = false;
    this.enabledCaps.delete(blendCapability);
  }

  invalidate(): void {
    for (let i = 0; i < this.dependents.length; i += 1) this.dependents[i]!();
    this.currentProgram = UNSET;
    this.currentVertexArray = UNSET;
    this.currentArrayBuffer = UNSET;
    this.currentElementArrayBuffer = UNSET;
    this.currentFramebuffer = UNSET;
    this.hasViewport = false;
    this.hasScissor = false;
    this.hasColorMask = false;
    this.hasPolygonOffset = false;
    this.hasStencilFunc = false;
    this.currentStencilMask = null;
    this.hasStencilOp = false;
    this.currentActiveTextureUnit = null;
    this.currentDepthMask = null;
    this.currentDepthFunc = null;
    this.currentCullFace = null;
    this.hasBlendFunc = false;
    this.hasBlendEquation = false;
    this.enabledCaps.clear();
    this.texture2dUnits.fill(UNSET);
    this.textureCubeUnits.fill(UNSET);
    this.samplerUnits.fill(UNSET);
    this.textureBindings.clear();
    this.otherBufferBindings.clear();
    this.uniformBufferBindings.clear();
    this.otherFramebufferBindings.clear();
    this.samplerBindings.clear();
  }

  resetStats(): void {
    this.opIssued.fill(0);
    this.opSkipped.fill(0);
    this.totalIssued = 0;
    this.totalSkipped = 0;
  }

  useProgram(program: unknown, apply: () => void): boolean {
    if (this.currentProgram === program) return this.skipOp(OP_USE_PROGRAM);
    this.currentProgram = program;
    return this.issueOp(OP_USE_PROGRAM, apply);
  }

  bindBuffer(target: number, buffer: unknown, apply: () => void): boolean {
    if (target === ARRAY_BUFFER_TARGET) {
      if (this.currentArrayBuffer === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.currentArrayBuffer = buffer;
    } else if (target === ELEMENT_ARRAY_BUFFER_TARGET) {
      if (this.currentElementArrayBuffer === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.currentElementArrayBuffer = buffer;
    } else {
      if (this.otherBufferBindings.get(target) === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.otherBufferBindings.set(target, buffer);
    }
    return this.issueOp(OP_BIND_BUFFER, apply);
  }

  bindUniformBuffer(target: number, binding: number, buffer: unknown, apply: () => void): boolean {
    if (this.uniformBufferBindings.get(binding) === buffer) return this.skipOp(OP_BIND_BUFFER_BASE);
    this.uniformBufferBindings.set(binding, buffer);
    this.otherBufferBindings.set(target, buffer);
    return this.issueOp(OP_BIND_BUFFER_BASE, apply);
  }

  bindFramebuffer(target: number, framebuffer: unknown, apply: () => void): boolean {
    if (target === FRAMEBUFFER_TARGET) {
      if (this.currentFramebuffer === framebuffer) return this.skipOp(OP_BIND_FRAMEBUFFER);
      this.currentFramebuffer = framebuffer;
    } else if (this.otherFramebufferBindings.get(target) === framebuffer) {
      return this.skipOp(OP_BIND_FRAMEBUFFER);
    } else {
      this.otherFramebufferBindings.set(target, framebuffer);
    }
    return this.issueOp(OP_BIND_FRAMEBUFFER, apply);
  }

  /** Fast non-allocating check whether a framebuffer is already bound on `target`. */
  isFramebufferBound(target: number, framebuffer: unknown): boolean {
    return target === FRAMEBUFFER_TARGET
      ? this.currentFramebuffer === framebuffer
      : this.otherFramebufferBindings.get(target) === framebuffer;
  }

  bindVertexArray(vertexArray: unknown, apply: () => void): boolean {
    if (this.currentVertexArray === vertexArray) return this.skipOp(OP_BIND_VERTEX_ARRAY);
    this.currentVertexArray = vertexArray;
    this.currentElementArrayBuffer = UNSET;
    return this.issueOp(OP_BIND_VERTEX_ARRAY, apply);
  }

  viewport(x: number, y: number, width: number, height: number, apply: () => void): boolean {
    if (this.hasViewport && this.vpX === x && this.vpY === y && this.vpW === width && this.vpH === height) {
      return this.skipOp(OP_VIEWPORT);
    }
    this.hasViewport = true;
    this.vpX = x; this.vpY = y; this.vpW = width; this.vpH = height;
    return this.issueOp(OP_VIEWPORT, apply);
  }

  scissor(x: number, y: number, width: number, height: number, apply: () => void): boolean {
    if (this.hasScissor && this.scX === x && this.scY === y && this.scW === width && this.scH === height) {
      return this.skipOp(OP_SCISSOR);
    }
    this.hasScissor = true;
    this.scX = x; this.scY = y; this.scW = width; this.scH = height;
    return this.issueOp(OP_SCISSOR, apply);
  }

  colorMask(red: boolean, green: boolean, blue: boolean, alpha: boolean, apply: () => void): boolean {
    if (this.hasColorMask && this.cmR === red && this.cmG === green && this.cmB === blue && this.cmA === alpha) {
      return this.skipOp(OP_COLOR_MASK);
    }
    this.hasColorMask = true;
    this.cmR = red; this.cmG = green; this.cmB = blue; this.cmA = alpha;
    return this.issueOp(OP_COLOR_MASK, apply);
  }

  polygonOffset(factor: number, units: number, apply: () => void): boolean {
    if (this.hasPolygonOffset && this.poFactor === factor && this.poUnits === units) {
      return this.skipOp(OP_POLYGON_OFFSET);
    }
    this.hasPolygonOffset = true;
    this.poFactor = factor; this.poUnits = units;
    return this.issueOp(OP_POLYGON_OFFSET, apply);
  }

  stencilFunc(func: number, reference: number, mask: number, apply: () => void): boolean {
    if (this.hasStencilFunc && this.sfFunc === func && this.sfRef === reference && this.sfMask === mask) {
      return this.skipOp(OP_STENCIL_FUNC);
    }
    this.hasStencilFunc = true;
    this.sfFunc = func; this.sfRef = reference; this.sfMask = mask;
    return this.issueOp(OP_STENCIL_FUNC, apply);
  }

  stencilMask(mask: number, apply: () => void): boolean {
    if (this.currentStencilMask === mask) return this.skipOp(OP_STENCIL_MASK);
    this.currentStencilMask = mask;
    return this.issueOp(OP_STENCIL_MASK, apply);
  }

  stencilOp(fail: number, depthFail: number, depthPass: number, apply: () => void): boolean {
    if (this.hasStencilOp && this.soFail === fail && this.soDepthFail === depthFail && this.soDepthPass === depthPass) {
      return this.skipOp(OP_STENCIL_OP);
    }
    this.hasStencilOp = true;
    this.soFail = fail; this.soDepthFail = depthFail; this.soDepthPass = depthPass;
    return this.issueOp(OP_STENCIL_OP, apply);
  }

  setEnabled(capability: number, enabled: boolean, apply: () => void): boolean {
    const op = enabled ? OP_ENABLE : OP_DISABLE;
    if (this.enabledCaps.get(capability) === enabled) return this.skipOp(op);
    this.enabledCaps.set(capability, enabled);
    return this.issueOp(op, apply);
  }

  depthMask(flag: boolean, apply: () => void): boolean {
    if (this.currentDepthMask === flag) return this.skipOp(OP_DEPTH_MASK);
    this.currentDepthMask = flag;
    return this.issueOp(OP_DEPTH_MASK, apply);
  }

  depthFunc(func: number, apply: () => void): boolean {
    if (this.currentDepthFunc === func) return this.skipOp(OP_DEPTH_FUNC);
    this.currentDepthFunc = func;
    return this.issueOp(OP_DEPTH_FUNC, apply);
  }

  cullFace(mode: number, apply: () => void): boolean {
    if (this.currentCullFace === mode) return this.skipOp(OP_CULL_FACE);
    this.currentCullFace = mode;
    return this.issueOp(OP_CULL_FACE, apply);
  }

  /** gl.blendFunc(src, dst) — identical factors for color and alpha. */
  blendFunc(src: number, dst: number, apply: () => void): boolean {
    if (this.hasBlendFunc && this.bfSrcRgb === src && this.bfDstRgb === dst && this.bfSrcAlpha === src && this.bfDstAlpha === dst) {
      return this.skipOp(OP_BLEND_FUNC);
    }
    this.hasBlendFunc = true;
    this.bfSrcRgb = src; this.bfDstRgb = dst; this.bfSrcAlpha = src; this.bfDstAlpha = dst;
    return this.issueOp(OP_BLEND_FUNC, apply);
  }

  /** gl.blendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha) — C-04 dedupe. */
  blendFuncSeparate(srcRgb: number, dstRgb: number, srcAlpha: number, dstAlpha: number, apply: () => void): boolean {
    if (this.hasBlendFunc && this.bfSrcRgb === srcRgb && this.bfDstRgb === dstRgb && this.bfSrcAlpha === srcAlpha && this.bfDstAlpha === dstAlpha) {
      return this.skipOp(OP_BLEND_FUNC);
    }
    this.hasBlendFunc = true;
    this.bfSrcRgb = srcRgb; this.bfDstRgb = dstRgb; this.bfSrcAlpha = srcAlpha; this.bfDstAlpha = dstAlpha;
    return this.issueOp(OP_BLEND_FUNC, apply);
  }

  /** gl.blendEquationSeparate(modeRGB, modeAlpha) — C-04 dedupe. */
  blendEquation(modeRgb: number, modeAlpha: number, apply: () => void): boolean {
    if (this.hasBlendEquation && this.beRgb === modeRgb && this.beAlpha === modeAlpha) {
      return this.skipOp(OP_BLEND_EQUATION);
    }
    this.hasBlendEquation = true;
    this.beRgb = modeRgb; this.beAlpha = modeAlpha;
    return this.issueOp(OP_BLEND_EQUATION, apply);
  }

  /**
   * C-04: true when the cache tracked a blend equation that differs from
   * (modeRgb, modeAlpha). Unknown (never-applied) state reads as `false`, so
   * the legacy blend path never emits blendEquationSeparate on a fresh context
   * where the equation is already FUNC_ADD.
   */
  blendEquationDiffers(modeRgb: number, modeAlpha: number): boolean {
    return this.hasBlendEquation && (this.beRgb !== modeRgb || this.beAlpha !== modeAlpha);
  }

  activeTexture(unit: number, apply: () => void): boolean {
    if (this.currentActiveTextureUnit === unit) return this.skipOp(OP_ACTIVE_TEXTURE);
    this.currentActiveTextureUnit = unit;
    return this.issueOp(OP_ACTIVE_TEXTURE, apply);
  }

  bindTexture(target: number, texture: unknown, apply: () => void): boolean {
    const unit = this.currentActiveTextureUnit;
    if (unit !== null && unit >= 0 && unit < FAST_TEXTURE_UNIT_COUNT) {
      if (target === TEXTURE_2D_TARGET) {
        if (this.texture2dUnits[unit] === texture) return this.skipOp(OP_BIND_TEXTURE);
        this.texture2dUnits[unit] = texture;
        return this.issueOp(OP_BIND_TEXTURE, apply);
      }
      if (target === TEXTURE_CUBE_MAP_TARGET) {
        if (this.textureCubeUnits[unit] === texture) return this.skipOp(OP_BIND_TEXTURE);
        this.textureCubeUnits[unit] = texture;
        return this.issueOp(OP_BIND_TEXTURE, apply);
      }
    }
    const key = ((unit ?? -1) + 1) * 0x10000 + target;
    if (this.textureBindings.get(key) === texture) return this.skipOp(OP_BIND_TEXTURE);
    this.textureBindings.set(key, texture);
    return this.issueOp(OP_BIND_TEXTURE, apply);
  }

  bindSampler(textureUnit: number, sampler: unknown, apply: () => void): boolean {
    if (textureUnit >= 0 && textureUnit < FAST_TEXTURE_UNIT_COUNT) {
      if (this.samplerUnits[textureUnit] === sampler) return this.skipOp(OP_BIND_SAMPLER);
      this.samplerUnits[textureUnit] = sampler;
      return this.issueOp(OP_BIND_SAMPLER, apply);
    }
    if (this.samplerBindings.get(textureUnit) === sampler) return this.skipOp(OP_BIND_SAMPLER);
    this.samplerBindings.set(textureUnit, sampler);
    return this.issueOp(OP_BIND_SAMPLER, apply);
  }

  /** Zero-allocation state readers for hot fullscreen post/restore paths. */
  getProgram(): unknown {
    return this.currentProgram === UNSET ? null : this.currentProgram;
  }

  getVertexArray(): unknown {
    return this.currentVertexArray === UNSET ? null : this.currentVertexArray;
  }

  getActiveTextureUnit(): number | null {
    return this.currentActiveTextureUnit;
  }

  getSampler(unit: number): unknown {
    if (unit >= 0 && unit < FAST_TEXTURE_UNIT_COUNT) {
      const value = this.samplerUnits[unit];
      return value === UNSET ? null : value;
    }
    const value = this.samplerBindings.get(unit);
    return value === undefined || value === UNSET ? null : value;
  }

  getViewport(): readonly [number, number, number, number] | null {
    return this.hasViewport ? [this.vpX, this.vpY, this.vpW, this.vpH] : null;
  }

  getColorMask(): readonly [boolean, boolean, boolean, boolean] | null {
    return this.hasColorMask ? [this.cmR, this.cmG, this.cmB, this.cmA] : null;
  }

  getDepthMask(): boolean | null {
    return this.currentDepthMask;
  }

  isEnabled(capability: number): boolean {
    return this.enabledCaps.get(capability) ?? false;
  }

  /** Zero-closure fast path for activeTexture when the GL context is known. */
  activeTextureGl(unit: number, gl: WebGL2RenderingContext): boolean {
    if (this.currentActiveTextureUnit === unit) return this.skipOp(OP_ACTIVE_TEXTURE);
    this.currentActiveTextureUnit = unit;
    gl.activeTexture(gl.TEXTURE0 + unit);
    return this.recordIssued(OP_ACTIVE_TEXTURE);
  }

  /** Zero-closure fast path for bindTexture when the GL context is known. */
  bindTextureGl(target: number, texture: WebGLTexture | null, gl: WebGL2RenderingContext): boolean {
    const unit = this.currentActiveTextureUnit;
    if (unit !== null && unit >= 0 && unit < FAST_TEXTURE_UNIT_COUNT) {
      if (target === TEXTURE_2D_TARGET) {
        if (this.texture2dUnits[unit] === texture) return this.skipOp(OP_BIND_TEXTURE);
        this.texture2dUnits[unit] = texture;
        gl.bindTexture(target, texture);
        return this.recordIssued(OP_BIND_TEXTURE);
      }
      if (target === TEXTURE_CUBE_MAP_TARGET) {
        if (this.textureCubeUnits[unit] === texture) return this.skipOp(OP_BIND_TEXTURE);
        this.textureCubeUnits[unit] = texture;
        gl.bindTexture(target, texture);
        return this.recordIssued(OP_BIND_TEXTURE);
      }
    }
    const key = ((unit ?? -1) + 1) * 0x10000 + target;
    if (this.textureBindings.get(key) === texture) return this.skipOp(OP_BIND_TEXTURE);
    this.textureBindings.set(key, texture);
    gl.bindTexture(target, texture);
    return this.recordIssued(OP_BIND_TEXTURE);
  }

  /** Zero-closure fast path for bindSampler when the GL context is known. */
  bindSamplerGl(textureUnit: number, sampler: WebGLSampler | null, gl: WebGL2RenderingContext): boolean {
    if (textureUnit >= 0 && textureUnit < FAST_TEXTURE_UNIT_COUNT) {
      if (this.samplerUnits[textureUnit] === sampler) return this.skipOp(OP_BIND_SAMPLER);
      this.samplerUnits[textureUnit] = sampler;
      gl.bindSampler(textureUnit, sampler);
      return this.recordIssued(OP_BIND_SAMPLER);
    }
    if (this.samplerBindings.get(textureUnit) === sampler) return this.skipOp(OP_BIND_SAMPLER);
    this.samplerBindings.set(textureUnit, sampler);
    gl.bindSampler(textureUnit, sampler);
    return this.recordIssued(OP_BIND_SAMPLER);
  }

  useProgramGl(program: WebGLProgram | null, gl: WebGL2RenderingContext): boolean {
    if (this.currentProgram === program) return this.skipOp(OP_USE_PROGRAM);
    this.currentProgram = program;
    gl.useProgram(program);
    return this.recordIssued(OP_USE_PROGRAM);
  }

  bindBufferGl(target: number, buffer: WebGLBuffer | null, gl: WebGL2RenderingContext): boolean {
    if (target === ARRAY_BUFFER_TARGET) {
      if (this.currentArrayBuffer === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.currentArrayBuffer = buffer;
    } else if (target === ELEMENT_ARRAY_BUFFER_TARGET) {
      if (this.currentElementArrayBuffer === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.currentElementArrayBuffer = buffer;
    } else {
      if (this.otherBufferBindings.get(target) === buffer) return this.skipOp(OP_BIND_BUFFER);
      this.otherBufferBindings.set(target, buffer);
    }
    gl.bindBuffer(target, buffer);
    return this.recordIssued(OP_BIND_BUFFER);
  }

  bindVertexArrayGl(vertexArray: WebGLVertexArrayObject | null, gl: WebGL2RenderingContext): boolean {
    if (this.currentVertexArray === vertexArray) return this.skipOp(OP_BIND_VERTEX_ARRAY);
    this.currentVertexArray = vertexArray;
    this.currentElementArrayBuffer = UNSET;
    gl.bindVertexArray(vertexArray);
    return this.recordIssued(OP_BIND_VERTEX_ARRAY);
  }

  setEnabledGl(capability: number, enabled: boolean, gl: WebGL2RenderingContext): boolean {
    const op = enabled ? OP_ENABLE : OP_DISABLE;
    if (this.enabledCaps.get(capability) === enabled) return this.skipOp(op);
    this.enabledCaps.set(capability, enabled);
    if (enabled) gl.enable(capability);
    else gl.disable(capability);
    return this.recordIssued(op);
  }

  depthMaskGl(flag: boolean, gl: WebGL2RenderingContext): boolean {
    if (this.currentDepthMask === flag) return this.skipOp(OP_DEPTH_MASK);
    this.currentDepthMask = flag;
    gl.depthMask(flag);
    return this.recordIssued(OP_DEPTH_MASK);
  }

  depthFuncGl(func: number, gl: WebGL2RenderingContext): boolean {
    if (this.currentDepthFunc === func) return this.skipOp(OP_DEPTH_FUNC);
    this.currentDepthFunc = func;
    gl.depthFunc(func);
    return this.recordIssued(OP_DEPTH_FUNC);
  }

  colorMaskGl(r: boolean, g: boolean, b: boolean, a: boolean, gl: WebGL2RenderingContext): boolean {
    if (this.hasColorMask && this.cmR === r && this.cmG === g && this.cmB === b && this.cmA === a) return this.skipOp(OP_COLOR_MASK);
    this.hasColorMask = true; this.cmR = r; this.cmG = g; this.cmB = b; this.cmA = a;
    gl.colorMask(r, g, b, a);
    return this.recordIssued(OP_COLOR_MASK);
  }

  scissorGl(x: number, y: number, w: number, h: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasScissor && this.scX === x && this.scY === y && this.scW === w && this.scH === h) return this.skipOp(OP_SCISSOR);
    this.hasScissor = true; this.scX = x; this.scY = y; this.scW = w; this.scH = h;
    gl.scissor(x, y, w, h);
    return this.recordIssued(OP_SCISSOR);
  }

  polygonOffsetGl(factor: number, units: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasPolygonOffset && this.poFactor === factor && this.poUnits === units) return this.skipOp(OP_POLYGON_OFFSET);
    this.hasPolygonOffset = true; this.poFactor = factor; this.poUnits = units;
    gl.polygonOffset(factor, units);
    return this.recordIssued(OP_POLYGON_OFFSET);
  }

  stencilFuncGl(func: number, ref: number, mask: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasStencilFunc && this.sfFunc === func && this.sfRef === ref && this.sfMask === mask) return this.skipOp(OP_STENCIL_FUNC);
    this.hasStencilFunc = true; this.sfFunc = func; this.sfRef = ref; this.sfMask = mask;
    gl.stencilFunc(func, ref, mask);
    return this.recordIssued(OP_STENCIL_FUNC);
  }

  stencilMaskGl(mask: number, gl: WebGL2RenderingContext): boolean {
    if (this.currentStencilMask === mask) return this.skipOp(OP_STENCIL_MASK);
    this.currentStencilMask = mask;
    gl.stencilMask(mask);
    return this.recordIssued(OP_STENCIL_MASK);
  }

  stencilOpGl(fail: number, zfail: number, zpass: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasStencilOp && this.soFail === fail && this.soDepthFail === zfail && this.soDepthPass === zpass) return this.skipOp(OP_STENCIL_OP);
    this.hasStencilOp = true; this.soFail = fail; this.soDepthFail = zfail; this.soDepthPass = zpass;
    gl.stencilOp(fail, zfail, zpass);
    return this.recordIssued(OP_STENCIL_OP);
  }

  cullFaceGl(mode: number, gl: WebGL2RenderingContext): boolean {
    if (this.currentCullFace === mode) return this.skipOp(OP_CULL_FACE);
    this.currentCullFace = mode;
    gl.cullFace(mode);
    return this.recordIssued(OP_CULL_FACE);
  }

  blendEquationGl(rgb: number, alpha: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasBlendEquation && this.beRgb === rgb && this.beAlpha === alpha) return this.skipOp(OP_BLEND_EQUATION);
    this.hasBlendEquation = true; this.beRgb = rgb; this.beAlpha = alpha;
    gl.blendEquationSeparate(rgb, alpha);
    return this.recordIssued(OP_BLEND_EQUATION);
  }

  blendFuncSeparateGl(sr: number, dr: number, sa: number, da: number, gl: WebGL2RenderingContext): boolean {
    if (this.hasBlendFunc && this.bfSrcRgb === sr && this.bfDstRgb === dr && this.bfSrcAlpha === sa && this.bfDstAlpha === da) return this.skipOp(OP_BLEND_FUNC);
    this.hasBlendFunc = true; this.bfSrcRgb = sr; this.bfDstRgb = dr; this.bfSrcAlpha = sa; this.bfDstAlpha = da;
    gl.blendFuncSeparate(sr, dr, sa, da);
    return this.recordIssued(OP_BLEND_FUNC);
  }

  snapshot(): WebGL2StateCacheSnapshot {
    const samplers: Record<number, unknown> = {};
    for (let u = 0; u < FAST_TEXTURE_UNIT_COUNT; u += 1) {
      const s = this.samplerUnits[u];
      if (s !== UNSET) samplers[u] = s;
    }
    for (const [unit, sampler] of this.samplerBindings) samplers[unit] = sampler;

    return {
      program: this.currentProgram === UNSET ? null : this.currentProgram,
      vertexArray: this.currentVertexArray === UNSET ? null : this.currentVertexArray,
      arrayBuffer: this.currentArrayBuffer === UNSET ? null : this.currentArrayBuffer,
      elementArrayBuffer: this.currentElementArrayBuffer === UNSET ? null : this.currentElementArrayBuffer,
      framebuffer: this.currentFramebuffer === UNSET ? null : this.currentFramebuffer,
      viewport: this.hasViewport ? [this.vpX, this.vpY, this.vpW, this.vpH] : null,
      scissor: this.hasScissor ? [this.scX, this.scY, this.scW, this.scH] : null,
      colorMask: this.hasColorMask ? [this.cmR, this.cmG, this.cmB, this.cmA] : null,
      polygonOffset: this.hasPolygonOffset ? [this.poFactor, this.poUnits] : null,
      stencilFunc: this.hasStencilFunc ? [this.sfFunc, this.sfRef, this.sfMask] : null,
      stencilMask: this.currentStencilMask,
      stencilOp: this.hasStencilOp ? [this.soFail, this.soDepthFail, this.soDepthPass] : null,
      activeTextureUnit: this.currentActiveTextureUnit,
      depthMask: this.currentDepthMask,
      depthFunc: this.currentDepthFunc,
      cullFace: this.currentCullFace,
      blendFunc: this.hasBlendFunc ? [this.bfSrcRgb, this.bfDstRgb, this.bfSrcAlpha, this.bfDstAlpha] : null,
      blendEquation: this.hasBlendEquation ? [this.beRgb, this.beAlpha] : null,
      enabled: Object.fromEntries(this.enabledCaps.entries()),
      textures: this.textureSnapshot(),
      samplers,
      stats: this.stats()
    };
  }

  /** Texture/buffer/framebuffer binding shadow in the string-keyed shape the snapshot has always had. */
  private textureSnapshot(): Readonly<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (let u = 0; u < FAST_TEXTURE_UNIT_COUNT; u += 1) {
      const t2d = this.texture2dUnits[u];
      if (t2d !== UNSET) out[`${u}:${TEXTURE_2D_TARGET}`] = t2d;
      const tcube = this.textureCubeUnits[u];
      if (tcube !== UNSET) out[`${u}:${TEXTURE_CUBE_MAP_TARGET}`] = tcube;
    }
    for (const [key, texture] of this.textureBindings) out[`${Math.floor(key / 0x10000) - 1}:${key % 0x10000}`] = texture;
    for (const [target, buffer] of this.otherBufferBindings) out[`buffer:${target}`] = buffer;
    for (const [target, framebuffer] of this.otherFramebufferBindings) out[`framebuffer:${target}`] = framebuffer;
    return out;
  }

  /** Zero-alloc scalar total counters for hot diagnostics paths. */
  issuedTotal(): number {
    return this.totalIssued;
  }

  skippedTotal(): number {
    return this.totalSkipped;
  }

  /** Total issued/skipped calls, without building the per-operation record `stats()` returns. */
  totals(): { readonly issued: number; readonly skipped: number } {
    return { issued: this.totalIssued, skipped: this.totalSkipped };
  }

  /** Issued count for one operation (0 if never seen), without allocating. */
  issuedCount(operation: string): number {
    const idx = OPERATION_INDEX.get(operation);
    return idx === undefined ? 0 : this.opIssued[idx]!;
  }

  stats(): WebGL2StateCacheStats {
    const byOperation: Record<string, OperationStats> = {};
    for (let i = 0; i < OPERATIONS.length; i += 1) {
      const issued = this.opIssued[i]!;
      const skipped = this.opSkipped[i]!;
      if (issued > 0 || skipped > 0) {
        byOperation[OPERATIONS[i]!] = { issued, skipped };
      }
    }
    return { issued: this.totalIssued, skipped: this.totalSkipped, byOperation };
  }

  private recordIssued(op: number): true {
    this.opIssued[op] = this.opIssued[op]! + 1;
    this.totalIssued += 1;
    return true;
  }

  private issueOp(op: number, apply: () => void): true {
    this.opIssued[op] = this.opIssued[op]! + 1;
    this.totalIssued += 1;
    apply();
    return true;
  }

  private skipOp(op: number): false {
    this.opSkipped[op] = this.opSkipped[op]! + 1;
    this.totalSkipped += 1;
    return false;
  }
}

const UNSET = Symbol("unset-webgl-state");
const ARRAY_BUFFER_TARGET = 0x8892;
const ELEMENT_ARRAY_BUFFER_TARGET = 0x8893;
const FRAMEBUFFER_TARGET = 0x8d40;
