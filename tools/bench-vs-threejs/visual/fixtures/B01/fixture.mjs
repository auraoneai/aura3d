import { lifecycle, makeAura, makeComparator, mountAura, numeric, panels, radians, reference, shot, stepAura } from "./studio.mjs";

export const coupe = {
  // Frozen before the marketing canopy and clearcoat revision.
  path: "tools/bench-vs-threejs/visual/fixtures/B01/coupe.glb",
  source: "ed858dc0ded80173bd1c69b72855eabe48e132f2:marketing/public/models/vesper-gt/coupe.glb",
  sha256: "9358bab1416189ab937484fab7b9953cc625e202e19ff6a244c4f65714ae841f",
  license: "Original Vesper GT, Hunyuan commercial use per ed858dc0ded80173bd1c69b72855eabe48e132f2:marketing/public/models/vesper-gt/provenance.json",
  transform: "4.72 m +Z length scaled to 4.6 m, Y up, authored contact preserved"
};
export const slots = ["Oxblood | clearcoated gloss paint", "Wheel alloy | polished machined aluminum",
  "Trim | graphite composite", "Canopy | smoked laminated glass"];
export const fixture = {
  id: "B01", masks: ["hood-coat", "wheel-tangents", "trim", "glass"], assets: [coupe],
  roughness: [0.1, 0.35, 0.7], materialIds: slots, length: 4.6, scale: 4.6 / 4.72
};

export const hoodSlot = "Vesper hood | clearcoated gloss paint";

// Only the frozen visual asset reaches this partition. In the authored +Z
// frame the hood lies between the windscreen base and the nose. Restrict
// the patch to the upward-facing centre panel inside both wheel arches.
// Partition whole triangles, preserving winding, normals, UVs and textures.
export function segmentHood(source) {
  const src = new DataView(source);
  const jsonSize = src.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(source, 20, jsonSize)));
  const bin = 28 + jsonSize;
  const primitives = gltf.meshes[0].primitives;
  const paint = primitives.find(p => gltf.materials[p.material].name === slots[0]);
  const index = gltf.accessors[paint.indices];
  const position = gltf.accessors[paint.attributes.POSITION];
  const normal = gltf.accessors[paint.attributes.NORMAL];
  const vertices = gltf.bufferViews[position.bufferView];
  if (paint.mode !== 4 || index.componentType !== 5125 || index.count % 3 ||
      position.componentType !== 5126 || normal.componentType !== 5126 || normal.bufferView !== position.bufferView) {
    throw new Error("unexpected Vesper paint topology");
  }
  const indexOffset = gltf.bufferViews[index.bufferView].byteOffset + (index.byteOffset ?? 0);
  const indices = new Uint32Array(source, bin + indexOffset, index.count);
  const body = [], hood = [];
  for (let i = 0; i < indices.length; i += 3) {
    let x = 0, y = 0, z = 0, up = 0;
    for (let j = 0; j < 3; j++) {
      const vertex = bin + vertices.byteOffset + vertices.byteStride * indices[i + j];
      const pos = vertex + position.byteOffset;
      x += src.getFloat32(pos, true);
      y += src.getFloat32(pos + 4, true);
      z += src.getFloat32(pos + 8, true);
      up += src.getFloat32(vertex + normal.byteOffset + 4, true);
    }
    const onHood = Math.abs(x / 3) < 0.62 && y / 3 > 0.6 && z / 3 > 0.88 && z / 3 < 2.04 && up / 3 > 0.75;
    (onHood ? hood : body).push(indices[i], indices[i + 1], indices[i + 2]);
  }
  if (!hood.length || !body.length) throw new Error("empty Vesper paint partition");
  index.count = body.length;
  const hoodIndices = gltf.accessors.push({ ...index, count: hood.length,
    byteOffset: (index.byteOffset ?? 0) + body.length * 4 }) - 1;
  const material = gltf.materials.push({ ...gltf.materials[paint.material], name: hoodSlot }) - 1;
  primitives.splice(primitives.indexOf(paint) + 1, 0, { ...paint, material, indices: hoodIndices });

  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const padded = (json.length + 3) & ~3;
  const bytes = new Uint8Array(source.byteLength - jsonSize + padded);
  bytes.set(new Uint8Array(source, 0, 20));
  const header = new DataView(bytes.buffer);
  header.setUint32(8, bytes.length, true);
  header.setUint32(12, padded, true);
  bytes.set(json, 20);
  bytes.fill(32, 20 + json.length, 20 + padded);
  bytes.set(new Uint8Array(source, bin - 8), 20 + padded);
  const output = new Uint32Array(bytes.buffer, 28 + padded + indexOffset, indices.length);
  output.set(body);
  output.set(hood, body.length);
  return bytes.buffer;
}

