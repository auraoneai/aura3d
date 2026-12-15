import { comparatorNormals } from "./normalCapture.mjs";
// Shared motion fixtures use the isolated harness's injected renderer namespaces.
// No arm loads another arm or receives reference pixels through this module.
export function pcg32(seed = 1414) {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError("invalid PCG seed");
  let state = 0n;
  const next = () => {
    const old = state;
    state = BigInt.asUintN(64, old * 6364136223846793005n + (187n << 1n) + 1n);
    const shift = Number(old >> 59n);
    const bits = Number(((old >> 18n) ^ old) >> 27n) >>> 0;
    return ((bits >>> shift | bits << ((-shift) & 31)) >>> 0) / 4294967296;
  };
  next();
  state = BigInt.asUintN(64, state + BigInt(seed));
  next();
  return next;
}

export function frameInfo(index, options, camera) {
  if (!Number.isInteger(index) || index < 0 || index >= 240) throw new RangeError("expected frame 0..239");
  const { loop = "continuous", width = 1920, height = 1080, recipe = "matched" } = options;
  if (!["continuous", "reset"].includes(loop) || !["matched", "default", "isolation"].includes(recipe))
    throw new Error("unknown fixture loop or recipe");
  const cut = loop === "reset" && index >= 120, resized = loop === "reset" && index >= 180;
  const size = resized ? [options.resizeWidth ?? height, options.resizeHeight ?? width] : [width, height];
  if (!size.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("invalid viewport");
  const position = [...camera.position];
  if (cut) {
    // A real cut to another azimuth around the same focal point at frame 120.
    const x = position[0] - camera.target[0], z = position[2] - camera.target[2];
    position[0] = camera.target[0] + x * Math.cos(0.38) + z * Math.sin(0.38);
    position[2] = camera.target[2] + z * Math.cos(0.38) - x * Math.sin(0.38);
  }
  return { index, time: index / 60, recipe, loop, width: size[0], height: size[1],
    resized, historyReset: index === 0 || (loop === "reset" && (index === 120 || index === 180)),
    camera: { near: 0.05, far: 500, ...camera, position } };
}

export function list(values, name) {
  if ((!Array.isArray(values) && !ArrayBuffer.isView(values)) || !values.length)
    throw new TypeError("missing observations for " + name);
  return values;
}

export function number(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError("invalid " + name);
  return value;
}

export function compare(actual, expected, name, difference) {
  if (list(actual, name).length !== list(expected, name).length) throw new RangeError("different lengths for " + name);
  return Array.from(actual, (value, i) => number(difference(value, expected[i]), name));
}

export function distance(a, b, dimensions) {
  if (a?.length !== dimensions || b?.length !== dimensions ||
    ![...a, ...b].every(Number.isFinite)) throw new TypeError("invalid point");
  return Math.hypot(...Array.from(a, (v, i) => v - b[i]));
}

// Column-major Y rotation and non-uniform scale, shared by both draw submissions.
export function pose(out, i, x, y, z, sx = 1, sy = sx, sz = sx, yaw = 0) {
  const off = i * 16, c = Math.cos(yaw), s = Math.sin(yaw);
  out[off] = c * sx; out[off + 2] = -s * sx;
  out[off + 5] = sy;
  out[off + 8] = s * sz; out[off + 10] = c * sz;
  out[off + 12] = x; out[off + 13] = y; out[off + 14] = z; out[off + 15] = 1;
  return out;
}

export function batch(name, count, color, options = {}) {
  return { name, color, count, shape: "box", matrices: new Float32Array(count * 16), ...options };
}

export function box(name, color, xyz, size, options = {}) {
  const item = batch(name, 1, color, { fixed: true, ...options });
  pose(item.matrices, 0, ...xyz, ...size);
  return item;
}

// Both renderers consume the same runtime-node / glTF material assignments.
// Zero keeps unmatched geometry in the depth pass without claiming an ROI.
export function projectedIds(fixture, bindings) {
  const ids = new Map();
  for (const [mask, keys] of Object.entries(bindings)) {
    const id = fixture.masks.indexOf(mask) + 1;
    if (!id) throw new Error("Unknown projected mask: " + mask);
    for (const key of keys) {
      if (ids.has(key)) throw new Error("Duplicate projected key: " + key);
      ids.set(key, id);
    }
  }
  return ids;
}

async function bindAssets(scene, options) {
  const urls = [], definitions = new Map();
  try {
    for (const asset of scene.assets) {
      const bytes = asset.generate ? asset.generate() : options.readAsset
        ? await options.readAsset(asset.path) : await fetch(options.assetUrl?.(asset.path) ?? "/" + asset.path).then(response => {
          if (!response.ok) throw new Error("missing asset: " + asset.path);
          return response.arrayBuffer();
        });
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        b => b.toString(16).padStart(2, "0")).join("");
      if (asset.sha256 !== hash) throw new Error("asset identity mismatch: " + asset.path);
      const payload = options.captureMasks === true && asset.partition ? asset.partition(bytes) : bytes;
      const payloadHash = payload === bytes ? hash : Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", payload)),
        b => b.toString(16).padStart(2, "0")).join("");
      const url = URL.createObjectURL(new Blob([payload], { type: "model/gltf-binary" }));
      urls.push(url);
      definitions.set(asset.key, { url, sha256: payloadHash, license: asset.license, animations: asset.animations });
    }
    return { definitions, release: () => urls.forEach(url => URL.revokeObjectURL(url)) };
  } catch (error) {
    urls.forEach(url => URL.revokeObjectURL(url));
    throw error;
  }
}

