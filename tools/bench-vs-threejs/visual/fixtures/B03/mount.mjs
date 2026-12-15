// Benchmark-only adapters. No runtime dependency on the comparison renderer.
// Both arms receive the same authored positions, asset bytes and shot clock.
import { applyWaterOptics } from "../B05/optics.mjs";
import { readMountedWater } from "../B05/probes.mjs";
import { heightAt } from "../B05/fixture.mjs";

async function verifiedBytes(asset, options) {
  const response = await fetch(options.assetUrl(asset.path));
  if (!response.ok) throw new Error(asset.path + ": HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("") !== asset.sha256) {
    throw new Error("Fixture asset digest mismatch: " + asset.path);
  }
  return bytes;
}

// Both renderers consume the same authored labels. Zero still writes
// depth, so unlabelled geometry can occlude the labelled surfaces.
export function projectedIds(data) {
  const ids = new Map();
  const objects = data.backgroundMask
    ? [...data.nodes, { name: "$background", mask: data.backgroundMask }]
    : data.nodes;
  for (const { name, mask } of objects) {
    const id = mask === undefined ? 0 : data.masks.indexOf(mask) + 1;
    if (mask !== undefined && !id) throw new Error("Unknown projected mask: " + mask);
    if (ids.has(name)) throw new Error("Duplicate projected object: " + name);
    ids.set(name, id);
  }
  return ids;
}

function maskDiagnostics(data, objectIds) {
  return {
    ...(data.waterIsolation ? { waterIsolation: data.waterIsolation } : {}),
    ...(data.id === "B03" && { roomPass: data.variant }),
    unsupportedMasks: Object.keys(data.maskGaps),
    maskGaps: data.maskGaps,
    backgroundMaskId: objectIds.get("$background") ?? 0
  };
}

export async function mount(arm, description, first, options) {
  const files = new Map();
  const objectIds = projectedIds(description);
  for (const asset of description.assets) files.set(asset.path, await verifiedBytes(asset, options));
  if (arm === "aura") return mountAura(description, first, options, files, objectIds);
  if (arm === "three") return mountComparator(description, first, options, files, objectIds);
  throw new Error("Unknown rendering arm");
}

