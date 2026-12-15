import { projectedIds, batch,box,compare,frameInfo,list,loaders,number,pose } from "../B06/paired.mjs";

export const fixture={
  id:"B08", masks:["contour","face-bands","moving-hatch","hidden-edge","hud"], assets:[],
  ramp:["#24617b","#55bad1","#eeffd5"], ink:"#181d31", hud:["#fefff5","#ffad44"],
  selectionFrames:[34,100,170,220], orbitDegrees:45
};

export function sampleFrame(index,options={}) {
  const angle=Math.PI/4*index/239, radius=Math.sqrt(72);
  const state=frameInfo(index,options,{position:[radius*Math.sin(angle+Math.PI/4),8,radius*Math.cos(angle+Math.PI/4)],target:[0,0,0],fov:42});
  const event=fixture.selectionFrames.filter(i=>index>=i).length;
  return {...state,selected:options.recipe==="isolation"?-1:[0,8,16,23,31][event],
    jump:index>=30&&index<=90?Math.max(0,0.9*Math.sin(Math.PI*(index-30)/60)):0,
    yaw:Math.PI*Math.min(1,Math.max(0,(index-60)/80)), occluderX:Math.max(-3,Math.min(3,(index-120)/15))};
}

// Construct the HUD in camera space. Vertices use the camera basis and a
// fixed display-pixel footprint so they are independent of vertical FOV.
const hudRects = [[12,22,120,12],[12,39,48,10]];
function hudTransform(b,state,cx,cy,w,h) {
  const {camera:{position:p,target:q,fov},width,height}=state;
  const d=p.map((v,i)=>v-q[i]), n=Math.hypot(...d), z=d.map(v=>v/n);
  const flat=Math.hypot(z[0],z[2]), x=[z[2]/flat,0,-z[0]/flat];
  const y=[-z[0]*z[1]/flat,flat,-z[2]*z[1]/flat];
  const depth=0.12, unit=2*depth*Math.tan(fov*Math.PI/360)/height;
  const m=b.matrices;
  for(let k=0;k<3;k++) {
    m[k]=w*unit*x[k];m[4+k]=h*unit*y[k];m[8+k]=0.02*unit*z[k];
    m[12+k]=p[k]-depth*z[k]+(cx-width/2)*unit*x[k]+(height/2-cy)*unit*y[k];
  }
  m[15]=1;
}

