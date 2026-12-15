import { vertexTap, fragmentTap } from "./taps.mjs";
import { decodeProbes } from "./probe-data.mjs";

function intercept(object, name, callback, undo) {
  const original = object[name];
  const property = Object.getOwnPropertyDescriptor(object, name);
  const replacement = callback(original.bind(object));
  object[name] = replacement;
  undo.push(() => {
    if (object[name] !== replacement) return;
    if (property) Object.defineProperty(object, name, property);
    else delete object[name];
  });
}

// Allocate renderbuffers, not sampled textures, to avoid overwriting the
// renderer's active texture unit and bindings. Restore the two FBOs separately.
function surface(gl, width, height, depth) {
  const framebuffer = gl.createFramebuffer();
  const buffers = [];
  const dispose = () => {
    for (const b of buffers) gl.deleteRenderbuffer(b);
    gl.deleteFramebuffer(framebuffer);
  };
  const previous = gl.getParameter(gl.RENDERBUFFER_BINDING);
  const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const attach = (internal, attachment) => {
    const buffer = gl.createRenderbuffer();
    buffers.push(buffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, internal, width, height);
    gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
  };
  try {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    attach(gl.RGBA32F, gl.COLOR_ATTACHMENT0);
    if (depth) attach(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
    if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete B04 probe");
  } catch (err) { dispose(); throw err; }
  finally {
    gl.bindRenderbuffer(gl.RENDERBUFFER, previous);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
  }
  const pixels = new Float32Array(width*height*4);
  return {
    dispose, width, height,
    bind() {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
      gl.viewport(0,0,width,height);
    },
    read() {
      const before = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      try {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.FLOAT,pixels);
        return pixels;
      } finally { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, before); }
    }
  };
}

function attach(gl, aura, undo) {
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("B04 float receiver tap unavailable");
  const targets = {};
  undo.push(() => Object.values(targets).forEach(t => t.dispose()));
  let active, decoded, draws;
  intercept(gl, "shaderSource", invoke => (shader, source) => {
    const tap = gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.VERTEX_SHADER ? vertexTap : fragmentTap;
    invoke(shader, tap(source, aura));
  }, undo);
  const locations = new WeakMap();
  for (const key of ["drawElements","drawArrays","drawElementsInstanced","drawArraysInstanced"]) {
    intercept(gl,key,invoke => (...args) => {
      invoke(...args);
      if (!active || args[0] !== gl.TRIANGLES) return;
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      if (!program) return;
      if (!locations.has(program)) locations.set(program, {
        mode: gl.getUniformLocation(program,"b04Mode"), step: gl.getUniformLocation(program,"b04DepthStep")
      });
      const { mode, step } = locations.get(program);
      if (!mode || !step) return;
      const count = args[key.startsWith("drawElements") ? 1 : 2];
      const batch = key.endsWith("Instanced");
      const role = batch ? (count === 3 ? 3 : 2) : 1;
      const viewport = gl.getParameter(gl.VIEWPORT), previous = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      const oldWrite = gl.getParameter(gl.DEPTH_WRITEMASK);
      const colors = gl.getParameter(gl.COLOR_WRITEMASK);
      const scissor = gl.isEnabled(gl.SCISSOR_TEST), depth = gl.isEnabled(gl.DEPTH_TEST);
      const blend = gl.isEnabled(gl.BLEND);
      try {
        gl.disable(gl.BLEND);
        gl.disable(gl.SCISSOR_TEST);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.colorMask(true,true,true,true);
        gl.uniform1f(step,20);
        if (!draws++) {
          for (const t of Object.values(targets)) {
            t.bind();
            gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);
          }
          targets.color.bind();
          const reversed = [gl.GEQUAL,gl.GREATER].includes(gl.getParameter(gl.DEPTH_FUNC));
          gl.clearBufferfv(gl.DEPTH,0,[reversed ? 0 : 1]);
        }
        targets.color.bind();
        gl.uniform1i(mode,role);
        invoke(...args);
        if (role === 3) {
          if (args.at(-1) > 512*256) throw new Error("B04 grass draw exceeds tap capacity");
          gl.disable(gl.DEPTH_TEST);
          for (const [t,m] of [[targets.roots,4],[targets.origins,5]]) {
            t.bind();
            gl.uniform1i(mode,m);
            invoke(gl.POINTS,...args.slice(1));
          }
        }
      } finally {
        gl.uniform1i(mode,0);
        gl.uniform1f(step,0);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,previous);
        gl.viewport(...viewport);
        gl.depthMask(oldWrite);
        gl.colorMask(...colors);
        if (scissor) gl.enable(gl.SCISSOR_TEST);
        if (blend) gl.enable(gl.BLEND);
        if (depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
      }
    },undo);
  }
  return {
    start(state) {
      if (!targets.color || targets.color.width !== state.width || targets.color.height !== state.height) {
        targets.color?.dispose();
        targets.color = surface(gl,state.width,state.height,true);
        targets.roots ??= surface(gl,512,256,false);
        targets.origins ??= surface(gl,512,256,false);
      }
      active = state;
      decoded = undefined;
      draws = 0;
    },
    finish() { active = undefined; },
    read(frame, metadata, scene, probes) {
      if (active || !draws || gl.isContextLost()) throw new Error("B04 missing native forward draws");
      if (!decoded) {
        const pixels = Object.fromEntries(Object.entries(targets).map(([k,t]) => [k,t.read()]));
        if (gl.getError() !== gl.NO_ERROR) throw new Error("B04 probe read failed");
        decoded = decodeProbes(pixels, scene, frame, metadata, probes);
      }
      if (decoded.frame !== frame || decoded.submissionFrameId !== metadata.submissionFrameId) throw new Error("Stale B04 probes");
      return decoded;
    }
  };
}

// Hook the context actually created by the renderer. Acquiring it ahead of
// the engine would freeze the wrong antialias, depth and alpha settings.
export function observe(canvas, aura) {
  const undo = [];
  let probes;
  intercept(canvas,"getContext",invoke => (type,...args) => {
    const gl = invoke(type,...args);
    if (type === "webgl2" && gl && !probes) probes = attach(gl,aura,undo);
    return gl;
  },undo);
  return {
    get probes() {
      if (!probes) throw new Error("B04 requires a mounted WebGL2 backend");
      return probes;
    },
    dispose() { while (undo.length) undo.pop()(); }
  };
}
