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

// The authored GLB has one paint primitive for the entire body. A hood-only
// region cannot be inferred from its material name. Leave that mask empty.
export function carMasks(frame) {
  const objectIds = new Map([["coupe", 0], ["floor", 0]]);
  if (frame.mobile) {
    if (frame.selectedId === slots[2]) objectIds.set("coupe#material:" + slots[2], 4);
    return { objectIds, unsupportedMasks: ["safe-area-edges", "labels", "contact"] };
  }
  for (const [index, name] of slots.entries()) {
    objectIds.set("coupe#material:" + name, index === 0 ? 0 : index + 1);
  }
  return { objectIds, unsupportedMasks: ["hood-coat"] };
}

export function sampleFrame(index, options = {}) {
  const { roughness = 0.35 } = options;
  if (!fixture.roughness.includes(roughness)) throw new Error("unsupported B01 roughness");
  const base = shot(index, options, { position: [0, 1.4, 6], target: [0, 0.63, 0], fov: 34 });
  return {
    ...base, background: "#777777", ambient: 0, panels: panels(index < 120 ? 0 : Math.PI / 2),
    yaw: radians(120 * index / 239), paint: index < 60 ? "#98183e" : "#195ab4",
    roughness, coat: base.recipe !== "isolation", trim: index >= 180, mobile: false
  };
}

function edits(frame) {
  const changes = [];
  if (!frame.mobile) changes.push({
    target: slots[0], color: frame.paint, colorMode: "replace", roughness: frame.roughness,
    clearcoat: frame.coat ? 1 : 0, clearcoatRoughness: frame.roughness
  });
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

async function source(options, mobile, arm) {
  const url = mobile ? "/models/vesper-gt/coupe-mobile.glb" : options.assetUrl?.(coupe.path) ?? "/models/vesper-gt/coupe.glb";
  let sha256 = coupe.sha256;
  if (mobile) {
    const sidecar = await fetch(url + ".sha256");
    if (!sidecar.ok) throw new Error("prepare B10 before loading");
    sha256 = (await sidecar.text()).trim();
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("invalid mobile digest");
  }
  if (arm === "aura") return { url, sha256 };
  const response = await fetch(url);
  if (!response.ok) throw new Error("coupe HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") !== sha256) throw new Error("coupe identity mismatch");
  return { bytes, sha256 };
}

export async function loadCar(options, sample, arm) {
  const first = sample(0, options);
  const { url, bytes, sha256 } = await source(options, first.mobile, arm);
  const { aura: A, three: T } = options;
  let masks = carMasks(first);
  const context = ctx => ({ ...ctx, unsupportedMasks: masks.unsupportedMasks,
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
    const release = () => app?.dispose();
    try {
      const world = makeAura(options, first);
      const model = A.defineModelAssets({ coupe: { url, sha256 } }, { license: coupe.license }).refs.coupe;
      world.add(A.model(model, { name: "coupe", scale: fixture.scale, castShadow: true, receiveShadow: true,
        materialOverrides: edits(first) }).runtime({ id: "coupe" }));
      const floor = A.primitives.plane({ name: "floor", size: [30, 1, 30], receiveShadow: true,
        material: A.material.pbr({ color: "#777777", roughness: 0.8, metallic: 0 }) });
      world.add(options.requestTargets || options.captureMasks ? floor.runtime({ id: "floor" }) : floor);
      if (first.mobile) world.add(A.lights.directional({ position: [3, 6, 2], intensity: 1.1,
        shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 4, depth: 20 } } }));
      app = await mountAura(options, first, world);
      const car = app.nodes.get("coupe");
      if (!car?.materials || slots.some(name => !car.materials.materialNames().includes(name))) throw new Error("missing Vesper material slot");
      return lifecycle(options, sample, frame => {
        car.setRotation(0, frame.yaw, 0);
        if (changed(frame)) {
          car.materials.setMaterialOverrides(edits(frame));
          masks = carMasks(frame);
        }
        if (frame.panels.length) app.nodes.get("key").setPosition(...frame.panels[0].position);
        stepAura(app, frame, options, masks.objectIds);
        return { ...frame, sha256 };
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
    if (slots.some(name => !materials.has(name))) throw new Error("missing comparator material slot");
    const trim = materials.get(slots[2]).color.clone();
    const floor = new T.Mesh(new T.PlaneGeometry(30, 30), new T.MeshStandardMaterial({ color: "#777777", roughness: 0.8 }));
    floor.material.userData.maskId = 0;
    floor.receiveShadow = true;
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
        masks = carMasks(frame);
        bindMasks();
        materials.get(slots[2]).color.copy(trim);
        for (const edit of edits(frame)) {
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
      return { ...frame, sha256 };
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