export function buildScene(options={}) {
  const tiles=["#cadbc1","#b9cfb8"].map((color,i)=>batch("tiles"+i,72,color,{fixed:true}));
  for(let i=0;i<144;i++) {
    const col=i%12,row=Math.floor(i/12);
    pose(tiles[(col+row)%2].matrices,Math.floor(i/2),col-5.5,-0.08,row-5.5,0.995,0.16,0.995);
  }
  const ink=batch("ink",32,fixture.ink,{unlit:true});
  const ramp=fixture.ramp.map((color,i)=>batch("band"+i,32,color,{unlit:true}));
  const hatch=batch("hatch",32*5,fixture.ink,{unlit:true});
  const feet=batch("steps",64,"#183244",{unlit:true});
  const pickups=batch("pickups",8,"#ffbd30",{unlit:true,shadow:false});
  const selection=batch("selection",1,"#fc6350",{unlit:true,shadow:false});
  const shield=batch("edge-shield",1,"#32526c",{unlit:true,shadow:false});
  // A second, otherwise identical replay reveals the original contour.
  shield.visible=options.revealEdge!==true;
  const cover=batch("occluder",1,"#32526c");
  const hud=fixture.hud.map((color,i)=>batch("hud"+i,1,color,{unlit:true,shadow:false}));
  const border=box("back-wall","#3e5351",[0,0.4,-5.9],[12,0.8,0.2]);
  function update(index) {
    const state=sampleFrame(index,options);
    const [ex,ey,ez]=state.camera.position;
    const focal=state.height/(2*Math.tan(state.camera.fov*Math.PI/360));
    for(let i=0;i<32;i++) {
      const walk=Math.sin(i+state.time*4);
      const x=(i%8-3.5)*1.15+0.11*walk,z=(Math.floor(i/8)-1.5)*1.6;
      const y=0.52+(i===8?state.jump:0)+Math.abs(walk)*0.026;
      const angle=state.yaw+0.35*walk;
      const width=2*Math.hypot(ex-x,ey-y,ez-z)/focal;
      // Three authored steps on the front and back of a dark beveled silhouette.
      pose(ink.matrices,i,x,y,z,0.52+2*width,0.67+2*width,0.39,angle);
      // The moving wall is not an edge mask. A separate opaque rail
      // occludes a strip along actor 12's upper ink rim. Scale its
      // dimensions and its position about the eye by the same factor:
      // both surfaces project onto the same pixels, with real depth
      // separation and without depending on per-instance ID support.
      if (i===12) {
        const fraction=0.78;
        const rim=[x-0.16*Math.sin(angle),y+0.335+width,z-0.16*Math.cos(angle)];
        const center=rim.map((v,k)=>state.camera.position[k]+fraction*(v-state.camera.position[k]));
        pose(shield.matrices,0,...center,0.42*fraction,0.001*fraction,0.06*fraction,angle);
      }
      for(let j=0;j<3;j++) pose(ramp[j].matrices,i,x,y+(j-1)*0.22,z,0.52,0.223,0.405,angle);
      for(let j=0;j<5;j++) {
        const o=(j-2)*0.072;
        pose(hatch.matrices,i*5+j,x+o*Math.cos(angle),y-0.22,z-o*Math.sin(angle),0.013,0.13,0.412,angle);
      }
      for(const side of [-1,1]) {
        const phase=side*walk;
        pose(feet.matrices,2*i+(side+1)/2,x+side*0.14,y-0.42+Math.max(0,phase)*0.07,z+phase*0.12,0.14,0.18,0.21,angle);
      }
      if (state.selected===i) pose(selection.matrices,0,x,y+0.62,z,0.29,0.11,0.29,index/20);
    }
    selection.visible=state.selected>=0;
    for(let i=0;i<8;i++) pose(pickups.matrices,i,i-3.5,0.44+0.1*Math.sin(state.time*6+i),3.8,0.23,0.23,0.23,index/24);
    pose(cover.matrices,0,state.occluderX,0.87,1.4,1.4,1.74,0.25);
    hudRects.forEach(([x,y,w,h],i)=>hudTransform(hud[i],state,x+w/2,y+h/2,w,h));
    return state;
  }
  const objectIds = projectedIds(fixture, {
    contour: ["ink"], "face-bands": ramp.map(b => b.name), "moving-hatch": ["hatch"], "hidden-edge":[shield.name], hud: hud.map(b => b.name)
  });
  return { objectIds, masks:fixture.masks, assets:[],batches:[...tiles,border,ink,...ramp,hatch,feet,pickups,selection,cover,shield,...hud],
    background:"#cedeff",ambient:0.8,intensity:1.8,light:[4,8,4],extent:9,depth:26,update,
    controls(state) {
      return { selection:state.selected, palette:fixture.ramp, hud:fixture.hud, outlinePx:2,
        hudRects:hudRects.map(r=>[...r]), hiddenEdge:edgeSamples(state,ink.matrices.subarray(12*16,13*16)), bandIndex:(localY)=>Math.max(0,Math.min(2,Math.floor((localY+0.33)/0.22))) };
    } };
}

export function measureGates(o) {
  const widthErrorFrom2Px=Math.max(...Array.from(list(o.contourWidths,"widths"),w=>Math.abs(number(w,"width")-2)));
  const mismatches=(a,b,name)=>compare(a,b,name,(x,y)=>{
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)) throw new Error("invalid "+name);
    return Number(x!==y);
  }).reduce((a,b)=>a+b);
  const wrongPaletteIndices=mismatches(o.paletteIndices,o.targetPaletteIndices,"palette");
  const gradedHudPixels=mismatches(o.hudPixels,o.targetHudPixels,"HUD");
  const events=list(o.selections,"selection");
  if(events.length!==fixture.selectionFrames.length)throw new Error("missing selection changes");
  const selectionLagFrames=Math.max(...events.map(({inputFrame,visibleFrame,selectedId},i)=>{
    if(inputFrame!==fixture.selectionFrames[i] || selectedId!==sampleFrame(inputFrame,{recipe:o.recipe}).selected || !Number.isInteger(visibleFrame))
      throw new Error("invalid selection event");
    return number(visibleFrame-inputFrame,"selection lag");
  }));
  return {widthErrorFrom2Px,wrongPaletteIndices,selectionLagFrames,gradedHudPixels};
}

