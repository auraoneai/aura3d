import { clipToWorld, createGlyphSink } from "./helperGlyphs.js";
import type { AuraColor, AuraVec3 } from "./types.js";

export interface CascadeDebugFrame {
  readonly camera: {
    readonly viewProjectionMatrix: ArrayLike<number>;
    readonly near: number;
    readonly far: number;
    readonly depth?: { readonly mode: string; readonly clipRange?: string };
  };
  /** Use ShadowSystem.cascadeFits(). Individual shadow targets occupy the full [0,1] square. */
  readonly fits: readonly {
    readonly index: number;
    readonly drawViewProjection: ArrayLike<number>;
    readonly splitFar: number;
    /** View-space start of transition to the next fit, if the receiver blends. */
    readonly blendStart?: number;
    /** Optional normalized [x, y, width, height] for a shared atlas. */
    readonly atlas?: readonly [number, number, number, number];
  }[];
}

const corners = [[-1,-1],[1,-1],[1,1],[-1,1]] as const;
const colors = ["#00bcff","#4ddc78","#ecaa2c","#c884ff"] as const;

export function cascadeGlyph(frame?: CascadeDebugFrame) {
  const sink = createGlyphSink<AuraColor>();
  if (!frame?.fits.length) return sink;
  const {camera, fits} = frame;
  const {near,far,depth} = camera;
  if (!(near >= 0 && far > near && Number.isFinite(far))) throw new RangeError("Invalid cascade camera range");
  const at = clipToWorld(camera.viewProjectionMatrix);
  const low = depth?.clipRange === "zero-to-one" ? 0 : -1;
  const reversed = depth?.mode === "reversed";
  const rays = corners.map(([x,y]) => [at(x,y,reversed ? 1 : low), at(x,y,reversed ? low : 1)] as const);
  function slice(distance: number) {
    const t = (distance-near)/(far-near);
    return rays.map(([a,b]): AuraVec3 => [
      a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t
    ]);
  }
  function edge(a: AuraVec3,b: AuraVec3,color: AuraColor) {
    sink.positions.push(a,b);
    sink.colors.push(color,color);
  }
  function box(a: AuraVec3[], b: AuraVec3[], color: AuraColor) {
    for (let i=0; i<4; i++) {
      edge(a[i]!,a[(i+1)%4]!,color);
      edge(b[i]!,b[(i+1)%4]!,color);
      edge(a[i]!,b[i]!,color);
    }
  }
  let start = near;
  for (const fit of fits) {
    const color = colors[fit.index % colors.length]!;
    const world = clipToWorld(fit.drawViewProjection);
    const plane = (z: number) => corners.map(([x,y]) => world(x,y,z));
    box(plane(-1),plane(1),color);
    const end = slice(fit.splitFar);
    box(slice(start),end,color);
    if (fit.blendStart !== undefined && fit.blendStart < fit.splitFar)
      box(slice(Math.max(start,fit.blendStart)),end,"#ff5888");
    // Draw the atlas layout on the light's near face. The short tick marks UV origin.
    const [x,y,w,h] = fit.atlas ?? [0,0,1,1];
    const uv = (u:number,v:number) => world(2*(x+w*u)-1,2*(y+h*v)-1,-1);
    if (fit.atlas) {
      const tile = [uv(0,0),uv(1,0),uv(1,1),uv(0,1)];
      for (let i=0;i<4;i++) edge(tile[i]!,tile[(i+1)%4]!,"#ffffff");
    }
    edge(uv(0,0),uv(0.08,0.08),"#ffffff");
    start = fit.splitFar;
  }
  return sink;
}
