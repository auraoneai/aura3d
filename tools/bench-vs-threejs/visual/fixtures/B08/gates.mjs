import { buildScene, fixture, measureGates, sampleFrame } from "./fixture.mjs";

const code = color => parseInt(color.slice(1), 16);
const ramp = fixture.ramp.map(code);
const marker = code("#fc6350");
const pixel = (rgb, p) => rgb[3*p]*65536 + rgb[3*p+1]*256 + rgb[3*p+2];
function palette(rgb, p) {
  let distance = Infinity, index = -1;
  for (let i=0;i<ramp.length;i++) {
    const c = ramp[i];
    const d = (rgb[3*p]-(c>>16))**2 + (rgb[3*p+1]-((c>>8)&255))**2 + (rgb[3*p+2]-(c&255))**2;
    if (d < distance) { distance=d; index=i; }
  }
  return index;
}

// Probe straight ink runs normal to a locally axis-aligned band boundary.
// Choose probes on the independent image so erased ink still scores zero width.
function straight(ids, p, step, tangent) {
  for (const q of [p-tangent,p,p+tangent]) {
    if (ids[q]!==2 || ids[q+step]!==1) return false;
  }
  return true;
}

export function createGateReader(seq) {
  const scene=buildScene(seq);
  const selections=[];
  let next=0, pending, worst, wrong=0, graded=0, last;
  return {
    push({frame,record,sample,reference}) {
      const {width:w,height:h,rgb,ids}=sample;
      if (frame!==next++ || reference.width!==w || reference.height!==h ||
          !(record.isolation?.hiddenEdgeSamples>0)) throw new Error("missing B08 frame or paired edge");
      const state=sampleFrame(frame,{...seq,width:w,height:h,resizeWidth:w,resizeHeight:h});
      scene.update(frame);
      const {hudRects}=scene.controls(state);
      const hudPixels=[], targetHudPixels=[];
      for (const [i,[left,top,width,height]] of hudRects.entries()) {
        for (let y=top;y<top+height;y++) for (let x=left;x<left+width;x++) {
          const p=y*w+x;
          if (ids[p]!==5) throw new Error("missing B08 HUD");
          hudPixels.push(pixel(rgb,p));
          targetHudPixels.push(code(fixture.hud[i]));
        }
      }
      if (hudPixels.length!==record.isolation.hudPixelCount) throw new Error("B08 HUD count");
      if (fixture.selectionFrames.includes(frame)) {
        if (pending) throw new Error("missing B08 selection response");
        pending={inputFrame:frame,selectedId:state.selected};
      }
      let visible=true, markerPixels=0, widths=0;
      const expected=reference.ids, paletteIndices=[], targetPaletteIndices=[];
      for (let p=0;p<ids.length;p++) {
        if (pending) {
          const marked=pixel(reference.rgb,p)===marker;
          if (marked) markerPixels++;
          if (marked!==(pixel(rgb,p)===marker)) visible=false;
        }
        if (expected[p]!==2 || p<w || p>=ids.length-w || p%w===0 || p%w===w-1) continue;
        const band=palette(reference.rgb,p);
        if ([p-1,p+1,p-w,p+w].every(q=>expected[q]===2 && palette(reference.rgb,q)===band)) {
          paletteIndices.push(ids[p]===2 ? palette(rgb,p) : -1);
          targetPaletteIndices.push(band);
        }
        for (const step of [1,-1,w,-w]) {
          if (!straight(expected,p,step,Math.abs(step)===1?w:1)) continue;
          let width=0;
          for (let q=p+step;ids[q]===1;q+=step) {
            width++;
            if (step===1 && q%w===w-1 || step===-1 && q%w===0) break;
          }
          if (worst===undefined || Math.abs(width-2)>Math.abs(worst-2)) worst=width;
          widths++;
        }
      }
      if (!widths || !paletteIndices.length) throw new Error("missing B08 contour or band interior");
      if (pending) {
        if ((pending.selectedId>=0)!==(markerPixels>0)) throw new Error("missing B08 reference selection");
        if (visible) { selections.push({...pending,visibleFrame:frame}); pending=undefined; }
      }
      // Retain one frame only. Earlier frames contribute their exact mismatch counts.
      if (last) {
        for(let i=0;i<last.paletteIndices.length;i++) wrong+=Number(last.paletteIndices[i]!==last.targetPaletteIndices[i]);
        for(let i=0;i<last.hudPixels.length;i++) graded+=Number(last.hudPixels[i]!==last.targetHudPixels[i]);
      }
      last={paletteIndices,targetPaletteIndices,hudPixels,targetHudPixels};
    },
    finish() {
      if (next!==240) throw new Error("incomplete B08 sequence");
      const gates=measureGates({...last,recipe:seq.recipe,selections,contourWidths:[worst]});
      gates.wrongPaletteIndices+=wrong;
      gates.gradedHudPixels+=graded;
      return gates;
    }
  };
}
