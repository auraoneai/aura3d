import test from "node:test";
import assert from "node:assert/strict";
import { watchDevice } from "./gpu-probes.mjs";
import { probeModules } from "./gpu-taps.mjs";

const vertex = `struct VertexOutput { @builtin(position) position: vec4f, @location(0) worldPosition: vec3f };
@vertex fn vs_main(@location(0) position: vec3f) -> VertexOutput {
  var output: VertexOutput;
  let world = material.model * instanceMatrix * vec4f(position, 1.);
  output.worldPosition = world.xyz;
  return output;
}`;
const instanced = vertex.replace("position: vec3f)", "position: vec3f, @location(11) instance3: vec4f)");
const fragment = `struct FragmentInput { @builtin(position) position: vec4f, @location(0) worldPosition: vec3f };
fn a3dCascadeVisibility() -> f32 {
  let visibility = a3dSampleSplit(world, n, l, frag, sun);
  return visibility;
}
@fragment fn fs_main(input: FragmentInput, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let fogDensity = material.fogParams.z;
  let fogDistance = fogDensity * fogDepth;
  let fogAmount = clamp(1.0 - exp(-fogDistance * fogDistance), 0.0, 1.0);
  let color = select(litColor, emission, false);
  return vec4f(color,1.);
}`;

test("WebGPU receiver reads the submitted filter twice and rejects absent kernels", () => {
  const shader = probeModules(vertex,fragment,"receiver").fragment;
  assert.match(shader,/a3dSplit = 0u;\s+b04Visibility.x = a3dSampleSplit/);
  assert.match(shader,/a3dSplit = 1u;\s+b04Visibility.y = a3dSampleSplit/);
  assert.match(shader,/let fogDistance = fogDensity \* b04Depth/);
  assert.throws(() => probeModules(vertex,fragment.replace("a3dSampleSplit","unknown"),"receiver"),/missing submitted cascade/);
  assert.throws(() => probeModules(vertex,fragment.replace("fogParams","invalid"),"receiver"),/missing submitted fog/);
  assert.throws(() => probeModules(vertex,fragment,"roots"),/instanced/);
  const roots = probeModules(instanced,fragment,"roots");
  assert.match(roots.vertex,/length\(position\) < 0\.000001/);
  assert.match(roots.fragment,/vec4f\(input.worldPosition,1.\),vec4f\(input.b04Origin,1.\)/);
});

// Record WebGPU API traffic. Supply padded sample rows to test the transfer
// contract independently of shader correctness. No device evidence is issued.
function recordingDevice() {
  const passes = [], variants = [], destroyed = [], copies = [];
  return {
    passes,variants,destroyed,copies,
    queue:{ submit() {} },
    createShaderModule(d) { return d; },
    createRenderPipeline(d) {
      variants.push(d);
      return { ...d, getBindGroupLayout:i => d.label+i };
    },
    createBindGroup(d) { return d; },
    createTexture(d) {
      return { label:d.label,width:d.size[0],height:d.size[1],createView:()=>({}),destroy:()=>destroyed.push(d.label) };
    },
    createBuffer(d) {
      const data = new ArrayBuffer(d.size);
      return {data,async mapAsync(){},getMappedRange:()=>data,destroy:()=>destroyed.push(d.label)};
    },
    createCommandEncoder() {
      return {
        beginRenderPass(desc) {
          const pass = { desc,draws:[],groups:[],
            setPipeline(p){this.pipeline=p;},
            setBindGroup(...args){this.groups.push(args);},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},
            draw(...args){this.draws.push([this.pipeline.label,...args]);},
            drawIndexed(...args){this.draws.push([this.pipeline.label,...args]);},
            end(){}
          };
          passes.push(pass);
          return pass;
        },
        copyTextureToBuffer({texture},{buffer,bytesPerRow}) {
          copies.push(texture.label);
          const data = new Float32Array(buffer.data);
          if (texture.label === "B04-color") {
            data.set([3,0,-5,2]);
            for (let x=0;x<5;x++) data.set([0,1,1-x/5,1],bytesPerRow/4+4*x);
          } else data.set([-1,texture.label === "B04-roots"?0.002:0,3,1]);
        },
        finish(){return {};}
      };
    }
  };
}

