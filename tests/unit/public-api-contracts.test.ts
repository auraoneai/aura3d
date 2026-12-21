import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AnimationClip, AnimationMixer, AnimationTrack } from "@aura3d/animation";
import { AssetManager, type AssetLoader } from "@aura3d/assets";
import { AudioSystem } from "@aura3d/audio";
import { Engine, SystemPhase } from "@aura3d/core";
import { EditorRuntime } from "@aura3d/editor-runtime";
import { World, TransformComponent } from "@aura3d/ecs";
import { ActionMap, InputSnapshot } from "@aura3d/input";
import { PhysicsWorld, Shape } from "@aura3d/physics";
import { Geometry, Renderer } from "@aura3d/rendering";
import { Scene } from "@aura3d/scene";
import { BehaviorHost, BehaviorSystem } from "@aura3d/scripting";

const README_API_SECTION = /^## (?:Public API|API|Main exports|Entry points|What it (?:exports|provides|contains)\b.*|What is in (?:it|the package))$/m;

describe("public package API contracts", () => {
  const publicPackages = [
    "animation",
    "assets",
    "audio",
    "core",
    "debug",
    "ecs",
    "editor-runtime",
    "input",
    "math",
    "navigation-recast",
    "physics",
    "physics-rapier",
    "rendering",
    "scene",
    "scripting"
  ];

  it("documents every public package root API and keeps exports on the root barrel", () => {
    for (const packageName of publicPackages) {
      const packageDir = `packages/${packageName}`;
      const readmePath = `${packageDir}/README.md`;
      const manifest = JSON.parse(readFileSync(`${packageDir}/package.json`, "utf8")) as { exports?: Record<string, unknown>; name?: string };
      const readme = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
      const index = readFileSync(`${packageDir}/src/index.ts`, "utf8");

      expect(readmePath, `${packageName} README exists`).toSatisfy(existsSync);
      expect(readme).toContain(`# @aura3d/${packageName}`);
      // The 6.4 docs rewrite (716c0bd969) gave each README its own API section heading instead of "## Public API",
      // and replaced most "## Verification" sections with a closing "Tests:" pointer. Both must still be present.
      expect(readme, `${packageName} README documents its API`).toMatch(README_API_SECTION);
      expect(readme, `${packageName} README points at its tests`).toMatch(/^(?:## Verification$|Tests: )/m);
      for (const cited of readme.matchAll(/`((?:packages\/[a-z-]+\/)?tests\/[A-Za-z0-9_./-]+?)\/?`/g)) {
        expect(existsSync(cited[1]!), `${packageName} README cites ${cited[1]}`).toBe(true);
      }
      expect(manifest.exports).toHaveProperty(".");
      expect(index).toMatch(/export (?:\*|\{|type)/);
    }
  });

  it("keeps examples on public package barrels instead of package internals", () => {
    if (!existsSync("examples")) {
      expect(existsSync("index.html")).toBe(true);
      return;
    }
    const rootManifest = JSON.parse(readFileSync("package.json", "utf8")) as { exports?: Record<string, unknown>; name?: string };
    const rootExportSpecifiers = Object.keys(rootManifest.exports ?? {}).map((exportPath) =>
      exportPath === "." ? rootManifest.name ?? "@aura3d/engine" : `${rootManifest.name ?? "@aura3d/engine"}/${exportPath.slice(2)}`
    );
    const allowedPublicSpecifiers = new Set([
      ...publicPackages.map((packageName) => `@aura3d/${packageName}`),
      ...publicWorkspacePackageSpecifiers(),
      ...rootExportSpecifiers
    ]);
    const exampleSources = [
      ...collectSourceFiles("examples"),
      ...(existsSync("apps/showcase-port-shared") ? collectSourceFiles("apps/showcase-port-shared") : [])
    ];
    // invariant: the React host allowance follows packages/react peerDependencies, so a new peer is allowed without editing this test.
    const reactPeers = Object.keys((JSON.parse(readFileSync("packages/react/package.json", "utf8")) as { peerDependencies?: Record<string, string> }).peerDependencies ?? {})
      .filter((name) => !name.startsWith("@aura3d/"));
    const reactHostPeers = new Set(reactPeers.flatMap((name) => name === "react" ? ["react", "react-dom/client"] : [name]));

    expect(exampleSources.length).toBeGreaterThan(0);
    for (const file of exampleSources) {
      const source = readFileSync(file, "utf8");
      const imports = [...source.matchAll(/\b(?:import|export)(?:\s+type)?[\s\S]*?\sfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)]
        .map((match) => match[1] ?? match[2] ?? "")
        .filter(Boolean);

      for (const specifier of imports) {
        if (specifier.startsWith("@aura3d/")) {
          expect(allowedPublicSpecifiers.has(specifier), `${file} imports ${specifier}`).toBe(true);
          continue;
        }
        const bareSpecifier = specifier.startsWith("node:") ? specifier.slice(5) : specifier;
        if (file.endsWith(".config.ts") && ["vite", "path", "fs", "url", "os", "crypto", "http", "@playwright/test"].includes(bareSpecifier)) continue; // dev-only imports are allowed in build config files only
        if (file.includes("/tests/") || file.endsWith(".spec.ts") || file.endsWith(".test.ts")) {
          if (["@playwright/test", "vitest"].includes(specifier)) continue;
        }
        // A React host example (one that uses the public @aura3d/react barrel) may import that package's own React peer.
        if (imports.includes("@aura3d/react") && reactHostPeers.has(specifier)) continue;
        expect(isLocalExampleImport(file, specifier), `${file} imports ${specifier}`).toBe(true);
      }
    }
  });

  it("supports engine lifecycle, scheduler phases, and disposal from the public API", async () => {
    const engine = new Engine({ fixedDelta: 1 / 60 });
    const phases: string[] = [];
    engine.scheduler.add({ id: "fixed-public-api", phase: SystemPhase.Fixed, run: () => { phases.push("fixed"); } });
    engine.scheduler.add({ id: "render-public-api", phase: SystemPhase.Render, run: () => { phases.push("render"); } });

    await engine.init();
    const frame = await engine.step(1 / 60);
    await engine.dispose();

    expect(frame.fixedSteps).toBe(1);
    expect(phases).toEqual(["fixed", "render"]);
    expect(engine.state).toBe("disposed");
  });

  it("supports the renderer facade lifecycle promised by the renderer PRD", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    renderer.resize(16, 16);
    const diagnostics = renderer.render([{ geometry: Geometry.triangle(), label: "public-api-triangle" }]);
    expect(diagnostics.drawCalls).toBe(1);
    renderer.dispose();
  });

  it("supports scene graph construction and world transform updates from the public API", () => {
    const scene = new Scene();
    const node = scene.createNode("cube");
    node.transform.setPosition(0, 1, 0);
    scene.root.addChild(node);
    scene.updateWorldTransforms();

    expect(scene.findByName("cube")).toEqual([node]);
    expect(node.transform.worldMatrix[13]).toBe(1);
  });

  it("supports ECS entity/component/system update ownership from the public API", () => {
    const world = new World();
    const entity = world.createEntity();
    world.add(entity, TransformComponent, new TransformComponent([1, 2, 3]));
    world.update({ deltaTime: 1 / 60, elapsedTime: 1 / 60, frame: 1 });

    expect(world.get(entity, TransformComponent)?.position).toEqual([1, 2, 3]);
    expect(world.query({ include: [TransformComponent] }).toArray()).toEqual([entity]);
  });

  it("supports physics world body/collider creation and deterministic stepping from the public API", () => {
    const physics = new PhysicsWorld({ gravity: [0, -9.81, 0], fixedDelta: 1 / 60 });
    const body = physics.createRigidBody({ type: "dynamic", position: [0, 1, 0] });
    physics.createCollider(body, { shape: Shape.box(0.5, 0.5, 0.5) });
    physics.step(1 / 60);

    expect(physics.snapshot().stats).toMatchObject({ steps: 1, bodies: 1, colliders: 1 });
    expect(body.position[1]).toBeLessThan(1);
  });

  it("supports animation mixer play/update value sampling from the public API", () => {
    const values = new Map<string, unknown>();
    const mixer = new AnimationMixer({ setAnimationValue: (target, value) => values.set(target, value) });
    const clip = new AnimationClip({
      name: "move",
      tracks: [
        new AnimationTrack({
          target: "cube.position",
          valueType: "vector3",
          keyframes: [
            { time: 0, value: [0, 0, 0] },
            { time: 1, value: [0, 1, 0] }
          ]
        })
      ]
    });

    mixer.play(clip);
    mixer.update(0.5);

    expect(values.get("cube.position")).toEqual([0, 0.5, 0]);
  });

  it("supports asset manager registration, loading, cache retention, and release from the public API", async () => {
    let disposed = 0;
    const loader: AssetLoader<{ readonly value: string }> = {
      type: "text",
      canLoad: (request) => request.type === "text",
      load: async (request) => ({ value: request.url }),
      dispose: () => {
        disposed += 1;
      }
    };
    // 5.0 (docs/migration/4-to-5.md §5.4): only credential-free requests, or
    // requests carrying a securityContext, are shared and cached.
    const assets = new AssetManager({ baseUrl: "https://assets.example/", credentials: "omit" });
    assets.register(loader);

    const first = await assets.load<{ readonly value: string }>("asset.txt", { type: "text" });
    const second = await assets.load<{ readonly value: string }>("asset.txt", { type: "text" });
    expect(first.id).toBe(second.id);
    expect(second.value.value).toBe("https://assets.example/asset.txt");

    await assets.release(first);
    expect(disposed).toBe(0);
    await assets.release(second);

    expect(disposed).toBe(1);

    const credentialed = new AssetManager({ baseUrl: "https://assets.example/" });
    credentialed.register(loader);
    const a = await credentialed.load<{ readonly value: string }>("asset.txt", { type: "text" });
    const b = await credentialed.load<{ readonly value: string }>("asset.txt", { type: "text" });
    expect(a.id).not.toBe(b.id);
    await credentialed.release(a);
    await credentialed.release(b);
    expect(disposed).toBe(3);
  });

  it("supports action maps and input snapshots from the public API", () => {
    const snapshot = new InputSnapshot({
      keys: new Set(["KeyW", "Space"]),
      previousKeys: new Set(["Space"])
    });
    const actions = new ActionMap();
    actions.bind("jump", [{ type: "keyboard", code: "Space" }]);
    actions.bindAxis("moveZ", [{ type: "keyboard-axis", negative: "KeyS", positive: "KeyW" }]);
    actions.useSnapshot(snapshot);

    expect(actions.down("jump")).toBe(true);
    expect(actions.pressed("jump")).toBe(false);
    expect(actions.axis("moveZ")).toBe(1);
  });

  it("supports audio system lifecycle state without constructing a browser context", async () => {
    const audio = new AudioSystem();
    expect(audio.contextManager.state).toBe("locked");
    await audio.dispose();
    expect(audio.contextManager.state).toBe("closed");
    await expect(audio.contextManager.unlock()).rejects.toThrow(/closed/);
    expect(() => audio.contextManager.context).toThrow(/disposed/);
  });

  it("supports behavior system lifecycle phases from the public scripting API", async () => {
    const calls: string[] = [];
    const host = new BehaviorHost({ target: { id: "public-script-target" } });
    host.attach({
      onStart: () => {
        calls.push("start");
      },
      onFixedUpdate: () => {
        calls.push("fixed");
      },
      onUpdate: () => {
        calls.push("update");
      }
    });
    const scripting = new BehaviorSystem();
    scripting.registerHost(host);

    await scripting.fixedUpdate({ fixedDeltaSeconds: 1 / 60 });
    await scripting.update({ deltaSeconds: 1 / 60 });

    expect(calls).toEqual(["fixed", "start", "update"]);
    expect(scripting.errors).toEqual([]);
  });

  it("supports editor runtime mode, selection, history, and disposal from the public API", () => {
    const editor = new EditorRuntime();
    editor.selection.set(["cube"]);
    editor.setMode("play");
    editor.dispose();

    expect(editor.mode).toBe("play");
    expect(editor.selection.current()).toEqual([]);
    expect(() => editor.setMode("edit")).toThrow(/disposed/);
  });

});

function publicWorkspacePackageSpecifiers(): string[] {
  return readdirSync("packages")
    .map((packageName) => `packages/${packageName}/package.json`)
    .filter((manifestPath) => existsSync(manifestPath))
    .map((manifestPath) => JSON.parse(readFileSync(manifestPath, "utf8")) as { exports?: Record<string, unknown>; name?: string; private?: boolean })
    .filter((manifest) => manifest.private !== true && manifest.name?.startsWith("@aura3d/") && manifest.exports?.["."] !== undefined)
    // A published package's declared, non-wildcard subpath exports are public
    // barrels too (e.g. the opt-in `@aura3d/assets/exporters`); source paths,
    // undeclared subpaths and private packages stay rejected.
    .flatMap((manifest) => Object.keys(manifest.exports!)
      .filter((exportPath) => exportPath === "." || (exportPath.startsWith("./") && !exportPath.includes("*") && !/\.(?:css|json)$/.test(exportPath)))
      .map((exportPath) => exportPath === "." ? manifest.name! : `${manifest.name}/${exportPath.slice(2)}`))
    .sort();
}

function isLocalExampleImport(file: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return false;
  const resolved = resolve(dirname(file), specifier);
  const relativeToRoot = relative(process.cwd(), resolved).replaceAll("\\", "/");
  // The CLI-generated root asset map is the one deliberate cross-directory import:
  // examples consume typed `assets.*` rather than guessing public model URLs.
  // A game port may share its showcase app's generated typed asset map, the
  // same artifact kind (never app source or package internals).
  // The one diagnostic exception: examples/wgsl-twins-lab exists to mount Roadster Rush's own material specs (the GLSL
  // programs the game draws and their WGSL twins) and compare backends, so it may read that game's art/ and render/ spec
  // modules. A copy would stop proving the game's real programs. No other example may reach into apps/ source.
  const fromRoot = relative(process.cwd(), file).replaceAll("\\", "/");
  if (fromRoot === "examples/wgsl-twins-lab/main.ts" && /^apps\/showcase-roadster-rush\/src\/(?:art|render)\/[a-z0-9-]+$/.test(relativeToRoot)) return true;
  // The shared Idol humanoid shims re-export the one retargeter `aura3d animation import` also uses, so the games and the
  // CLI cannot drift; its quaternion/driver toolkit is deliberately not on the public @aura3d/animation barrel. Only these
  // two shim files may reach these two modules.
  if (/^apps\/showcase-port-shared\/idol\/(humanoid|smplMotion)\.ts$/.test(fromRoot) && /^packages\/animation\/src\/smpl\/(humanoid|smplMotion)$/.test(relativeToRoot)) return true;
  // examples/formats-verify (a049f5e949) is the format-conformance route over the committed `fixtures/formats/` corpus,
  // which its Vite config serves same-origin; its cases read each format's fixture manifest (data, never source).
  // examples/instances-pathtrace-verify (b624552a02) is a GPU verification harness: its evidence reads the per-batch
  // LOD/chunk/impostor counters of instances.model, which have no public diagnostics surface. Only that file, that module.
  if (fromRoot === "examples/instances-pathtrace-verify/main.ts" && relativeToRoot === "packages/engine/src/instances-model/InstancedModelBatching") return true;
  // An example's own Vite config may extend the repository root Vite config (workspace aliases); build config, not source.
  if (/^examples\/[a-z0-9-]+\/vite\.config\.ts$/.test(fromRoot) && /^vite\.config(?:\.ts)?$/.test(relativeToRoot)) return true;
  if (/^examples\/formats-verify\/cases\/[a-z0-9-]+\.ts$/.test(fromRoot) && /^fixtures\/formats\/[a-z0-9-]+\/manifest\.json$/.test(relativeToRoot)) return true;
  return relativeToRoot === "src/aura-assets" || relativeToRoot === "src/aura-assets.js"
    || relativeToRoot.startsWith("apps/showcase-port-shared/")
    || /^apps\/[a-z0-9-]+\/src\/aura-assets(?:\.js)?$/.test(relativeToRoot)
    // Same artifact kinds from the port's showcase app: its route-local Idol or Meshy typed asset subset (`assets.<key>` picks from
    // aura-assets.route) and its tools/idol/motion.mjs clip table (generated data). Still never app source.
    || /^apps\/[a-z0-9-]+\/src\/(?:idol|meshy)-assets(?:\.js)?$/.test(relativeToRoot)
    || /^apps\/[a-z0-9-]+\/src\/(?:[a-z0-9-]+\/)?motion\.generated(?:\.js)?$/.test(relativeToRoot)
    || relativeToRoot === "examples" || relativeToRoot.startsWith("examples/");
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === "tests") continue;
    const path = `${dir}/${entry}`;
    const stats = statSync(path);
    if (stats.isDirectory()) {
      collectSourceFiles(path, out);
    } else if (path.endsWith(".ts") || path.endsWith(".js")) {
      out.push(path);
    }
  }
  return out.sort();
}