function checkCanvas(options) {
  if (!options.canvas) throw new Error("missing browser harness canvas");
  options.canvas.width = options.width ?? 1920;
  options.canvas.height = options.height ?? 1080;
}

async function auraScene(scene, options, definitions, first) {
  const A = options.aura;
  const assets = definitions.size ? A.defineModelAssets(Object.fromEntries(definitions)).refs : {};
  const world = A.scene().background(scene.background).camera(A.camera.perspective(first.camera))
    .add(A.lights.hemisphere({ skyColor: "#ffffff", groundColor: "#58606b", intensity: scene.ambient }))
    .add(A.lights.directional({ color: "#fff5eb", intensity: scene.intensity, position: scene.light,
      shadow: { mapSize: 2048, filter: "pcf", fit: { center: scene.shadowCenter ?? [0,0,0], extent: scene.extent, depth: scene.depth } } }));
  for (const panel of first.panels ?? []) world.add(A.lights.rectArea({ ...panel, target: first.camera.target }));
  if (scene.burst) world.add(A.lights.point({ name: "burst", color: "#ff7020", intensity: 0, distance: 10, position: [0,2,0] }).runtime({ id: "burst" }));
  for (const b of scene.batches) {
    const config = { name: b.name, castShadow: b.shadow ?? true, receiveShadow: b.shadow ?? true,
      transforms: Array.from({length: b.count}, (_, i) => {
        const m = b.matrices, j = i * 16;
        return { position: [m[j + 12], m[j + 13], m[j + 14]],
          scale: [Math.hypot(m[j], m[j+1], m[j+2]), Math.hypot(m[j+4], m[j+5], m[j+6]), Math.hypot(m[j+8], m[j+9], m[j+10])], rotation: [0, Math.atan2(m[j+8], m[j+10]), 0] };
      }) };
    const material = b.unlit ? A.material.basic({ color: b.color, ...(b.opacity ? { opacity: b.opacity, transparent: true } : {}) })
      : A.material.pbr({ color: b.color, roughness: 0.82 });
    const node = b.asset ? A.instances.model(assets[b.asset], { ...config, scaleMode: "world" }) : A.instances[b.shape]({ ...config, material });
    world.add(node.runtime({ id: b.name }));
  }
  for (const actor of scene.actors ?? []) {
    world.add(A.model(assets[actor.key], { name: actor.key, scaleMode: "world", castShadow: actor.castShadow ?? true, receiveShadow: true, scale: actor.scale,
      position: actor.position }).runtime({ id: actor.key }));
  }
  const app = A.createAuraApp(options.canvas, { autoStart: false, resize: false, pixelRatio: 1,
    renderer: { backend: options.backend ?? "webgl2", allowFallback: false },
    ...(options.recipe === "default" ? {} : { effects: false, output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1, dither: false } }),
    scene: world, ...(options.auraOptions ?? {}) });
  try {
    // ready() also settles after mount failure. Refuse to advance an empty
    // scene or measure a held presentation as a motionless actor.
    await app.readyStrict({ stage: "renderer" });
    if (scene.actors?.length) {
      const deadline = performance.now() + 30000;
      for (;;) {
        app.step(0);
        const diagnostics = app.diagnostics();
        const missing = app.loading.items().filter(item => item.status === "error" || item.status === "cancelled");
        if (missing.length || diagnostics.errors.length) {
          throw new Error("Motion fixture failed to mount actors: " + JSON.stringify({ missing, errors: diagnostics.errors }));
        }
        const pending = diagnostics.renderer?.pendingProgramDraws;
        if (!app.loading.loading && diagnostics.drawCalls > 0 && !pending?.count && !pending?.presentationHeld) break;
        if (performance.now() >= deadline) throw new Error("Incomplete actor frame: " +
          JSON.stringify({ assets: app.loading.items(), draws: diagnostics.drawCalls, pending }));
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    }
    const handles = new Map(scene.batches.map(b => [b.name, app.nodes.require(b.name)]));
    const clips = new Map();
    return {
      draw(state) {
        if (options.canvas.width !== state.width || options.canvas.height !== state.height) {
          options.canvas.width = state.width; options.canvas.height = state.height;
        }
        app.camera.setPose(state.camera, { cut: state.historyReset });
        if (state.index === 0) clips.clear();
        for (const b of scene.batches) {
          const handle = handles.get(b.name);
          if (b.visible !== undefined && b.visible !== b.submittedVisibility) { handle.setVisible(b.visible); b.submittedVisibility = b.visible; }
          if (!b.fixed && b.dirty !== false) handle.setInstanceMatrices(b.matrices, b.count);
        }
        for (const actor of scene.actors ?? []) {
          const handle = app.nodes.require(actor.key);
          handle.setPosition(...actor.position);
          if (actor.clip !== clips.get(actor.key)) {
            handle.play(actor.clip, { loop: true, crossFade: clips.has(actor.key) ? 0.25 : 0 });
            clips.set(actor.key, actor.clip);
          }
        }
        if (scene.burst) app.nodes.require("burst").setPosition(...state.source).setIntensity(state.light);
        if (options.captureMasks === true && options.b06ShadowPass === "lit" && scene.actors) {
          options.requestTargets?.(app, state, scene.objectIds, {includeNormals:true});
        } else options.requestTargets?.(app, state, scene.objectIds);
        app.step(scene.actors && state.index === 0 ? 0 : 1 / 60);
      },
      context: { app, unsupportedMasks: scene.unsupportedMasks },
      diagnostics: () => app.diagnostics(),
      dispose: () => app.dispose()
    };
  } catch (error) { app.dispose(); throw error; }
}

