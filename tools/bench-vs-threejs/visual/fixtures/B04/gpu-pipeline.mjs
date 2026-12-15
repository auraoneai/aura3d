import { hook } from "../../../harness/device-gl-ledger.mjs";
import { isForward, probeModules } from "./gpu-taps.mjs";

// Capture descriptors as the mounted app creates them. "auto" bind groups
// are pipeline-exclusive in WebGPU, so replay needs a new bind group over
// precisely the same resources, ranges and dynamic offsets.
export function observePipelines(device, undo) {
  const source = new WeakMap(), pipelines = new WeakMap(), entries = new WeakMap();
  hook(device,"createShaderModule",call => d => {
    const module = call(d);
    source.set(module,d.code);
    return module;
  },undo);
  hook(device,"createBindGroup",call => d => {
    const list = Array.from(d.entries);
    const group = call({...d, entries:list});
    entries.set(group,list.map(({binding,resource}) => ({binding,
      resource:resource.buffer ? {buffer:resource.buffer,offset:resource.offset,size:resource.size} : resource
    })));
    return group;
  },undo);
  for (const key of ["createRenderPipeline","createRenderPipelineAsync"]) hook(device,key,call => d => {
    const vertex = source.get(d.vertex.module), fragment = source.get(d.fragment?.module);
    const result = call(d);
    if (!isForward(vertex,fragment)) return result;
    const watch = pipeline => {
      pipelines.set(pipeline,{vertex,fragment,descriptor:d,variants:new Map()});
      return pipeline;
    };
    return result.then ? result.then(watch) : watch(result);
  },undo);
  return {
    lookup(pipeline) { return pipelines.get(pipeline); },
    variant(info,role) {
      if (info.variants.has(role)) return info.variants.get(role);
      const {descriptor:d} = info;
      if ((d.multisample?.count ?? 1) !== 1 || d.fragment.targets[0]?.blend ||
        (d.primitive?.topology ?? "triangle-list") !== "triangle-list" ||
        !d.depthStencil?.depthWriteEnabled || !["less","less-equal","greater","greater-equal"].includes(d.depthStencil.depthCompare)) {
        throw new Error("B04 unsupported native receiver state");
      }
      const {vertex,fragment} = probeModules(info.vertex,info.fragment,role);
      const roots = role === "roots";
      const shader = (stage,code) => device.createShaderModule({ label:"B04-"+role+"-"+stage,code });
      const pipeline = device.createRenderPipeline({
        label:"B04-"+role, layout:d.layout,
        vertex:{...d.vertex,module:shader("vertex",vertex)},
        fragment:{...d.fragment,module:shader("fragment",fragment),
          targets:Array.from({length:roots?2:1},()=>({format:"rgba32float"}))},
        primitive:roots ? {topology:"point-list"} : d.primitive,
        ...(!roots && {depthStencil:{...d.depthStencil,format:"depth32float"}})
      });
      const groups = new WeakMap();
      const variant = {pipeline,bind(slot,group) {
        if (d.layout !== "auto") return group;
        let cache = groups.get(group);
        if (!cache) groups.set(group,cache = new Map());
        if (!cache.has(slot)) {
          if (!entries.has(group)) throw new Error("Unobserved B04 bindings");
          cache.set(slot,device.createBindGroup({layout:pipeline.getBindGroupLayout(slot),entries:entries.get(group)}));
        }
        return cache.get(slot);
      }};
      info.variants.set(role,variant);
      return variant;
    }
  };
}