export function carMasks(frame, segmented = false, mobilePass) {
  const objectIds = new Map([["coupe", 0], ["floor", 0]]);
  if (frame.mobile) {
    if (mobilePass === "lit" || mobilePass === "unshadowed") {
      // Raw IDs identify the floor receiver and the selectable trim in its
      // original and selected finishes. Only the paired capture can isolate
      // the shadow footprint or the DOM, see B10/composite.mjs.
      objectIds.set("floor", 3);
      objectIds.set("coupe#material:" + slots[2], 4);
      return { objectIds, unsupportedMasks: [] };
    }
    if (frame.selectedId === slots[2]) objectIds.set("coupe#material:" + slots[2], 4);
    return { objectIds, unsupportedMasks: ["safe-area-edges", "labels", "contact"] };
  }
  for (const [index, name] of slots.entries()) {
    objectIds.set("coupe#material:" + name, index === 0 ? 0 : index + 1);
  }
  if (segmented) objectIds.set("coupe#material:" + hoodSlot, 1);
  return { objectIds, unsupportedMasks: segmented ? [] : ["hood-coat"] };
}

export function sampleFrame(index, options = {}) {
  const { roughness = 0.35, coatPass = "primary" } = options;
  if (!["primary", "alternate"].includes(coatPass)) throw new Error("invalid coat capture pass");
  if (!fixture.roughness.includes(roughness)) throw new Error("unsupported B01 roughness");
  const base = shot(index, options, { position: [0, 1.4, 6], target: [0, 0.63, 0], fov: 34 });
  return {
    ...base, background: "#777777", ambient: 0, panels: panels(index < 120 ? 0 : Math.PI / 2),
    yaw: radians(120 * index / 239), paint: index < 60 ? "#98183e" : "#195ab4",
    roughness, coat: (base.recipe !== "isolation") !== (coatPass === "alternate"), trim: index >= 180, mobile: false
  };
}

function edits(frame, segmented = false) {
  const changes = [];
  if (!frame.mobile) changes.push({
    target: slots[0], color: frame.paint, colorMode: "replace", roughness: frame.roughness,
    clearcoat: frame.coat ? 1 : 0, clearcoatRoughness: frame.roughness
  });
  if (segmented) changes.push({ ...changes[0], target: hoodSlot });
  if (frame.trim) changes.push({ target: slots[2], color: "#d0b281", colorMode: "replace" });
  return changes;
}

export function carControl(frame) {
  return {
    scale: fixture.scale, length: 4.6, expectedMaterialNames: slots,
    editedSlots: edits(frame).map(change => change.target),
    // Closed-form Fresnel at normal incidence for the dielectric top layer.
    coatF0: frame.coat ? ((1.5 - 1) / (1.5 + 1)) ** 2 : 0
  };
}

async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