async function comparatorScene(scene, options, definitions, first) {
  const T = options.three;
  if (T.REVISION !== "187") throw new Error("r187 comparator required");
  const renderer = new T.WebGLRenderer({ canvas: options.canvas, antialias: options.samples === 4, preserveDrawingBuffer: false });
  const world = new T.Scene(), geometries = new Set(), materials = new Set(), textures = new Set(), mixers = [];
  const camera = new T.PerspectiveCamera(first.camera.fov, first.width/first.height, first.camera.near, first.camera.far);
  const sun = new T.DirectionalLight("#fff5eb", scene.intensity);
  let normals;
  const dispose = () => {
    normals?.dispose();
    for (const { mixer, actor } of mixers) { mixer.stopAllAction(); mixer.uncacheRoot(actor); }
    sun.shadow.dispose();
    for (const resource of [...geometries, ...textures, ...materials]) resource.dispose();
    renderer.dispose();
  };
  try {
    renderer.setPixelRatio(1);
    if (first.recipe !== "default") renderer.toneMapping = T.NeutralToneMapping;
    if (first.panels) options.RectAreaLightUniformsLib.init();
    for (const panel of first.panels ?? []) {
      const lamp = new T.RectAreaLight(0xffffff, panel.intensity, panel.width, panel.height);
      lamp.position.set(...panel.position);
      lamp.lookAt(...first.camera.target);
      world.add(lamp);
    }
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
    world.background = new T.Color(scene.background);
    world.add(new T.HemisphereLight("#ffffff", "#58606b", scene.ambient));
    sun.position.set(...scene.light);
    sun.target.position.set(...(scene.shadowCenter ?? [0,0,0]));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048,2048);
    Object.assign(sun.shadow.camera, { left: -scene.extent, right: scene.extent, bottom: -scene.extent, top: scene.extent, near: 0.05, far: scene.depth });
    sun.shadow.camera.updateProjectionMatrix();
    world.add(sun, sun.target);
    const source = scene.burst ? new T.PointLight("#ff7020", 0, 10) : null;
    if (source) world.add(source);
    const loaded = new Map();
    for (const [key, definition] of definitions) {
      const gltf = await new options.GLTFLoader().loadAsync(definition.url);
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse(node => {
        if (!node.isMesh) return;
        geometries.add(node.geometry);
        for (const mat of [node.material].flat()) {
          if (scene.actors) mat.userData.maskId = scene.objectIds.get(key + "#material:" + mat.name) ?? 0;
          materials.add(mat);
          for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
        }
        node.castShadow = scene.actors?.find(actor => actor.key === key)?.castShadow ?? true;
        node.receiveShadow = true;
      });
      loaded.set(key, gltf);
    }
    for (const item of scene.actors ?? []) {
      const gltf = loaded.get(item.key), actor = gltf.scene;
      actor.scale.setScalar(item.scale);
      world.add(actor);
      mixers.push({ item, actor, mixer: new T.AnimationMixer(actor), clips: gltf.animations });
    }
    const meshes = new Map();
    for (const b of scene.batches) {
      let geometry, material;
      if (b.asset) {
        const nodes = [];
        loaded.get(b.asset).scene.traverse(o => { if (o.isMesh) nodes.push(o); });
        if (nodes.length !== 1) throw new Error("Expected a single GLB prototype mesh");
        geometry = nodes[0].geometry.clone().applyMatrix4(nodes[0].matrixWorld);
        material = nodes[0].material;
      } else {
        geometry = b.shape === "plane" ? new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
          : b.shape === "sphere" ? new T.SphereGeometry(0.5, 24, 16) : new T.BoxGeometry();
        material = b.unlit ? new T.MeshBasicMaterial({ color: b.color, opacity: b.opacity ?? 1, transparent: !!b.opacity })
          : new T.MeshStandardMaterial({ color: b.color, roughness: 0.82 });
      }
      geometries.add(geometry); materials.add(material);
      const mesh = new T.InstancedMesh(geometry, material, b.count);
      // Multiple batches can share one GLB material, including the trucks and agents.
      mesh.userData.maskId = scene.objectIds.get(b.name);
      mesh.castShadow = mesh.receiveShadow = b.shadow ?? true;
      mesh.instanceMatrix.array.set(b.matrices); mesh.instanceMatrix.needsUpdate = true;
      world.add(mesh); meshes.set(b.name, mesh);
    }
    return {
      draw(state) {
        if (options.canvas.width !== state.width || options.canvas.height !== state.height)
          renderer.setSize(state.width, state.height, false);
        camera.position.set(...state.camera.position); camera.lookAt(...state.camera.target);
        camera.aspect = state.width/state.height; camera.updateProjectionMatrix();
        for (const b of scene.batches) {
          const mesh = meshes.get(b.name);
          mesh.visible = b.visible ?? true;
          if (!b.fixed && b.dirty !== false) {
            mesh.instanceMatrix.array.set(b.matrices);
            mesh.instanceMatrix.needsUpdate = true;
            mesh.boundingSphere = null;
          }
        }
        for (const track of mixers) {
          if (state.index === 0) { track.mixer.stopAllAction(); track.action = undefined; }
          track.actor.position.set(...track.item.position);
          if (track.action?.getClip().name !== track.item.clip) {
            const action = track.mixer.clipAction(T.AnimationClip.findByName(track.clips, track.item.clip));
            action.reset().play();
            track.action?.crossFadeTo(action, 0.25, false);
            track.action = action;
          }
          track.mixer.update(state.index === 0 ? 0 : 1 / 60);
        }
        if (source) { source.position.set(...state.source); source.intensity = state.light; }
        renderer.render(world, camera);
      },
      context: { renderer, scene: world, camera, unsupportedMasks: scene.unsupportedMasks },
      readNormals(width,height) {
        normals ??= comparatorNormals(T,renderer,world,camera);
        return normals.read(width,height);
      },
      diagnostics: () => renderer.info,
      dispose() { for (const mesh of meshes.values()) mesh.dispose(); dispose(); }
    };
  } catch (error) { dispose(); throw error; }
}

