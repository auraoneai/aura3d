// B04 has a fixed lateral track and a planar receiver y = -slope * z.
// Only the submitted camera and sun fits determine which pixels cross a
// split. Never reconstruct "auto" cascades from the authored light options.
export function submittedCascades(app) {
  const diagnostics = app.diagnostics();
  const submissionFrameId = diagnostics.renderer?.shadows?.observed?.submissionFrameId;
  const rows = app.lighting?.diagnostics().shadows ?? diagnostics.lighting?.shadows;
  const sun = rows?.find(row => row.light === "sun");
  const fits = sun?.cascadeFrame?.fits;
  if (!Number.isSafeInteger(submissionFrameId) || submissionFrameId < 1 ||
      !sun?.sampled || !Array.isArray(fits) || fits.length < 2 || fits.length > 4 ||
      sun.resolvedCascadeCount !== fits.length || sun.skippedCascades?.length) {
    throw new Error("B04 needs submitted, sampled sun cascades");
  }
  return { submissionFrameId, camera: sun.cascadeFrame.camera, fits };
}

function validateCamera(state, camera) {
  const m = camera?.viewProjectionMatrix;
  if (m?.length !== 16 || !Array.from(m).every(Number.isFinite) || !(camera.far > camera.near && camera.near > 0)) {
    throw new Error("Invalid B04 split camera");
  }
  const { position: [x,y,z], target, fov } = state.camera;
  const dy = target[1]-y, dz = target[2]-z, d = Math.hypot(dy,dz);
  const focal = 1 / Math.tan(fov * Math.PI / 360);
  const scale = focal * state.height / state.width;
  const sin = dy/d, cos = -dz/d;
  // The camera fitter uses standard (unreversed) clip coordinates. The z
  // clip convention does not affect the x,y,w rows used for the projection.
  const expected = [scale,0,0,0, 0,focal*cos,0,sin, 0,focal*sin,0,-cos,
    -x*scale,-focal*(cos*y+sin*z),0,cos*z-sin*y];
  if (target[0] !== x || !(cos > 0) || !expected.every((value,i) =>
    i%4 === 2 || Math.abs(m[i]-value) <= 1e-5*Math.max(1,Math.abs(value)))) {
    throw new Error("B04 shadow camera does not match the submitted track");
  }
  return m;
}

export function projectBoundaries(state, metadata, { slope, halfExtent }) {
  const m = validateCamera(state, metadata.camera);
  const { width, height } = state;
  const { fits } = metadata;
  if (!Array.isArray(fits) || fits.length < 2 || fits.length > 4) throw new Error("Missing B04 cascade splits");
  let previous = metadata.camera.near;
  for (const [i, fit] of fits.entries()) {
    if (fit.index !== i || fit.splitNear !== previous || !(fit.splitFar > previous &&
        fit.splitFar <= metadata.camera.far) || !Number.isFinite(fit.splitFar)) throw new Error("Invalid B04 cascade split order");
    previous = fit.splitFar;
  }
  return fits.slice(0,-1).map(({ index, splitFar, blendStart }) => {
    // Perspective clip W equals linear view depth. Intersect the split
    // plane with the hill, then project its line into top-left pixel space.
    const z = (splitFar-m[15])/(m[11]-slope*m[7]);
    const yClip = z*(m[9]-slope*m[5])+m[13];
    const boundary = height/2*(1-yClip/splitFar);
    const row = Math.ceil(boundary-0.5);
    const ndc = 1-2*(row+0.5)/height;
    const receiverZ = (m[13]-ndc*m[15])/(ndc*(m[11]-slope*m[7])-(m[9]-slope*m[5]));
    const depth = receiverZ*(m[11]-slope*m[7])+m[15];
    if (!(z >= -halfExtent && z <= halfExtent && row >= 0 && row < height &&
          blendStart >= fits[index].splitNear && blendStart < splitFar &&
          depth >= blendStart && depth <= splitFar+1e-7)) {
      throw new Error("B04 cascade boundary has no overlapping receiver row");
    }
    const pixelX = x => width/2*(1+(m[0]*x + m[12])/depth);
    return { index, splitFar, blendStart, boundary, row,
      left: Math.max(0,Math.ceil(pixelX(-halfExtent)-0.5)),
      right: Math.min(width-1,Math.floor(pixelX(halfExtent)-0.5)) };
  });
}

// Read two filtered visibility fields at the SAME receiver pixels in the
// physical overlap of adjacent cascades, before the renderer blends them.
// Color/luminance is not a shadow measurement: fog and albedo affect it.
export function measureCascades(state, metadata, fixture, ids, readback) {
  const { width, height } = state;
  const { planes, submissionFrameId, frame } = readback;
  const id = fixture.masks.indexOf("cascade-boundaries")+1;
  if (!id || !(ids instanceof Uint32Array) || ids.length !== width*height ||
      frame !== state || !Number.isSafeInteger(submissionFrameId) || submissionFrameId < 1 ||
      submissionFrameId !== metadata.submissionFrameId || readback.origin !== "top-left" ||
      !Array.isArray(planes) || planes.length !== metadata.fits.length ||
      planes.some((p,i) => p.index !== i || !(p.visibility instanceof Float32Array) ||
        p.visibility.length !== width*height || p.visibility.buffer === ids.buffer) ||
      new Set(planes.map(p => p.visibility.buffer)).size !== planes.length) {
    throw new Error("Invalid B04 cascade visibility readback");
  }
  const bands = projectBoundaries(state, metadata, fixture);
  const mask = ids.slice();
  for (let i=0; i<mask.length; i++) if (mask[i] === id) mask[i] = 0;
  const cascadeEdges = [];
  for (const { index, row, left, right } of bands) {
    const near = planes[index].visibility, far = planes[index+1].visibility;
    let samples = 0;
    for (let x=left; x<=right; x++) {
      if (ids[row*width+x] !== id) continue;
      const a = [], b = [];
      // Never pair a shadow through an intervening tree or blade.
      for (; x<=right && ids[row*width+x] === id; x++) {
        const pixel = row*width+x;
        mask[pixel] = id;
        for (const [plane, edges] of [[near,a],[far,b]]) {
          const v = plane[pixel];
          if (!(v >= 0 && v <= 1)) throw new Error("Invalid B04 visibility");
          if (x === left || ids[pixel-1] !== id) continue;
          const u = plane[pixel-1];
          if ((u < 0.5) !== (v < 0.5)) edges.push({ x: x-0.5+(0.5-u)/(v-u), rising: v > u });
        }
      }
      if (a.length !== b.length || a.some((e,i) => e.rising !== b[i].rising)) {
        throw new Error("Unmatched B04 cascade shadow edges");
      }
      a.forEach((edge,i) => cascadeEdges.push({ index, row, before: edge.x, after: b[i].x }));
      samples += a.length;
    }
    if (!samples) throw new Error("Missing B04 cascade shadow edges");
  }
  return { ids: mask, cascadeEdges, bands, submissionFrameId };
}
