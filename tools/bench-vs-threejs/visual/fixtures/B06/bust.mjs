// Original meter-scale skinned calibration asset. glTF binary packing is shared
// byte-for-byte across the isolated mounts. No mesh importer or authored scene
// from either renderer is used to construct the reference.
const names=["blinkL","blinkR","smileL","smileR","lipOpen","lipPress","browL","browR","cheekL","cheekR","squintL","squintR"];
const clamp=t=>Math.max(0,Math.min(1,t));
export function channels(frame) {
  const blink=clamp(1-Math.abs(frame-80)/6), smile=clamp((frame-95)/40);
  return {
    yaw:clamp((frame-89)/70)*0.78,
    reach:clamp((frame-142)/58)*1.17,
    weights:[blink,blink,smile,smile,smile*0.24,0.07*smile,smile*0.63,smile*0.78,0.36*smile,0.36*smile,blink*0.5,blink*0.5]
  };
}

export function bustBytes() {
  const nodes=[{name:"Calibration",mesh:0,skin:0}];
  const skins=[{joints:[]}], animations=[{name:"Calibrate",channels:[],samplers:[]}];
  const primitives=[], materials=[], accessors=[], bufferViews=[];
  const doc={asset:{version:"2.0",generator:"Aura3D B06 motion calibration"},scene:0,scenes:[{nodes:[0]}],nodes,
    skins,animations,materials,accessors,bufferViews,
    meshes:[{name:"Bust",primitives,weights:names.map(()=>0),extras:{targetNames:names}}]};
  const chunks=[];
  let offset=0;
  function pack(array,type,range=false) {
    const width={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[type];
    const bytes=new Uint8Array(array.buffer,array.byteOffset,array.byteLength);
    const item={bufferView:bufferViews.length,type,componentType:array instanceof Uint16Array?5123:5126,count:array.length/width};
    if(range) {
      item.min=Array(width).fill(Infinity);item.max=Array(width).fill(-Infinity);
      array.forEach((v,i)=>{const k=i%width;item.min[k]=Math.min(item.min[k],v);item.max[k]=Math.max(item.max[k],v);});
    }
    bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});
    chunks.push({offset,bytes});offset+=Math.ceil(bytes.length/4)*4;
    return accessors.push(item)-1;
  }
  // Three tapered locks in a 16x32 RGBA PNG. The indexed hair cards share
  // this alpha mask in the color, depth and shadow submissions.
  const hair = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAABAAAAAgCAYAAAAbifjMAAAAU0lEQVR4nO3PWQoAIAgE0Ln/pes3yiVyQ0jwZxieiGEctAfwASfAguQBXIcEqDJ3KA64yZoCR76HbJHIsQIQinWA9tozgDCAWhdAzMsApAHq1gMT6P8SUfD48gkAAAAASUVORK5CYII="), c=>c.charCodeAt(0));
  doc.images=[{mimeType:"image/png",bufferView:bufferViews.length}];
  doc.textures=[{source:0}];
  bufferViews.push({buffer:0,byteOffset:offset,byteLength:hair.length});
  chunks.push({offset,bytes:hair}); offset+=Math.ceil(hair.length/4)*4;
  doc.extensionsUsed=["KHR_materials_transmission","KHR_materials_volume","KHR_materials_sheen"];
  const inverse=[];
  for(let i=0;i<80;i++) {
    const pivot=i<48?[0,0.38,0]:i<64?[0.17,0.23,0]:[0,0,0];
    nodes.push({name:"joint"+i,translation:pivot});
    doc.scenes[0].nodes.push(i+1);
    skins[0].joints.push(i+1);
    inverse.push(1,0,0,0,0,1,0,0,0,0,1,0,...pivot.map(x=>-x),1);
  }
  skins[0].inverseBindMatrices=pack(new Float32Array(inverse),"MAT4");
  // Each primitive has its own anatomical material. Extra influence streams
  // exercise glTF JOINTS_1/WEIGHTS_1 even across the mirrored UV seam.
  function part(name,color,center,radii,group,kind="solid") {
    const position=[],normal=[],uv=[],indices=[],j0=[],j1=[],w0=[],w1=[];
    const morphs=names.map(()=>[]);
    const rows=kind==="card"?1:10,cols=kind==="card"?1:20;
    for(let i=0;i<=rows;i++)for(let j=0;j<=cols;j++) {
      const v=i/rows,u=j/cols,a=(v-0.5)*Math.PI,b=u*2*Math.PI;
      const unit=kind==="card"?[u*2-1,v*2-1,0]:[Math.cos(a)*Math.cos(b),Math.sin(a),Math.cos(a)*Math.sin(b)];
      const [x,y,z]=unit.map((c,k)=>center[k]+radii[k]*c);
      const n=kind==="card"?[0,0,1]:unit.map((c,k)=>c/radii[k]);
      position.push(x,y,z);normal.push(...n.map(t=>t/Math.hypot(...n)));
      uv.push(center[0]<0?1-u:u,1-v);
      const start=group+(group<48?(i*7+j)%6:((i+j)%2))*8;
      j0.push(start,start+1,start+2,start+3);j1.push(start+4,start+5,start+6,start+7);
      w0.push(0.23,0.19,0.15,0.13);w1.push(0.12,0.08,0.06,0.04);
      const side=x<0?0:1;
      for(let target=0;target<12;target++) {
        let dy=0,dz=0;
        if(kind==="eye"&&target===side)dy=(center[1]-y)*0.95;
        if(name==="face"&&z>0.06) {
          if(target===2+side&&y<0.46)dy=Math.abs(x)*0.12;
          if(target===4&&y<0.43)dy=-0.023;
          if(target===5&&y<0.43)dz=0.012;
          if(target===6+side&&y>0.50&&y<0.55)dy=0.015;
          if(target===8+side&&y>0.43&&y<0.47)dz=0.012;
          if(target===10+side&&y>0.47&&y<0.49)dy=0.01;
        }
        morphs[target].push(0,dy,dz);
      }
      if(i&&j) {
        const r=i*(cols+1)+j;
        if (kind==="card") indices.push(r-cols-2,r,r-1,r-cols-2,r-cols-1,r);
        else indices.push(r-cols-2,r-1,r,r-cols-2,r,r-cols-1);
      }
    }
    const material=materials.push({name,doubleSided:kind==="card",
      pbrMetallicRoughness:{baseColorFactor:[...color,1],metallicFactor:0,roughnessFactor:kind==="eye"?0.18:0.62}})-1;
    const surface = materials[material];
    if (name.startsWith("hair")) {
      surface.alphaMode = "MASK";
      surface.alphaCutoff = 0.5;
      surface.pbrMetallicRoughness.baseColorTexture = {index:0};
    } else if (name.startsWith("ear")) {
      surface.extensions = {
        KHR_materials_transmission:{ transmissionFactor:0.35 },
        KHR_materials_volume:{ thicknessFactor:0.03, attenuationDistance:0.04, attenuationColor:[1,0.28,0.18] }
      };
    } else if (name==="weave" || name==="collar" || name.startsWith("thread")) {
      surface.extensions = { KHR_materials_sheen:{ sheenColorFactor:[0.28,0.22,0.15], sheenRoughnessFactor:0.75 } };
    }
    const attributes={POSITION:pack(new Float32Array(position),"VEC3",true),NORMAL:pack(new Float32Array(normal),"VEC3"),
      TEXCOORD_0:pack(new Float32Array(uv),"VEC2"),JOINTS_0:pack(new Uint16Array(j0),"VEC4"),
      JOINTS_1:pack(new Uint16Array(j1),"VEC4"),WEIGHTS_0:pack(new Float32Array(w0),"VEC4"),WEIGHTS_1:pack(new Float32Array(w1),"VEC4")};
    primitives.push({attributes,material,indices:pack(new Uint16Array(indices),"SCALAR"),
      targets:morphs.map(delta=>({POSITION:pack(new Float32Array(delta),"VEC3",true)}))});
  }
  part("face",[0.65,0.32,0.19],[0,0.47,0],[0.126,0.158,0.12],0);
  for(const side of [-1,1]) {
    part("ear"+side,[0.74,0.28,0.21],[0.13*side,0.46,0],[0.025,0.044,0.015],0);
    part("eye"+side,[0.9,0.9,0.82],[0.05*side,0.49,0.106],[0.027,0.014,0.012],0,"eye");
    part("iris"+side,[0.025,0.12,0.13],[0.05*side,0.49,0.117],[0.009,0.012,0.004],0,"eye");
  }
  part("weave",[0.08,0.16,0.23],[0,0.16,0],[0.235,0.165,0.115],64);
  part("collar",[0.76,0.63,0.4],[0,0.295,0],[0.123,0.048,0.127],64);
  for(let i=-8;i<=8;i++)part("thread"+i,[0.4,0.32,0.21],[i*0.012,0.3,0.13],[0.002,0.025,0.001],64,"card");
  for(let i=-8;i<=8;i++)part("hair"+i,[0.054,0.022,0.016],[i*0.015,0.594-0.001*i*i,0.091],[0.01,0.044,0.002],0,"card");
  part("arm",[0.62,0.3,0.16],[0.245,0.16,0],[0.038,0.138,0.04],48);
  const times=pack(Float32Array.from({length:241},(_,i)=>i/60),"SCALAR",true);
  const samples=Array.from({length:241},(_,i)=>channels(i));
  const animation=animations[0];
  function add(node,path,out,type) {
    const sampler=animation.samplers.push({input:times,output:pack(new Float32Array(out),type),interpolation:"LINEAR"})-1;
    animation.channels.push({sampler,target:{node,path}});
  }
  add(0,"weights",samples.flatMap(s=>s.weights),"SCALAR");
  for(let i=0;i<64;i++) {
    const factor=1+(i%8-3.5)*0.009;
    add(i+1,"rotation",samples.flatMap(s=>{
      const half=(i<48?s.yaw:s.reach)*factor/2;
      return i<48?[0,Math.sin(half),0,Math.cos(half)]:[0,0,Math.sin(half),Math.cos(half)];
    }),"VEC4");
  }
  doc.buffers=[{byteLength:offset}];
  const json=new TextEncoder().encode(JSON.stringify(doc));
  const padded=Math.ceil(json.length/4)*4;
  const buffer=new Uint8Array(28+padded+offset);
  const view=new DataView(buffer.buffer);
  [0x46546c67,2,buffer.length,padded,0x4e4f534a].forEach((v,i)=>view.setUint32(i*4,v,true));
  buffer.fill(32,20,20+padded);buffer.set(json,20);
  view.setUint32(20+padded,offset,true);view.setUint32(24+padded,0x004e4942,true);
  for(const chunk of chunks)buffer.set(chunk.bytes,28+padded+chunk.offset);
  return buffer;
}