export function loaders(buildScene) {
  async function load(options, arm) {
    const scene = buildScene(options);
    for (const { name } of scene.batches) if (!scene.objectIds.has(name)) scene.objectIds.set(name, 0);
    for (const { key } of scene.actors ?? []) if (!scene.objectIds.has(key)) scene.objectIds.set(key, 0);
    const assigned = new Set(scene.objectIds.values());
    scene.unsupportedMasks = scene.masks.filter((_,i) => !assigned.has(i + 1));
    const first = scene.update(0);
    let renderer, assets, current, disposed = false, previous = -1;
    if (arm !== "reference") {
      checkCanvas(options);
      assets = await bindAssets(scene, options);
      try {
        renderer = await (arm === "aura" ? auraScene : comparatorScene)(scene, options, assets.definitions, first);
      } catch (error) { assets.release(); throw error; }
    }
    return {
      context() {
        if (disposed) throw new Error("disposed fixture");
        return renderer?.context;
      },
      frame(index) {
        if (disposed) throw new Error("disposed motion fixture");
        if (scene.actors && renderer && index !== 0 && index !== previous + 1) throw new Error("clip replay requires successive samples from frame zero");
        current = undefined;
        const state = scene.update(index);
        previous = index;
        renderer?.draw(state);
        current = renderer ? state : { ...state, controls: scene.controls(state) };
        return current;
      },
      capture() {
        if (disposed || !current) throw new Error("render before capture");
        if (!renderer) {
          if (!options.readReference) throw new Error("independent offline reference required");
          return options.readReference(current);
        }
        if (!options.captureAttachments) throw new Error("native frame attachments required");
        const pass = {};
        if (scene.actors && scene.objectIds.has("floor") && scene.objectIds.get("floor") > 0) {
          const casting = scene.actors.map(actor => actor.castShadow);
          if (!casting.every(value => value === casting[0])) throw new Error("Inconsistent B06 shadow casters");
          pass.b06ShadowPass = casting[0] ? "lit" : "no-casters";
        }
        if (scene.objectIds.has("edge-shield")) {
          const shield = scene.batches.find(batch => batch.name === "edge-shield");
          if (typeof shield?.visible !== "boolean") throw new Error("Missing B08 edge visibility");
          pass.revealEdge = !shield.visible;
        }
        const frame = current;
        const result = options.captureAttachments({ ...renderer.context, ...pass, canvas: options.canvas, frame });
        if (pass.b06ShadowPass === "lit" && arm === "three") {
          return Promise.resolve(result).then(record => {
            if (disposed || current !== frame) throw new Error("Stale B06 comparator normal request");
            return { ...record, normals: renderer.readNormals(frame.width, frame.height) };
          });
        }
        return result;
      },
      ...(options.measureObservations ? { observations() {
        if (disposed || !current || !renderer) throw new Error("native measurements required");
        return options.measureObservations({ ...renderer.context, canvas: options.canvas, frame: current });
      } } : {}),
      diagnostics: () => renderer?.diagnostics(),
      dispose() {
        if (disposed) return;
        disposed = true;
        try { renderer?.dispose(); } finally { assets?.release(); }
      }
    };
  }
  return {
    loadAura: (options = {}) => load(options, "aura"),
    loadComparator: (options = {}) => load(options, "three"),
    loadReference: (options = {}) => load(options, "reference"),
    async loadPair(options = {}) {
      const aura = await load({ ...options, ...options.auraOptionsForPair }, "aura");
      try {
        const comparator = await load({ ...options, ...options.comparatorOptionsForPair }, "three");
        return { aura, comparator, dispose() { aura.dispose(); comparator.dispose(); } };
      } catch (error) { aura.dispose(); throw error; }
    }
  };
}