async function source(options, mobile, arm, segmented) {
  const url = mobile ? "/models/vesper-gt/coupe-mobile.glb" : options.assetUrl?.(coupe.path) ?? "/models/vesper-gt/coupe.glb";
  let sha256 = coupe.sha256;
  if (mobile) {
    const sidecar = await fetch(url + ".sha256");
    if (!sidecar.ok) throw new Error("prepare B10 before loading");
    sha256 = (await sidecar.text()).trim();
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("invalid mobile digest");
  }
  if (arm === "aura" && !segmented) return { url, sha256 };
  const response = await fetch(url);
  if (!response.ok) throw new Error("coupe HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  if (await digest(bytes) !== sha256) throw new Error("coupe identity mismatch");
  if (segmented) {
    const visual = segmentHood(bytes);
    const visualSha256 = await digest(visual);
    if (visualSha256 !== "41503116d7a65598ffaec1edf310285db45533322ac7ec6c1da1149214eadd46") {
      throw new Error("B01 hood partition identity mismatch");
    }
    return { bytes: visual, sha256, visualSha256 };
  }
  return { bytes, sha256 };
}

export async function loadCar(options, sample, arm) {
  const first = sample(0, options);
  const segmented = !first.mobile && (options.captureMasks === true || !!options.requestTargets);
  const { url, bytes, sha256, visualSha256 } = await source(options, first.mobile, arm, segmented);
  const required = segmented ? [...slots, hoodSlot] : slots;
  const stamped = frame => ({ ...frame, sha256, ...(segmented ? { visualSha256 } : {}) });
  const { aura: A, three: T } = options;
  const mobilePass = options.mobilePass;
  if (mobilePass !== undefined && (!first.mobile || !options.captureMasks ||
      !["lit", "unshadowed"].includes(mobilePass))) throw new Error("invalid mobile capture pass");
  const receiveShadow = mobilePass !== "unshadowed";
  let masks = carMasks(first, segmented, mobilePass);
  const context = ctx => ({ ...ctx, unsupportedMasks: masks.unsupportedMasks,
    ...(mobilePass ? { mobilePass } : {}),
    ...(options.coatPass ? { coatPass: options.coatPass } : {}),
    ...(first.mobile && options.measureDom ? { dom: options.measureDom() } : {}) });
  let previous = "";
  const changed = frame => {
    const key = [frame.paint, frame.trim, frame.roughness, frame.coat].join("/");
    if (key === previous) return false;
    previous = key;
    return true;
  };
  if (arm === "aura") {
    let app;
    const visualUrl = segmented ? URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" })) : undefined;
    const release = () => {
      try { app?.dispose(); } finally { if (visualUrl) URL.revokeObjectURL(visualUrl); }
    };
    try {
      const world = makeAura(options, first);
      const model = A.defineModelAssets({ coupe: { url: visualUrl ?? url, sha256: visualSha256 ?? sha256 } }, { license: coupe.license }).refs.coupe;
      world.add(A.model(model, { name: "coupe", scale: fixture.scale, castShadow: true, receiveShadow: true,
        materialOverrides: edits(first, segmented) }).runtime({ id: "coupe" }));
      const floor = A.primitives.plane({ name: "floor", size: [30, 1, 30], receiveShadow,
        material: A.material.pbr({ color: "#777777", roughness: 0.8, metallic: 0 }) });
      world.add(options.requestTargets || options.captureMasks ? floor.runtime({ id: "floor" }) : floor);
      if (first.mobile) world.add(A.lights.directional({ position: [3, 6, 2], intensity: 1.1,
        shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 4, depth: 20 } } }));
      app = await mountAura(options, first, world);
      const car = app.nodes.get("coupe");
      if (!car?.materials || required.some(name => !car.materials.materialNames().includes(name))) throw new Error("missing Vesper material slot");
      return lifecycle(options, sample, frame => {
        car.setRotation(0, frame.yaw, 0);
        if (changed(frame)) {
          car.materials.setMaterialOverrides(edits(frame, segmented));
          masks = carMasks(frame, segmented, mobilePass);
        }
        if (frame.panels.length) app.nodes.get("key").setPosition(...frame.panels[0].position);
        const submitted = stamped(frame);
        stepAura(app, submitted, options, masks.objectIds);
        return submitted;
      }, release, () => context({ app }));
    } catch (error) { release(); throw error; }
  }
  const ctx = makeComparator(options, first);
  try {
    const car = (await new options.GLTFLoader().parseAsync(bytes, "")).scene;
    ctx.scene.add(car);
    car.scale.multiplyScalar(fixture.scale);
    const materials = new Map();
    const bindMasks = () => car.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.material.userData.maskId = masks.objectIds.get("coupe#material:" + mesh.material.name) ?? 0;
    });
    car.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = true;
      materials.set(mesh.material.name, mesh.material);
    });
    if (required.some(name => !materials.has(name))) throw new Error("missing comparator material slot");
    const trim = materials.get(slots[2]).color.clone();
    const floor = new T.Mesh(new T.PlaneGeometry(30, 30), new T.MeshStandardMaterial({ color: "#777777", roughness: 0.8 }));
    floor.material.userData.maskId = masks.objectIds.get("floor");
    floor.receiveShadow = receiveShadow;
    floor.rotation.x = -Math.PI / 2;
    ctx.scene.add(floor);
    if (first.mobile) {
      ctx.renderer.shadowMap.enabled = true;
      ctx.renderer.shadowMap.type = T.PCFShadowMap;
      const sun = new T.DirectionalLight(0xffffff, 1.1);
      sun.position.set(3, 6, 2);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 20 });
      sun.shadow.camera.updateProjectionMatrix();
      ctx.scene.add(sun);
    }
    return lifecycle(options, sample, frame => {
      ctx.pose(frame);
      car.rotation.y = frame.yaw;
      if (changed(frame)) {
        masks = carMasks(frame, segmented, mobilePass);
        bindMasks();
        materials.get(slots[2]).color.copy(trim);
        for (const edit of edits(frame, segmented)) {
          const mat = materials.get(edit.target);
          mat.color.set(edit.color);
          if (edit.roughness !== undefined) {
            mat.roughness = edit.roughness;
            mat.clearcoat = edit.clearcoat;
            mat.clearcoatRoughness = edit.clearcoatRoughness;
            mat.needsUpdate = true;
          }
        }
      }
      ctx.renderer.render(ctx.scene, ctx.camera);
      return stamped(frame);
    }, () => ctx.dispose(), () => context(ctx));
  } catch (error) { ctx.dispose(); throw error; }
}

