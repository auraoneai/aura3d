import { sampleFrame, measureGates, fixture } from "./fixture.mjs";

// Group left/right silhouettes by connected occupied columns, keeping the two
// largest components so single flecks don't move a whole facial landmark.
function components(points,w) {
  const columns=new Map();
  for (const p of points) {
    const x=p%w;
    if (!columns.has(x)) columns.set(x,[]);
    columns.get(x).push(p);
  }
  const groups=[];
  let prev=-2;
  for (const x of [...columns.keys()].sort((a,b)=>a-b)) {
    if (x>prev+1) groups.push([]);
    for (const p of columns.get(x)) groups.at(-1).push(p);
    prev=x;
  }
  return groups.sort((a,b)=>b.length-a.length).slice(0,2).sort((a,b)=>a[0]%w-b[0]%w);
}

function center(points,w) {
  let x=0,y=0;
  for (const p of points) { x+=p%w; y+=Math.floor(p/w); }
  return [x/points.length+.5,y/points.length+.5];
}

// Intersect the bottom contact ray with the actual y=0 receiver, including
// azimuth changes. A pixel delta at the head depth is not a floor distance.
function contact(points,state) {
  const {width,height,camera:{position:[x,y,z],fov}}=state;
  let bottom=0;
  for (const p of points) bottom=Math.max(bottom,Math.floor(p/width));
  const [u]=center(points.filter(p=>Math.floor(p/width)===bottom),width);
  const focal=height/(2*Math.tan(fov*Math.PI/360));
  const scale=y/(bottom+1-height/2), radius=Math.hypot(x,z);
  if (!(scale>0 && Number.isFinite(scale))) throw new Error("invalid B06 floor contact");
  return [x+scale*((u-width/2)*z-focal*x)/radius,0,z-scale*((u-width/2)*x+focal*z)/radius];
}

// Full width at half maximum of a two-pixel strip convolved with a box shutter.
// Skip wraps, cuts and clipped probes where the full profile is unavailable.
function shutter({width:w,height:h,linear},state) {
  const x=((state.index*fixture.speedPixelsPerFrame+w/2)%w);
  const y=Math.round(h/2-.345*h/(2*1.4*Math.tan(16*Math.PI/180)));
  if (state.historyReset || x<35 || x+15>=w || y<2 || y+2>=h) return;
  const line=[];
  for (let i=-33;i<=13;i++) {
    let value=0;
    for(let j=-2;j<=2;j++) {
      const p=((y+j)*w+Math.floor(x)+i)*3;
      value+=.2126*linear[p]+.7152*linear[p+1]+.0722*linear[p+2];
    }
    line.push(value/5);
  }
  const background=(line[0]+line.at(-1))/2, peak=Math.max(...line);
  if (!(peak>background)) throw new Error("missing B06 shutter strip");
  const half=(background+peak)/2;
  const left=line.findIndex(v=>v>=half), right=line.findLastIndex(v=>v>=half);
  if (!left || right===line.length-1) throw new Error("clipped B06 profile");
  return right-left+(line[left]-half)/(line[left]-line[left-1])+
    (line[right]-half)/(line[right]-line[right+1]);
}

export function createGateReader(seq) {
  const landmarks=[],referenceLandmarks=[],normals=[],referenceNormals=[],plantedIntervals=[];
  let next=0, feet=[],blurWidthPx;
  return {
    push({frame,record,sample,reference}) {
      const {width:w,height:h,ids}=sample;
      if (frame!==next++ || reference.width!==w || reference.height!==h ||
          !(record.isolation?.shadowPixels>0)) throw new Error("missing B06 frame or shadow pair");
      for (const raw of [sample,reference]) {
        if (!(raw.normals instanceof Float32Array) || raw.normals.length!==w*h*3)
          throw new Error("B06 requires independent sample and reference XYZ normal planes");
      }
      const state=sampleFrame(frame,{...seq,width:w,height:h,resizeWidth:w,resizeHeight:h});
      const actual=[[],[],[]],expected=[[],[],[]],foot=[],shared=[];
      for (let p=0;p<ids.length;p++) {
        const a=ids[p],b=reference.ids[p];
        if (a===1 || a===2) actual[a].push(p);
        if (b===1 || b===2) expected[b].push(p);
        if (a===5) foot.push(p);
        if (a===b && a>=1 && a<=5) shared.push(p);
      }
      if (!shared.length) throw new Error("missing B06 normal observations");
      // Uniformly stratify the common surface across the frame, with at most
      // 256 vector pairs per frame. No previous full-frame images are retained.
      const count=Math.min(256,shared.length);
      for (let i=0;i<count;i++) {
        const k=3*shared[Math.floor((i+.5)*shared.length/count)];
        normals.push(Array.from(sample.normals.subarray(k,k+3)));
        referenceNormals.push(Array.from(reference.normals.subarray(k,k+3)));
      }
      for (const id of [1,2]) {
        const a=components(actual[id],w), b=components(expected[id],w);
        if (!b.length || a.length!==b.length) throw new Error("missing B06 landmark");
        for(let i=0;i<a.length;i++) {
          landmarks.push(center(a[i],w));
          referenceLandmarks.push(center(b[i],w));
        }
      }
      if (frame>=75) {
        const groups=components(foot,w);
        if (!groups.length) throw new Error("missing B06 planted foot");
        if (!feet.length || state.historyReset) {
          feet=groups.map(()=>[]);
          plantedIntervals.push(...feet);
        }
        if (feet.length!==groups.length) throw new Error("lost B06 foot correspondence");
        groups.forEach((group,i)=>feet[i].push(contact(group,state)));
      }
      const width=shutter(sample,state);
      if (width!==undefined && (blurWidthPx===undefined || Math.abs(width-10)>Math.abs(blurWidthPx-10)))
        blurWidthPx=width;
    },
    finish() {
      if (next!==240) throw new Error("incomplete B06 sequence");
      return measureGates({landmarks,referenceLandmarks,normals,referenceNormals,plantedIntervals,blurWidthPx});
    }
  };
}
