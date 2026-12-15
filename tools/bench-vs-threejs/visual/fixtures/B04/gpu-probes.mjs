import { hook } from "../../../harness/device-gl-ledger.mjs";
import { observePipelines } from "./gpu-pipeline.mjs";
import { surfaces } from "./gpu-surfaces.mjs";
import { decodeProbes } from "./probe-data.mjs";

// Append a diagnostic pass to the same encoder immediately after the source
// pass. Waiting for capture() to reissue these draws would risk sampling
// recycled material ranges or another frame's cascade textures.
export function watchDevice(device, undo) {
  const programs = observePipelines(device,undo);
  const commands = new WeakMap();
  let targets, active, latest, disposed = false;
  undo.push(() => { disposed = true; targets?.dispose(); });
  function wrap(object,key,run) {
    const original = object[key].bind(object);
    object[key] = (...args) => disposed || !active ? original(...args) : run(original,...args);
  }
  hook(device,"createCommandEncoder",call => (...args) => {
    const encoder = call(...args), records = [];
    wrap(encoder,"beginRenderPass",(begin,descriptor) => {
      const pass = begin(descriptor);
      let pipeline, indexBuffer, viewport, scissor;
      const groups = new Map(), vertices = new Map(), draws = [];
      wrap(pass,"setPipeline",(set,p) => { set(p); pipeline = programs.lookup(p); });
      wrap(pass,"setViewport",(set,...params) => { set(...params); viewport=params; });
      wrap(pass,"setScissorRect",(set,...params) => { set(...params); scissor=params; });
      wrap(pass,"setIndexBuffer",(set,...params) => { set(...params); indexBuffer=params; });
      wrap(pass,"setVertexBuffer",(set,slot,...params) => {
        set(slot,...params);
        if (params[0]) vertices.set(slot,params); else vertices.delete(slot);
      });
      wrap(pass,"setBindGroup",(set,slot,group,offsets,start=0,count) => {
        const range = offsets ? Array.from(offsets).slice(start,count === undefined ? undefined : start+count) : [];
        set(slot,group,range);
        if (group) groups.set(slot,{group,range}); else groups.delete(slot);
      });
      for (const name of ["draw","drawIndexed"]) wrap(pass,name,(draw,...args) => {
        draw(...args);
        if (!pipeline || !args[0] || args[1] === 0) return;
        const instanced = pipeline.vertex.includes("instance3: vec4f");
        const role = !instanced ? "receiver" : args[0] === 3 ? "blade" : "tree";
        if (role === "blade" && (args[1] + (args[name==="draw"?3:4] ?? 0) > 512*256)) {
          throw new Error("B04 root stream exceeds probe capacity");
        }
        draws.push({pipeline,name,args,role,indexBuffer,viewport,scissor,
          vertices:new Map(vertices),groups:new Map(groups)});
      });
      wrap(pass,"end",end => {
        end();
        if (!draws.length) return;
        const frame = active;
        for (const roots of [false,true]) {
          const selected = roots ? draws.filter(d => d.role === "blade") : draws;
          if (!selected.length) continue;
          const key = roots ? "roots" : "color";
          const reversed = selected[0].pipeline.descriptor.depthStencil?.depthCompare?.startsWith("greater");
          if (!roots && frame.reversed !== undefined && reversed !== frame.reversed) throw new Error("Mixed B04 depth conventions");
          if (!roots) frame.reversed = reversed;
          const replay = begin(targets.descriptor(roots, !frame[key]++, reversed));
          try {
            for (const d of selected) {
              const variant = programs.variant(d.pipeline, roots ? "roots" : d.role);
              replay.setPipeline(variant.pipeline);
              for (const [slot,{group,range}] of d.groups) replay.setBindGroup(slot,variant.bind(slot,group),range);
              for (const [slot,params] of d.vertices) replay.setVertexBuffer(slot,...params);
              if (d.name === "drawIndexed") replay.setIndexBuffer(...d.indexBuffer);
              if (!roots && d.viewport) replay.setViewport(...d.viewport);
              if (!roots && d.scissor) replay.setScissorRect(...d.scissor);
              replay[d.name](...d.args);
              frame.roles.add(d.role);
            }
          } finally { replay.end(); }
          records.push({frame,order:++frame.encoded});
        }
      });
      return pass;
    });
    wrap(encoder,"finish",(finish,...params) => {
      const result = finish(...params);
      if (records.length) commands.set(result,records);
      return result;
    });
    return encoder;
  },undo);
  hook(device.queue,"submit",invoke => iterable => {
    const batch = Array.from(iterable);
    invoke(batch);
    for (const command of batch) for (const {frame,order} of commands.get(command) ?? []) {
      if (frame !== active || order !== ++frame.submitted) throw new Error("B04 stale or reordered native submissions");
    }
  },undo);
  return {
    start(state) {
      if (disposed || active) throw new Error("Invalid B04 visual session");
      if (!targets || targets.width !== state.width || targets.height !== state.height) {
        targets?.dispose();
        targets = surfaces(device,state.width,state.height);
      }
      active = {state,roles:new Set(),encoded:0,submitted:0,color:0,roots:0};
    },
    finish() { latest = active; active = undefined; },
    read(frame,metadata,scene,probes) {
      const sample = latest;
      if (disposed || active || !sample || sample.state.index !== frame.index ||
          sample.state.width !== frame.width || sample.state.height !== frame.height ||
          !sample.roots || sample.roles.size !== 3 || sample.encoded !== sample.submitted) {
        throw new Error("B04 missing or stale WebGPU forward submissions");
      }
      if (!sample.pending) {
        sample.frame = frame;
        sample.submission = metadata.submissionFrameId;
        sample.pending = targets.read().then(pixels => {
          if (disposed || active || latest !== sample) throw new Error("B04 frame changed during WebGPU transfer");
          return decodeProbes(pixels,scene,frame,metadata,probes);
        });
      }
      if (sample.frame !== frame || sample.submission !== metadata.submissionFrameId) throw new Error("B04 mismatched WebGPU frame");
      return sample.pending;
    }
  };
}

export function observeGPU(canvas) {
  const release = [], undo = [], devices = new WeakMap();
  const prototype = canvas.ownerDocument.defaultView.GPUAdapter.prototype;
  const request = prototype.requestDevice;
  let mounted;
  hook(prototype,"requestDevice",() => async function(...args) {
    const device = await request.apply(this,args);
    devices.set(device,watchDevice(device,undo));
    return device;
  },release);
  return {
    mounted() {
      while (release.length) release.pop()();
      const device = canvas.getContext("webgpu")?.getConfiguration()?.device;
      mounted = devices.get(device);
      if (!mounted) throw new Error("B04 requires the observed mounted WebGPU device");
    },
    get probes() { return mounted; },
    dispose() {
      while (release.length) release.pop()();
      while (undo.length) undo.pop()();
    }
  };
}