async function mountAura(data, first, options, files, objectIds) {
  const { aura: A, canvas } = options;
  const scene = A.scene().background(data.background).camera(A.camera.perspective(first.camera));
  const urls = [];
  let app;
  const dispose = () => {
    try { app?.dispose(); } finally { for (const url of urls) URL.revokeObjectURL(url); }
  };
  try {
    canvas.width = first.width;
    canvas.height = first.height;
    if (first.sun) {
      scene.add(A.lights.directional({ name: "sun", position: first.sun, intensity: 10000,
        shadow: { mapSize: 2048, filter: "pcf" } }).runtime({ id: "sun" }));
    }
    for (const position of data.lamps ?? []) scene.add(A.lights.point({ position, power: 500, decay: 2 }));
    for (const patch of data.indirect ?? []) {
      scene.add(A.lights.point({ position: patch.position, color: "#ff0000", intensity: patch.intensity, decay: 2 }));
    }
    if (data.fogDensity) scene.add(A.effects.fog({ color: data.background, density: data.fogDensity }));
    for (const source of data.nodes) {
      const { name, size, position, rotation, transforms, asset, color, kind } = source;
      const base = { name, castShadow: true, receiveShadow: true };
      let node;
      if (asset) {
        const url = URL.createObjectURL(new Blob([files.get(asset.path)], { type: "model/gltf-binary" }));
        urls.push(url);
        const ref = A.defineModelAssets({ [name]: { url, sha256: asset.sha256, bounds: asset.bounds, license: asset.license } }).refs[name];
        node = transforms ? A.instances.model(ref, { ...base, scaleMode: "world", transforms }) :
          A.model(ref, { ...base, scaleMode: "world", position });
      } else if (kind === "surface") {
        node = A.geometry.custom(A.geometry.define(source.geometry), {
          ...base, position, material: A.material.pbr({ color, roughness: 0.8 })
        });
      } else if (kind === "grass") {
        const blade = A.geometry.define({ positions: source.positions, indices: [0,1,2] });
        node = A.instances.custom(blade, {
          ...base, transforms, material: A.material.pbr({ color, roughness: 0.8, doubleSided: true }),
          ...(data.windMps ? { wind: { strength: data.windMps / 3, assetHeight: 0.35, directionDeg: 90, gustStrength: 0 } } : {})
        });
      } else {
        node = A.primitives[kind]({ ...base, size, position, rotation, material: A.material.pbr({ color, roughness: 0.8 }) });
      }
      const needsHandle = source.dynamic || options.captureMasks || options.requestTargets;
      scene.add(needsHandle ? node.runtime({ id: name }) : node);
    }
    let river, ocean;
    for (const body of data.water ?? []) {
      const [x0,z0,x1,z1] = body.bounds;
      const surface = A.world.water({
        id: body.id, kind: body.kind, height: body.height, waves: body.waves, absorption: data.absorption,
        shape: { kind: "polygon", points: [[x0,z0],[x1,z0],[x1,z1],[x0,z1]] },
        refraction: true, reflection: "ibl", underwater: true, caustics: data.waterIsolation !== "no-caustics",
        foam: { shoreDepth: data.waterIsolation === "no-shore" ? 0 : 0.18, crest: 0.78 },
        ...(data.calibration ? {
          caustics: false, scatterColor: "#000000", refractionStrength: 0, reflectionScale: 0,
          normalScale: 0, foam: { shoreDepth: 0, crest: 2 }, underwater: false
        } : {}),
        ...(body.kind === "river" ? { normalSpeed: 0.6, flowDirectionDeg: 90 } : {})
      });
      if (body.kind === "ocean") ocean = surface.handle;
      if (body.kind === "river") river = surface.toJSON().options;
      scene.add(surface.toJSON());
    }
    app = A.createAuraApp(canvas, {
      scene, autoStart: false, resize: false, pixelRatio: 1,
      renderer: { backend: options.backend ?? "webgl2", allowFallback: false },
      qualityRebuild: { flags: { A3D_QR_WORLD_WATER: !!data.water, A3D_QR_WORLD_WIND: !!data.windMps } },
      ...(first.recipe === "default" && !data.calibration ? {} : {
        effects: false, output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1, dither: false }
      })
    });
    await app.readyStrict({ stage: "first-frame" });
    const animated = data.nodes.filter(n => n.dynamic).map(n => [n.name, app.nodes.require(n.name)]);
    return {
      inputs: { app, scene, camera: app.camera, ...maskDiagnostics(data, objectIds),
        ...(data.waterIsolation === "full" && { readWater: state => readMountedWater({ app, camera: app.camera, ocean }, state) })
      }, dispose,
      render(state) {
        if (state.resize) { canvas.width = state.width; canvas.height = state.height; }
        app.camera.setPose(state.camera, { cut: state.historyReset });
        if (state.sun) app.nodes.require("sun").setLight({ position: state.sun });
        for (const [name, node] of animated) node.setTransform(state.transforms[name]);
        // Water normals sample speed * elapsed time. Supply the mean speed
        // since start to integrate the reversal without a discontinuous phase.
        if (river) river.normalSpeed = state.time === 0 ? state.current : state.offset / state.time;
        options.requestTargets?.(app, state, objectIds);
        app.step(1 / 60);
      }
    };
  } catch (error) { dispose(); throw error; }
}

