import { lifecycle, makeAura, makeComparator, mountAura, numeric, panels, radians, reference, shot, stepAura } from "../B01/studio.mjs";

export const fixture = {
  id: "B02", masks: ["rgb-edge", "absorption-ramp", "metal-anisotropy", "inner-wall"],
  assets: [], license: "CC0-1.0 original procedural calibration geometry",
  variations: [1,3].flatMap(rays => [0,2,8].flatMap(thicknessMm => [1,1.5,2.4].map(ior => ({ rays, thicknessMm, ior })))),
  sphereControls: ["physical","studioGlass","glass"].flatMap(kind =>
    [[0,0],[1,0],[1,8]].map(([transmission,dispersion]) => ({ kind, transmission, dispersion, sphere: true })))
};

const centers = [[-0.123,0.047,0.045], [0,0.053,-0.015], [0.124,0.1,-0.05]];
const attenuation = [0xd9, 0xa3, 0x6e].map(byte => ((byte / 255 + 0.055) / 1.055) ** 2.4);
const distance = 0.02;
export function sampleFrame(index, options = {}) {
  const { absorptionPass = "primary" } = options;
  if (!["primary", "clear"].includes(absorptionPass)) throw new Error("invalid absorption capture pass");
  const sphere = options.sphere === true;
  const angle = radians(90 * index / 239);
  const camera = sphere ? { position: [0,0,4], target: [0,0,0], fov: 38 }
    : { position: [0.7*Math.sin(angle),0.14,0.7*Math.cos(angle)], target: [0,0.095,0], fov: 28 };
  const base = shot(index, options, camera);
  if (sphere) {
    const { kind = "physical", transmission = 1, dispersion = 8 } = options;
    if (!fixture.sphereControls.some(s => s.kind === kind && s.transmission === transmission && s.dispersion === dispersion))
      throw new Error("unknown published sphere control");
    return { ...base, sphere, absorptionPass, kind, ambient: 1, panels: [], background: "#363951", transmission, dispersion, thickness: 1.2, ior: 1.5 };
  }
  const { rays = 3, thicknessMm = 8, ior = 1.5 } = options;
  if (!fixture.variations.some(v => v.rays === rays && v.thicknessMm === thicknessMm && v.ior === ior))
    throw new Error("unknown optical sweep");
  const rack = 2 * index / 239, segment = Math.min(1, Math.floor(rack));
  const subject = centers[segment].map((x,k) => x + (centers[segment+1][k]-x)*(rack-segment));
  const delta = base.camera.position.map((x,k) => x - subject[k]);
  const focusDistance = Math.hypot(...delta);
  return { ...base, sphere, absorptionPass, kind: "physical", ambient: 0, panels: panels(), background: "#777777",
    ior, thickness: thicknessMm / 1000, transmission: base.recipe === "isolation" ? 0 : 1, dispersion: rays === 3 ? 8 : 0,
    dof: { focusDistance, fStop: 2.2, focalLength: 50, maxBlur: 0.012 } };
}

// Revolve the exact same ordered cross section for both engines. The inner wall turns
// back toward the base and the hard profile changes retain separate normals.
export function surface(profile, segments, faceted = false) {
  const positions = [], normals = [], uvs = [], indices = [];
  const step = Math.PI * 2 / segments;
  for (let i = 1; i < profile.length; i++) {
    const [r0,h0] = profile[i-1], [r1,h1] = profile[i];
    const length = Math.hypot(r1-r0,h1-h0);
    for (let j = 0; j < segments; j++) {
      const start = positions.length / 3;
      for (const [r,h,v] of [[r0,h0,i-1],[r1,h1,i]]) {
        for (const u of [j,j+1]) {
          const a = u * step, b = faceted ? (j + 0.5)*step : a;
          positions.push(r*Math.sin(a),h,r*Math.cos(a));
          normals.push((h1-h0)*Math.sin(b)/length,(r0-r1)/length,(h1-h0)*Math.cos(b)/length);
          uvs.push(u/segments,v/(profile.length-1));
        }
      }
      if (r0 > 0) indices.push(start,start+1,start+2);
      if (r1 > 0) indices.push(start+2,start+1,start+3);
    }
  }
  return { positions, normals, uvs, indices };
}

