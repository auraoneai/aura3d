/** Linear radiance, in +X -X +Y -Y +Z -Z order. Negative axes use complementary colours. */
const panels = [[2,0,0],[0,2,2],[0,2,0],[2,0,2],[0,0,2],[2,2,0]] as const;
const glyphs = [
  [17,10,4,10,17], [17,10,4,4,4], [31,2,4,8,31]
] as const;
const references = [0.04, 0.18, 0.5, 1];

/** Project onto the dominant wall. Local +u points right when looking out from the origin. */
export function debugPanel(x: number, y: number, z: number): readonly number[] {
  const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  const axis = Math.abs(x) === m ? 0 : Math.abs(y) === m ? 1 : 2;
  const positive = (axis === 0 ? x : axis === 1 ? y : z) > 0;
  const sign = positive ? 1 : -1;
  const u = (axis === 0 ? sign*z : axis === 1 ? x : -sign*x) / m;
  const v = (axis === 1 ? sign*z : y) / m;
  if (Math.max(Math.abs(u), Math.abs(v)) > 0.93) return [0.02,0.02,0.02];
  const row = Math.floor((0.8-v)*10);
  const col = Math.floor((u+0.55)*10);
  if (row >= 0 && row < 5 && col >= 0 && col < 11) {
    const ink = col < 5 ? row === 2 || (positive && col === 2)
      : col >= 6 && (glyphs[axis]![row]! & (1 << (10-col))) !== 0;
    return ink ? [4,4,4] : [0,0,0];
  }
  if (v < -0.43 && v > -0.78 && Math.abs(u) < 0.8) {
    const shade = references[Math.floor((u+0.8)*2.5)]!;
    return [shade,shade,shade];
  }
  return panels[2*axis + (positive ? 0 : 1)]!;
}

export function debugEnvironmentTexture() {
  const width = 512, height = width/2;
  const data = new Float32Array(width*height*4);
  for (let j=0; j<height; j++) {
    const theta = Math.PI*(j+0.5)/height;
    for (let i=0; i<width; i++) {
      const phi = 2*Math.PI*((i+0.5)/width-0.5);
      const k = 4*(j*width+i);
      data.set(debugPanel(Math.sin(theta)*Math.cos(phi), Math.cos(theta), Math.sin(theta)*Math.sin(phi)), k);
      data[k+3] = 1;
    }
  }
  return { width, height, data };
}