export const loadAura = options => loadCar(options, sampleFrame, "aura");
export const loadComparator = options => loadCar(options, sampleFrame, "three");
export const loadReference = async (options = {}) => reference(options, sampleFrame, carControl);

// Weights are linear highlight energy above the coat-off control along the hood scanline.
function moments(weights) {
  const energy = weights.reduce((sum, value) => sum + value, 0);
  if (!energy) throw new Error("empty coat highlight");
  const centroid = weights.reduce((sum, value, i) => sum + value * i, 0) / energy;
  const width = Math.sqrt(weights.reduce((sum, value, i) => sum + value * (i - centroid) ** 2, 0) / energy);
  return { centroid, width, energy };
}
export function measureGates({ highlight, referenceHighlight, beforeIds, afterIds }) {
  const a = moments(numeric(highlight, "highlight", 2));
  const r = moments(numeric(referenceHighlight, "reference highlight", 2));
  numeric(beforeIds, "excluded trim before");
  numeric(afterIds, "excluded trim after");
  if (beforeIds.length !== afterIds.length || highlight.length !== referenceHighlight.length) throw new Error("mismatched regions");
  return {
    centroidErrorPx: Math.abs(a.centroid - r.centroid), widthErrorPx: Math.abs(a.width - r.width),
    changedTrimIds: beforeIds.reduce((n, id, i) => n + Number(id !== afterIds[i]), 0),
    coatEnergyError: Math.abs(a.energy / r.energy - 1)
  };
}
