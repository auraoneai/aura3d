import type { RenderTarget } from "../RenderDevice";
import type { WebGL2RenderTarget } from "../WebGL2Device";

const vertex = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
}`;
const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D scene;
uniform highp sampler2D guide;
layout(location=0) out vec4 color;
layout(location=1) out uint id;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  color = texelFetch(scene, p, 0);
  uvec4 b = uvec4(round(texelFetch(guide, p, 0) * 255.0));
  id = b.x | (b.y << 8u) | (b.z << 16u) | (b.w << 24u);
}`;

// Borrow two texture units and the draw framebuffer only. Restore actual GL
// state, including sampler overrides, so the device cache stays authoritative.
export function glFrameCapture(gl: WebGL2RenderingContext, width: number, height: number) {
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("FRAME_CAPTURE_FLOAT_UNSUPPORTED");
  const program = gl.createProgram();
  const framebuffer = gl.createFramebuffer();
  const textures: WebGLTexture[] = [];
  const dispose = () => {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteProgram(program);
    for (const texture of textures) gl.deleteTexture(texture);
  };
  const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    if (!program || !framebuffer) throw new Error("FRAME_CAPTURE_ALLOCATION");
    for (const [stage, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(stage);
      if (!shader) throw new Error("FRAME_CAPTURE_SHADER");
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      } finally { gl.deleteShader(shader); }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("FRAME_CAPTURE_LINK " + gl.getProgramInfoLog(program));
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    for (const format of [gl.RGBA32F, gl.R32UI]) {
      const texture = gl.createTexture();
      if (!texture) throw new Error("FRAME_CAPTURE_TEXTURE");
      const attachment = gl.COLOR_ATTACHMENT0 + textures.length;
      textures.push(texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("FRAME_CAPTURE_INCOMPLETE");
  } catch (error) {
    dispose();
    throw error;
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
  }
  return {
    dispose,
    resolve(scene: RenderTarget, guide: RenderTarget) {
      const active = gl.getParameter(gl.ACTIVE_TEXTURE);
      const prior = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      const priorProgram = gl.getParameter(gl.CURRENT_PROGRAM);
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const viewport: Int32Array = gl.getParameter(gl.VIEWPORT);
      const mask: boolean[] = gl.getParameter(gl.COLOR_WRITEMASK);
      const enabled = [gl.BLEND, gl.CULL_FACE, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.STENCIL_TEST,
        gl.RASTERIZER_DISCARD, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE].filter(cap => gl.isEnabled(cap));
      const saved: { texture: WebGLTexture | null; sampler: WebGLSampler | null }[] = [];
      try {
        for (const cap of enabled) gl.disable(cap);
        gl.bindVertexArray(null);
        gl.colorMask(true, true, true, true);
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
        gl.useProgram(program);
        for (const [unit, target] of [scene, guide].entries()) {
          const texture = (target as WebGL2RenderTarget).colorHandle;
          if (!texture) throw new Error("FRAME_CAPTURE_SOURCE");
          gl.activeTexture(gl.TEXTURE0 + unit);
          saved.push({ texture: gl.getParameter(gl.TEXTURE_BINDING_2D), sampler: gl.getParameter(gl.SAMPLER_BINDING) });
          gl.bindSampler(unit, null);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.uniform1i(gl.getUniformLocation(program, unit === 0 ? "scene" : "guide"), unit);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error("FRAME_CAPTURE_DRAW");
      } finally {
        for (const [unit, state] of saved.entries()) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, state.texture);
          gl.bindSampler(unit, state.sampler);
        }
        gl.activeTexture(active);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prior);
        gl.useProgram(priorProgram);
        gl.bindVertexArray(vao);
        gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
        gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
        for (const cap of enabled) gl.enable(cap);
      }
      return { gpu: gl, radiance: { framebuffer, attachment: gl.COLOR_ATTACHMENT0 }, ids: { framebuffer, attachment: gl.COLOR_ATTACHMENT1 } };
    }
  };
}