function setup(t) {
  const undo = [], device = recordingDevice();
  for (const [key,flags] of Object.entries({
    GPUTextureUsage:{COPY_SRC:1,RENDER_ATTACHMENT:2},GPUBufferUsage:{MAP_READ:1,COPY_DST:2},GPUMapMode:{READ:1}
  })) if (!(key in globalThis)) {
    globalThis[key]=flags;
    undo.push(()=>{delete globalThis[key];});
  }
  const observer = watchDevice(device,undo);
  t.after(()=>{while(undo.length) undo.pop()();});
  const pipeline = code => device.createRenderPipeline({
    layout:"auto", label:"pbr", vertex:{module:device.createShaderModule({code})},
    fragment:{module:device.createShaderModule({code:fragment}), targets:[{format:"rgba16float"}]},
    depthStencil:{depthWriteEnabled:true,depthCompare:"greater-equal"}
  });
  const ground=pipeline(vertex), trees=pipeline(instanced);
  const buffer={}, group=device.createBindGroup({entries:[{binding:0,resource:{buffer,size:512,offset:256}}]});
  const frame={index:6,width:5,height:2};
  const metadata={submissionFrameId:8,fits:[{},{}]};
  const scene={nodes:[{},{kind:"forest",instanceIds:[17],transforms:[{position:[3,0,-5]}]},{transforms:[{position:[-1,0,3]}]}]};
  function encode() {
    observer.start(frame);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginRenderPass({label:"forward"});
    pass.setPipeline(ground);
    pass.setBindGroup(0,group,new Uint32Array([0,256,512]),1,1);
    pass.setVertexBuffer(0,{});
    pass.setIndexBuffer({},"uint16");
    pass.drawIndexed(36,1);
    pass.setPipeline(trees);
    pass.drawIndexed(12,2048);
    pass.draw(3,100000);
    pass.end();
    return encoder.finish();
  }
  const read = (state=frame) => observer.read(state,metadata,scene,{rootIndices:[0],depths:[0,20,40,60,80]});
  return {device,encode,read,observer,frame,buffer};
}

test("WebGPU replay rebinds the source ranges, handles top-left rows and retires all buffers", async t => {
  const {device,encode,read,observer,frame,buffer}=setup(t);
  device.queue.submit([encode()]);
  observer.finish();
  const result=await read();
  assert.equal(await read(),result);
  assert.equal(result.treeIds[0],18);
  assert.equal(result.planes[1].visibility[5],1);
  assert.equal(result.rootXYZ[1],Math.fround(0.002));
  assert.deepEqual(device.copies,["B04-color","B04-roots","B04-origins"]);
  assert.equal(device.destroyed.length,3);
  const [,receiver,roots]=device.passes;
  assert.equal(receiver.desc.depthStencilAttachment.depthClearValue,0);
  assert.equal(roots.desc.colorAttachments.length,2);
  assert.deepEqual(roots.draws,[["B04-roots",3,100000]]);
  assert.deepEqual(receiver.groups[0][2],[256]);
  assert.equal(receiver.groups[0][1].entries[0].resource.buffer,buffer);
  assert.equal(receiver.groups[0][1].entries[0].resource.offset,256);
  assert.throws(()=>read({...frame}),/mismatched/);
  observer.start({...frame,width:15});
  assert.equal(device.destroyed.length,7);
});

test("WebGPU capture refuses unsubmitted and late command buffers", t => {
  const {device,encode,read,observer}=setup(t);
  const command=encode();
  observer.finish();
  assert.throws(()=>read(),/missing or stale/);
  assert.throws(()=>device.queue.submit([command]),/stale or reordered/);
});