export function objects(frame) {
  const stripes = frame.sphere ? 8 : 44;
  const step = frame.sphere ? 0.35 : 0.012;
  const objects = [];
  for (let i = -stripes; i <= stripes; i++) objects.push({
    name: "line" + (i+stripes), type: "box", position: [i*step,frame.sphere ? 0 : 0.1,frame.sphere ? -1.3 : -0.35],
    size: [step,frame.sphere ? 4 : 0.6,frame.sphere ? 0.04 : 0.001], props: { color: i%2 ? "#fcfcfc" : "#102545" }, kind: "basic"
  });
  const glass = { color: "#ffffff", roughness: 0.09, ior: frame.ior, transmission: frame.transmission,
    thickness: frame.thickness, dispersion: frame.dispersion };
  if (frame.sphere) {
    objects.push({ name: "test", type: "sphere", size: 2, position: [0,0,0], props: glass, kind: frame.kind });
    return objects;
  }
  objects.push({
    name: "gem", position: centers[0], kind: "physical", props: glass,
    geometry: surface([[0,-0.047],[0.05,0.011],[0.05,0.013],[0.028,0.032],[0,0.032]], 16, true)
  }, {
    name: "ring", position: centers[1], rotation: [Math.PI / 2,0,0], kind: "physical",
    props: { color: "#dfb17b", metallic: 1, roughness: 0.29, anisotropy: 0.86, anisotropyRotation: Math.PI / 2 },
    geometry: surface([[0.042,-0.009],[0.05,-0.009],[0.053,-0.006],[0.053,0.006],[0.05,0.009],[0.042,0.009],[0.042,-0.009]], 96)
  }, {
    name: "vessel", position: centers[2], kind: "physical",
    props: { ...glass, attenuationColor: frame.absorptionPass === "clear" ? "#ffffff" : "#d9a36e", attenuationDistance: distance, doubleSided: true },
    geometry: surface([[0,-0.1],[0.053,-0.1],[0.053,0.1],[0.045,0.1],[0.045,-0.09],[0,-0.09]], 96)
  });
  return objects;
}

// Keep the timing workload intact. Visual captures partition the indexed
// vessel at the existing profile seams, preserving triangle order, UVs and
// normals. Only the two vertical walls have mask IDs. In particular the rim
// must not stand in for the inner wall when the camera is below the lip.
export function projectedObjects(frame, options) {
  const pieces = objects(frame);
  const objectIds = new Map(pieces.map(piece => [piece.name, 0]));
  objectIds.set(frame.sphere ? "test" : "gem", 1);
  if (frame.sphere) return { pieces, objectIds, unsupportedMasks: fixture.masks.slice(1) };
  objectIds.set("ring", 3);
  if (!options.requestTargets && options.captureMasks !== true) {
    return { pieces, objectIds, unsupportedMasks: ["absorption-ramp", "inner-wall"] };
  }
  const vessel = pieces.pop();
  const { positions, normals, uvs, indices } = vessel.geometry;
  const vertices = 96 * 4;
  let offset = 0;
  for (const [i, name] of ["vesselBase", "vessel", "vesselRim", "inner", "vesselBottom"].entries()) {
    const start = i * vertices, end = start + vertices;
    const first = offset;
    while (offset < indices.length && indices[offset] < end) offset++;
    const geometry = {
      positions: positions.slice(3 * start, 3 * end), normals: normals.slice(3 * start, 3 * end),
      uvs: uvs.slice(2 * start, 2 * end), indices: indices.slice(first, offset).map(index => index - start)
    };
    pieces.push({ ...vessel, name, geometry });
    objectIds.set(name, name === "vessel" ? 2 : name === "inner" ? 4 : 0);
  }
  return { pieces, objectIds, unsupportedMasks: [] };
}

export function buildAura(options, frame, { pieces } = projectedObjects(frame, options)) {
  const A = options.aura;
  const world = makeAura(options, frame);
  for (const object of pieces) {
    const spec = { name: object.name, position: object.position, material: A.material[object.kind](object.props) };
    if (object.rotation) spec.rotation = object.rotation;
    const node = object.geometry ? A.geometry.custom(A.geometry.define(object.geometry), spec)
      : A.primitives[object.type]({ ...spec, size: object.size });
    world.add(options.requestTargets || options.captureMasks ? node.runtime({ id: object.name }) : node);
  }
  if (frame.dof) world.add(A.effects.depthOfField(frame.dof));
  return world;
}

export async function loadAura(options) {
  const first = sampleFrame(0, options);
  const projection = projectedObjects(first, options);
  const app = await mountAura(options, first, buildAura(options, first, projection));
  return lifecycle(options, sampleFrame, frame => {
    if (frame.dof) app.post.setEffect("depthOfField", frame.dof);
    stepAura(app, frame, options, projection.objectIds);
  }, () => app.dispose(), () => ({ app, unsupportedMasks: projection.unsupportedMasks, absorptionPass: first.absorptionPass }));
}

