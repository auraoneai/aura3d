import { sampleFrame, measureKinematics, fixture } from "./fixture.mjs";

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

// Select the exact nearest rank from sorted frame chunks without retaining
// full-size XYZ planes or allocating a second sequence-sized joined array.
export function normalP95(chunks) {
  const n = chunks.reduce((total,chunk)=>total+chunk.length,0);
  if (!n) throw new Error("missing B06 normal observations");
  let rank = Math.ceil(95*n/100);
  const bounds = chunks.map(chunk=>({chunk,lo:0,hi:chunk.length}));
  for (;;) {
    const largest=bounds.reduce((a,b)=>a.hi-a.lo>b.hi-b.lo?a:b);
    const pivot=largest.chunk[Math.floor((largest.lo+largest.hi)/2)];
    let below=0,equal=0;
    for(const span of bounds) {
      const {chunk,lo,hi}=span;
      let a=lo,b=hi;
      while(a<b) {
        const m=(a+b)>>>1;
        if (chunk[m]<pivot) a=m+1; else b=m;
      }
      span.first=a;
      b=hi;
      while(a<b) {
        const m=(a+b)>>>1;
        if (chunk[m]<=pivot) a=m+1; else b=m;
      }
      span.last=a;
      below+=span.first-lo;
      equal+=span.last-span.first;
    }
    if (rank<=below) for (const span of bounds) span.hi=span.first;
    else if (rank>below+equal) {
      rank-=below+equal;
      for (const span of bounds) span.lo=span.last;
    } else return pivot;
  }
}

function normalAngles(sample, reference, shared) {
  if (sample.normals.buffer===reference.normals.buffer)
    throw new Error("B06 sample and reference must not share a normal plane");
  const a=sample.normals,b=reference.normals;
  const angles=new Float64Array(shared.length);
  for (let i=0; i<shared.length; i++) {
    const k=3*shared[i];
    const na=Math.hypot(a[k],a[k+1],a[k+2]),nb=Math.hypot(b[k],b[k+1],b[k+2]);
    // RGBA16F component rounding permits a length error below 0.001.
    if (!(Math.abs(na-1)<0.001 && Math.abs(nb-1)<0.001))
      throw new Error("B06 requires finite unit XYZ surface normals");
    const dot=(a[k]*b[k]+a[k+1]*b[k+1]+a[k+2]*b[k+2])/(na*nb);
    angles[i]=Math.acos(Math.min(1,Math.max(-1,dot)))*180/Math.PI;
  }
  return angles.sort();
}

export function createGateReader(seq) {
  const landmarks=[],referenceLandmarks=[],normalFrames=[],plantedIntervals=[];
  let next=0, feet=[],blurWidthPx;
  return {
    push({frame,record,sample,reference}) {
      const {width:w,height:h,ids}=sample;
      if (frame!==next++ || reference.width!==w || reference.height!==h ||
          !(record.isolation?.shadowPixels>0)) throw new Error("missing B06 frame or shadow pair");
      if (seq.reference) {
        const actual=record.normals, expected=seq.reference.frames?.[frame]?.normals;
        if (!actual?.path || !expected?.path || actual.path===expected.path ||
            ![actual,expected].every(entry=>/^[0-9a-f]{64}$/.test(entry.sha256)))
          throw new Error("B06 needs separate digest-bound captured and reference normal files");
      }
      for (const raw of [sample,reference]) {
        if (!(raw.ids instanceof Uint32Array) || raw.ids.length!==w*h) throw new Error("invalid B06 ID plane");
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
      normalFrames.push(normalAngles(sample, reference, shared));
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
      return {...measureKinematics({landmarks,referenceLandmarks,plantedIntervals,blurWidthPx}),
        normalP95Deg:normalP95(normalFrames)};
    }
  };
}
