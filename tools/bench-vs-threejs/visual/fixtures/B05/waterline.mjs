// A fixed, flat, untextured staff crossing the entire envelope of the waves.
// ID 3 is the receiver, never an estimate of the water shader's coverage.
const x = -0.31, z = -0.5, r = 0.12;
export function staff() {
  return { name: "waterline-staff", kind: "surface", mask: "waterline", color: "#e6e6e6",
    position: [x, 0, z], geometry: {
      positions: [-r,-0.55,0, r,-0.55,0, r,0.55,0, -r,0.55,0],
      normals: [0,0,1, 0,0,1, 0,0,1, 0,0,1], uvs: [0,0, 1,0, 1,1, 0,1], indices: [0,1,2, 0,2,3]
    } };
}

export function staffColumns({ camera, width, height }) {
  const [ex,ey,ez] = camera.position;
  const [dx,dy,dz] = camera.target.map((v,i) => v - camera.position[i]);
  const yaw = Math.atan2(dx,-dz), pitch = Math.atan2(dy,Math.hypot(dx,dz));
  const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const focal = height / (2 * Math.tan(camera.fov * Math.PI / 360));
  // Pixel rows are top-down. Project nominal points only to choose columns.
  // Reconstruct actual world positions from *observed* pixel boundaries.
  return [-0.05,0,0.05].map(offset => {
    const px = x + offset - ex;
    const depth = (s*px + c*(ez-z))*cp - ey*sp;
    const col = Math.floor(width/2 + focal * (c*px - s*(ez-z))/depth);
    const u = (col + 0.5 - width/2)/focal;
    const at = row => {
      const v = (height/2 - row)/focal;
      const forward = cp - sp*v;
      const scale = (ez-z)/(c*forward - s*u);
      return [ex + scale*(s*forward + c*u), ey + scale*(sp + cp*v), z];
    };
    const rowAt = y => {
      const h = y-ey;
      return height/2 - focal * (h*(c*cp - s*u)/(ez-z) - sp) /
        (cp + h*c*sp/(ez-z));
    };
    return { col, at, rowAt };
  });
}

// Locate the strongest discontinuity in linear RGB along each staff column.
// An opaque water draw can hide part of the ID, but an ID transition alone
// never qualifies as a radiance edge. Reject missing and featureless samples.
export function readStaff(state, { index, width, height, ids, radiance, origin }, maskId) {
  const channels = radiance?.length / (width * height);
  if (state.index !== index || state.width !== width || state.height !== height ||
      !(ids instanceof Uint32Array) || ids.length !== width*height ||
      !(radiance instanceof Float32Array) || (channels !== 3 && channels !== 4) ||
      !["top-left","bottom-left"].includes(origin)) throw new Error("Invalid B05 waterline attachments");
  const columns = staffColumns(state);
  if (new Set(columns.map(c => c.col)).size !== 3) throw new Error("Insufficient waterline resolution");
  return columns.map(({ col, at, rowAt }) => {
    const first = Math.ceil(rowAt(0.31)), last = Math.floor(rowAt(-0.31));
    if (col < 0 || col >= width || first <= 0 || last >= height || last <= first) {
      throw new Error("Clipped waterline scan");
    }
    const pixel = y => (origin === "top-left" ? y : height - y - 1)*width + col;
    let edge, best = 0;
    for (let row = first; row <= last; row++) {
      const a = pixel(row-1), b = pixel(row);
      if (ids[a] !== maskId && ids[b] !== maskId) continue;
      let contrast = 0;
      for (let k = 0; k < 3; k++) contrast += (radiance[channels*a+k] - radiance[channels*b+k])**2;
      if (!Number.isFinite(contrast)) throw new Error("Nonfinite waterline radiance");
      if (contrast > best) { best = contrast; edge = row; }
    }
    if (!edge) throw new Error("Missing waterline contrast or receiver");
    const position = at(edge);
    if (Math.abs(position[0]-x) >= r) throw new Error("Waterline outside receiver");
    return { col, row: edge, position, contrast: Math.sqrt(best) };
  });
}