export async function loadComparator(options) {
  const T = options.three, first = sampleFrame(0, options);
  const ctx = makeComparator(options, first);
  let composer, bokeh, output;
  const dispose = () => { bokeh?.dispose(); output?.dispose(); composer?.dispose(); ctx.dispose(); };
  try {
    const { pieces, objectIds, unsupportedMasks } = projectedObjects(first, options);
    for (const object of pieces) {
      let geometry;
      if (object.geometry) {
        geometry = new T.BufferGeometry();
        geometry.setAttribute("position", new T.Float32BufferAttribute(object.geometry.positions, 3));
        geometry.setAttribute("normal", new T.Float32BufferAttribute(object.geometry.normals, 3));
        geometry.setAttribute("uv", new T.Float32BufferAttribute(object.geometry.uvs, 2));
        geometry.setIndex(object.geometry.indices);
      } else if (object.type === "box") geometry = new T.BoxGeometry(...object.size);
      else geometry = new T.SphereGeometry(object.size / 2, 64, 32);
      const { doubleSided, metallic = 0, ...props } = object.props;
      const mat = object.kind === "basic" ? new T.MeshBasicMaterial(props) :
        new T.MeshPhysicalMaterial({ ...props, metalness: metallic, side: doubleSided ? T.DoubleSide : T.FrontSide });
      const node = new T.Mesh(geometry, mat);
      node.name = object.name;
      node.userData.maskId = objectIds.get(object.name);
      node.position.fromArray(object.position);
      if (object.rotation) node.rotation.set(...object.rotation);
      ctx.scene.add(node);
    }
    if (first.dof) {
      composer = new options.EffectComposer(ctx.renderer);
      bokeh = new options.BokehPass(ctx.scene, ctx.camera, { focus: first.dof.focusDistance,
        aperture: 0.05 / first.dof.fStop, maxblur: first.dof.maxBlur });
      output = new options.OutputPass();
      composer.addPass(new options.RenderPass(ctx.scene,ctx.camera));
      composer.addPass(bokeh);
      composer.addPass(output);
    }
    return lifecycle(options, sampleFrame, frame => {
      ctx.pose(frame);
      if (composer) {
        if (frame.index === 0 || (frame.resized && frame.index === 180)) composer.setSize(frame.width, frame.height);
        bokeh.uniforms.focus.value = frame.dof.focusDistance;
        composer.render(1/60);
      } else ctx.renderer.render(ctx.scene,ctx.camera);
    }, dispose, () => ({ ...ctx, composer, output, unsupportedMasks, absorptionPass: first.absorptionPass }));
  } catch (error) { dispose(); throw error; }
}

// Independent parallel-slab oracle. Snell angles and Beer path lengths are
// evaluated in meters. A nonzero derivative of the lateral intercept is the
// expected ordering of the wavelength edges, independent of either renderer.
export function slab(frame, incidenceDeg = 35) {
  if (!Number.isFinite(incidenceDeg) || Math.abs(incidenceDeg) >= 90) throw new RangeError("invalid incidence");
  const incidence = radians(incidenceDeg);
  const spread = (frame.ior - 1) * 0.025 * frame.dispersion;
  return [-1,0,1].map((channel, i) => {
    const ior = frame.ior + channel * spread;
    const refracted = Math.asin(Math.sin(incidence) / ior);
    const path = frame.thickness / Math.cos(refracted);
    return { ior, path, lateral: frame.thickness * (Math.tan(incidence) - Math.tan(refracted)),
      attenuation: frame.sphere || frame.absorptionPass === "clear" ? 1 : attenuation[i] ** (path / distance) };
  });
}

export function optics(frame) {
  return {
    transmittance: frame.sphere || frame.absorptionPass === "clear" ? [1,1,1] : attenuation.map(value => value ** (frame.thickness / distance)),
    obliqueSlab: slab(frame),
    normalReflectance: ((frame.ior-1)/(frame.ior+1))**2,
    stripePeriod: frame.sphere ? 0.7 : 0.024,
    focus: frame.dof?.focusDistance
  };
}
export const loadReference = async (options = {}) => reference(options, sampleFrame, optics);

// Input is a display-luma interior scan, RGB edge centroids and linear
// channel ratios measured with/without attenuation in otherwise identical frames.
export function measureGates({ stripeLuma, fringePx, expectedFringePx, transmittance, expectedTransmittance, mounts }) {
  numeric(stripeLuma, "stripe samples", 3);
  if (!Array.isArray(mounts) || !mounts.length || mounts.some(ok => typeof ok !== "boolean")) throw new Error("missing mount observations");
  const worst = (a,b,difference) => {
    numeric(a, "optical samples", 3);
    numeric(b, "optical reference", 3);
    if (a.length !== b.length) throw new Error("mismatched samples");
    return a.reduce((value,x,i) => Math.max(value,difference(x,b[i])),0);
  };
  const range = Math.max(...stripeLuma) - Math.min(...stripeLuma);
  const mid = Math.min(...stripeLuma) + range / 2;
  let stripeTransitions = 0, prior;
  for (const value of stripeLuma) {
    if (range < 0.05 || Math.abs(value-mid) < range * 0.1) continue;
    const bright = value >= mid;
    if (prior !== undefined && prior !== bright) stripeTransitions++;
    prior = bright;
  }
  return {
    stripeTransitions, fringeErrorPx: worst(fringePx, expectedFringePx, (x,y) => Math.abs(x-y)),
    absorptionError: worst(transmittance, expectedTransmittance, (x,y) => {
      if (y === 0) throw new Error("expected positive transmittance");
      return Math.abs(x/y-1);
    }),
    failedMounts: mounts.filter(ok => !ok).length
  };
}