export const {loadAura,loadComparator,loadReference,loadPair}=loaders(buildScene);

// Independently project points inside the covered rim. Use top-left pixel
// coordinates like the native ID plane and decoded display PNG.
function edgeSamples(state,m) {
  const {width,height,camera:{position:p,fov}}=state;
  const norm=Math.hypot(...p), flat=Math.hypot(p[0],p[2]);
  const focal=height/(2*Math.tan(fov*Math.PI/360));
  const samples=new Set();
  for (let j=-8;j<=8;j++) {
    // Sample the ink mesh itself, independent of the rail transform.
    const [x,y,z]=p.map((v,k)=>m[12+k]+(j/28)*m[k]+0.5*m[4+k]-(0.16/0.39)*m[8+k]-v);
    const depth=-(x*p[0]+y*p[1]+z*p[2])/norm;
    const right=(x*p[2]-z*p[0])/flat;
    const up=(y*flat-(x*p[0]+z*p[2])*p[1]/flat)/norm;
    const u=Math.floor(width/2+right*focal/depth);
    const v=Math.floor(height/2-up*focal/depth);
    if (depth<=0 || u<0 || u>=width || v<0 || v>=height) throw new Error("hidden edge outside viewport");
    samples.add(v*width+u);
  }
  return [...samples];
}

// Read exact RGBA codes once per pixel, including alpha. Do not compare
// scene-linear colors or infer a successful HUD from projected IDs alone.
export function measureOverlay(state,{ids,rgba},revealed) {
  const {width,height}=state;
  if (!(ids instanceof Uint32Array) || ids.length!==width*height ||
      !(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length!==4*ids.length)
    throw new Error("expected full-resolution R32UI and display RGBA8 planes");
  if (revealed?.index!==state.index || !(revealed.ids instanceof Uint32Array) ||
      revealed.ids.length!==ids.length || revealed.ids===ids ||
      !(revealed.rgba instanceof Uint8Array || revealed.rgba instanceof Uint8ClampedArray) ||
      revealed.rgba.length!==rgba.length || revealed.rgba===rgba)
    throw new Error("paired revealEdge replay required");
  const {controls}=state;
  const hudPixels=[],targetHudPixels=[];
  for (const [i,[left,top,w,h]] of hudRects.entries()) {
    const code=parseInt(fixture.hud[i].slice(1),16)*256+255;
    if(left+w>width || top+h>height) throw new Error("HUD clipped by viewport");
    for (let y=top;y<top+h;y++) for (let x=left;x<left+w;x++) {
      const index=y*width+x, offset=4*index;
      if(ids[index]!==fixture.masks.indexOf("hud")+1) throw new Error("missing HUD coverage at "+x+","+y);
      hudPixels.push(rgba[offset]*16777216+rgba[offset+1]*65536+rgba[offset+2]*256+rgba[offset+3]);
      targetHudPixels.push(code);
    }
  }
  const edge=list(controls?.hiddenEdge,"projected hidden edge");
  for (const index of edge) {
    if (revealed.ids[index]!==fixture.masks.indexOf("contour")+1)
      throw new Error("missing underlying ink at pixel "+index);
    const offset=4*index;
    if (rgba[offset]===revealed.rgba[offset] && rgba[offset+1]===revealed.rgba[offset+1] &&
        rgba[offset+2]===revealed.rgba[offset+2]) throw new Error("ink unchanged under rail at pixel "+index);
    if(ids[index]!==fixture.masks.indexOf("hidden-edge")+1) throw new Error("exposed ink edge at pixel "+index);
  }
  return {hudPixels,targetHudPixels,hiddenEdgeSamples:edge.length};
}