// Custom comparator arm. Keep wind in the vertex stage for the forward and
// depth draws so stationary roots and moving tips have the same shadow.
function bend(material, clock) {
  material.onBeforeCompile = shader => {
    shader.uniforms.b04Clock = clock;
    shader.vertexShader = "uniform float b04Clock;\n" + shader.vertexShader.replace("#include <begin_vertex>", [
      "#include <begin_vertex>",
      "float bladeHeight = clamp(position.y / 0.35, 0., 1.);",
      "float sway = 0.25 * sin(1.6 * b04Clock + dot(instanceMatrix[3].xz, vec2(0.37, 0.71)));",
      "float flutter = 0.035 * sin(7.3 * b04Clock + 3.14155 + dot(position, vec3(2.1, 1.7, 2.9)));",
      "vec3 delta = vec3(0.1225 * (sway + bladeHeight * bladeHeight), 0., 0.) + flutter * vec3(1., 0.4, -1.);",
      "if (length(position) > 0.00001) transformed = normalize(position + delta) * length(position);"
    ].join("\n"));
  };
}

function comparatorWater(T, body, scene, clock) {
  const [x0,z0,x1,z1] = body.bounds;
  const geometry = new T.PlaneGeometry(x1-x0, z1-z0, Math.ceil((x1-x0)*2), Math.ceil((z1-z0)*2));
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((x0+x1)/2, body.height, (z0+z1)/2);
  const material = new T.MeshPhysicalMaterial({
    color: "#b2eceb", transmission: 0.95, roughness: 0.12, ior: 1.333, side: T.DoubleSide,
    ...(scene.calibration && { color: "#ffffff", transmission: 1, roughness: 0 }),
    thickness: 1, attenuationDistance: 1, attenuationColor: new T.Color().setRGB(...scene.absorption.map(k => Math.exp(-k)))
  });
  if (body.kind === "ocean") applyWaterOptics(material, scene, clock, "surface");
  const mesh = new T.Mesh(geometry, material);
  mesh.name = body.id;
  mesh.userData.maskId = 0;
  const coords = geometry.getAttribute("position");
  return {
    mesh,
    update(time) {
      for (let i = 0; i < coords.count; i++) {
        coords.setY(i, body.height + heightAt(coords.getX(i), coords.getZ(i), time, body.waves));
      }
      coords.needsUpdate = true;
      geometry.computeVertexNormals();
    }
  };
}

