// All captures must be resolved linear RGB, row zero at the top. A control
// may alter illumination only. Geometry or camera changes invalidate the pair.
function validate(state, capture, mode) {
  const { index, width, height } = state;
  if (!capture || capture.waterIsolation !== mode || capture.index !== index ||
      capture.width !== width || capture.height !== height ||
      !(capture.ids instanceof Uint32Array) || capture.ids.length !== width*height ||
      !(capture.radiance instanceof Float32Array) || capture.radiance.length !== 3*width*height ||
      (capture.origin !== undefined && capture.origin !== "top-left") ||
      (capture.camera !== undefined && JSON.stringify(capture.camera) !== JSON.stringify(state.camera))) {
    throw new Error("Mismatched B05 isolation frame " + mode);
  }
}

export function measureWaterEffects(state, full, noShore, noCaustics) {
  const { width, height, index } = state;
  if (![width,height].every(value => Number.isSafeInteger(value) && value > 0) ||
      !Number.isInteger(index) || index < 0 || index >= 240) throw new Error("Invalid B05 frame dimensions or index");
  validate(state, full, "full");
  validate(state, noShore, "no-shore");
  validate(state, noCaustics, "no-caustics");
  const ids = full.ids.slice();
  let shorePixels = 0, causticPixels = 0, causticEnergy = 0, mx = 0, my = 0;
  const weights = [0.2126,0.7152,0.0722];
  for (let p = 0; p < ids.length; p++) {
    if (ids[p] !== noShore.ids[p] || ids[p] !== noCaustics.ids[p] || ![0,2,3,5].includes(ids[p])) {
      throw new Error("B05 isolation altered geometry or supplied derived IDs");
    }
    let foam = 0, light = 0, signal = 1;
    for (let c = 0; c < 3; c++) {
      const i = p*3+c;
      const on = full.radiance[i], dry = noShore.radiance[i], dark = noCaustics.radiance[i];
      if (!Number.isFinite(on) || !Number.isFinite(dry) || !Number.isFinite(dark)) throw new Error("Nonfinite B05 contribution");
      signal = Math.max(signal, Math.abs(on), Math.abs(dry), Math.abs(dark));
      // Foam can brighten or darken the reflected surface. Concentration
      // measures only focused excess flux, not darkening or lost light.
      foam += weights[c] * Math.abs(on - dry);
      light += weights[c] * (on - dark);
    }
    const noise = 1e-6*signal;
    if (foam > noise) shorePixels++;
    if (light > noise) {
      causticPixels++;
      causticEnergy += light;
      mx += (p%width + 0.5)*light;
      my += (Math.floor(p/width) + 0.5)*light;
    }
    // Do not overwrite independent receiver, buoy or waterline evidence.
    // Overlapping contributions both enter the measurements above.
    if (ids[p] === 0) {
      if (foam > noise && foam >= light) ids[p] = 1;
      else if (light > noise) ids[p] = 4;
    }
  }
  const centroidPx = causticEnergy > 0 ? [mx/causticEnergy, my/causticEnergy] : null;
  return { ids, index, shorePixels, causticPixels, causticEnergy, centroidPx };
}

export function assertWaterSequence(rows) {
  if (rows?.length !== 240) throw new Error("Expected 240 B05 effect observations");
  let shore = 0, caustics = 0;
  for (const [index, row] of rows.entries()) {
    if (row?.index !== index || ![row.shorePixels, row.causticPixels].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !Number.isFinite(row.causticEnergy) || row.causticEnergy < 0 ||
        (row.causticPixels ? !(row.causticEnergy > 0 && Array.isArray(row.centroidPx) && row.centroidPx.length === 2 &&
          row.centroidPx.every(v => Number.isFinite(v) && v >= 0)) : row.causticEnergy !== 0 || row.centroidPx !== null)) {
      throw new Error("Invalid B05 effect observation at " + index);
    }
    shore += row.shorePixels;
    caustics += row.causticPixels;
  }
  if (!shore || !caustics) throw new Error("Missing observed B05 shore foam or caustics");
}
