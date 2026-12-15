import { expect, it } from "vitest";
import { rectQuadratureAxis } from "../../../packages/rendering/src/lighting/RectIntegration";

function uniform(half: number, count: number): [number,number][] {
  const step = 2 * half / count;
  return Array.from({ length: count }, (_, i) => [(i + 0.5) * step - half, step]);
}

// Receiver at the origin, N=+Z. Slide the panel across the specular axis.
// Integrate unit-Fresnel GGX with height-correlated Smith masking.
function integrate(roughness: number, angle: number, slide: number, dense: boolean) {
  const nv = Math.cos(angle), vx = Math.sin(angle);
  const z = 1.5, cx = slide - z * vx / nv;
  const alpha = roughness * roughness, a2 = alpha * alpha;
  const scale = z * Math.min(1, 2 * alpha * Math.max(0.08, nv));
  const xs = dense ? uniform(1, 384) : rectQuadratureAxis(1, -slide, scale);
  const ys = dense ? uniform(0.4, 160) : rectQuadratureAxis(0.4, 0, scale);
  let energy = 0;
  for (const [x,wx] of xs) for (const [y,wy] of ys) {
    const d2 = (x+cx)**2 + y*y + z*z;
    const inv = 1/Math.sqrt(d2), nl = z*inv;
    const nh2 = (nl+nv)**2 / (2 + 2*(vx*(x+cx)*inv + nv*nl));
    const D = a2 / (Math.PI * (1 + (a2-1)*nh2)**2);
    const G = 0.5 / (nl*Math.sqrt(a2+(1-a2)*nv*nv) + nv*Math.sqrt(a2+(1-a2)*nl*nl));
    energy += wx * wy * nl * nl * D * G / d2;
  }
  return energy;
}

it.each([0.08, 0.24, 0.65])("tracks dense rectangular GGX energy at roughness %f", roughness => {
  for (const degrees of [0, 45, 75, 85]) {
    const angle = degrees * Math.PI / 180;
    for (const slide of [-1.2,-0.9,-0.5,0,0.5,0.9,1.2]) {
      const reference = integrate(roughness, angle, slide, true);
      const energy = integrate(roughness, angle, slide, false);
      expect(Math.abs(energy/reference - 1), `${degrees} degrees, offset ${slide}`).toBeLessThan(0.05);
    }
  }
});