async function mountComparator(data, first, options, files, objectIds) {
  const { three: T, canvas } = options;
  if (T.REVISION !== "187") throw new Error("Expected the isolated r187 comparator");
  const renderer = new T.WebGLRenderer({ canvas, antialias: options.samples === 4 });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(first.camera.fov, first.width / first.height, first.camera.near, first.camera.far);
  const dispose = () => {
    const released = new Set();
    scene.traverse(node => {
      if (node.isInstancedMesh) node.dispose();
      if (node.shadow) released.add(node.shadow);
      if (node.geometry) released.add(node.geometry);
      for (const mat of [node.material, node.customDepthMaterial].flat()) {
        if (mat) {
          released.add(mat);
          for (const v of Object.values(mat)) if (v?.isTexture) released.add(v);
        }
      }
    });
    for (const resource of released) resource.dispose();
    renderer.dispose();
  };
  try {
    const animated = new Map();
    const clock = { value: 0 };
    renderer.setSize(first.width, first.height, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    if (first.recipe !== "default") renderer.toneMapping = T.NeutralToneMapping;
    scene.background = new T.Color(data.background);
    if (data.fogDensity) scene.fog = new T.FogExp2(data.background, data.fogDensity);
    const sun = first.sun ? new T.DirectionalLight(0xffffff, 10000) : null;
    if (sun) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048,2048);
      Object.assign(sun.shadow.camera, { near: 0.05, far: 280, left: -90, right: 90, bottom: -90, top: 90 });
      sun.shadow.camera.updateProjectionMatrix();
      scene.add(sun);
    }
    for (const xyz of data.lamps ?? []) {
      const light = new T.PointLight(0xffffff, 500 / (4 * Math.PI), 0, 2);
      light.position.fromArray(xyz);
      scene.add(light);
    }
    for (const patch of data.indirect ?? []) {
      const light = new T.PointLight(0xff0000, patch.intensity, 0, 2);
      light.position.fromArray(patch.position);
      scene.add(light);
    }
    for (const node of data.nodes) {
      let object;
      const { asset, size, transforms, name } = node;
      if (asset) {
        const glb = await new options.GLTFLoader().parseAsync(files.get(asset.path), "");
        object = glb.scene;
        if (transforms) {
          const parts = [];
          object.updateMatrixWorld(true);
          object.traverse(mesh => { if (mesh.isMesh) parts.push(mesh); });
          if (parts.length !== 1) throw new Error("Expected a single tree mesh");
          const [part] = parts;
          part.geometry.applyMatrix4(part.matrixWorld);
          object = new T.InstancedMesh(part.geometry, part.material, transforms.length);
        } else object.traverse(mesh => { mesh.castShadow = mesh.receiveShadow = true; });
      } else if (node.kind === "surface") {
        const geo = new T.BufferGeometry();
        for (const [key, values, width] of [["position", node.geometry.positions, 3],
          ["normal", node.geometry.normals, 3], ["uv", node.geometry.uvs, 2]]) {
          geo.setAttribute(key, new T.Float32BufferAttribute(values, width));
        }
        geo.setIndex(node.geometry.indices);
        object = new T.Mesh(geo, new T.MeshStandardMaterial({ color: node.color, roughness: 0.8 }));
      } else if (node.kind === "grass") {
        const blade = new T.BufferGeometry();
        blade.setAttribute("position", new T.Float32BufferAttribute(node.positions, 3));
        blade.setIndex([0,1,2]);
        blade.computeVertexNormals();
        const material = new T.MeshStandardMaterial({ color: node.color, roughness: 0.8, side: T.DoubleSide });
        object = new T.InstancedMesh(blade, material, transforms.length);
        if (data.windMps) {
          object.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
          bend(material, clock);
          bend(object.customDepthMaterial, clock);
        }
      } else {
        const geo = node.kind === "box" ? new T.BoxGeometry(...size) : new T.SphereGeometry(0.5,32,16);
        object = new T.Mesh(geo, new T.MeshStandardMaterial({ color: node.color, roughness: 0.8 }));
        if (node.kind === "sphere") object.scale.fromArray(size);
      }
      if (data.water && (name === "seabed" || name.startsWith("chart-"))) {
        applyWaterOptics(object.material, data, clock, "receiver");
      }
      object.name = name;
      if (options.captureMasks) {
        object.traverse(part => {
          if (part.isMesh) part.userData.maskId = objectIds.get(name);
        });
      }
      object.castShadow = object.receiveShadow = true;
      scene.add(object);
      if (node.position) object.position.fromArray(node.position);
      if (node.rotation) object.rotation.set(...node.rotation);
      if (node.dynamic) animated.set(name, object);
      if (transforms) {
        const temp = new T.Object3D();
        transforms.forEach(({ position, rotation, scale }, index) => {
          temp.position.fromArray(position);
          temp.rotation.set(...rotation);
          temp.scale.setScalar(scale);
          temp.updateMatrix();
          object.setMatrixAt(index, temp.matrix);
        });
        object.instanceMatrix.needsUpdate = true;
        object.computeBoundingSphere();
      }
    }
    const waters = (data.water ?? []).map(body => comparatorWater(T, body, data, clock));
    for (const entry of waters) scene.add(entry.mesh);
    return {
      inputs: { scene, renderer, camera, ...maskDiagnostics(data, objectIds),
        ...(data.waterIsolation === "full" && { readWater: state => readMountedWater({ scene, camera }, state) })
      }, dispose,
      render(state) {
        if (state.resize) {
          renderer.setSize(state.width, state.height, false);
          camera.aspect = state.width / state.height;
          camera.updateProjectionMatrix();
        }
        camera.position.fromArray(state.camera.position);
        camera.lookAt(...state.camera.target);
        if (sun) sun.position.fromArray(state.sun);
        clock.value = state.time;
        for (const [name, object] of animated) {
          const transform = state.transforms[name];
          object.position.fromArray(transform.position);
          if (transform.rotation) object.rotation.set(...transform.rotation);
        }
        for (const entry of waters) entry.update(state.time);
        renderer.render(scene, camera);
      }
    };
  } catch (error) { dispose(); throw error; }
}
