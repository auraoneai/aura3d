# Loading models: typed assets, `defineModelAssets` and `model.unverifiedUrl`

Every model in an Aura3D scene goes through `model(ref, options)`, where `ref` is a typed asset reference. There are three ways to get that reference:

| Source | Use it when | How |
|---|---|---|
| CLI-generated `src/aura-assets.ts` | Most apps and templates. The CLI resolves, validates and hashes the file for you. | `aura3d assets resolve "robot" --name robot` or `aura3d assets add ./robot.glb`, then `import { assets } from "./aura-assets"` and `model(assets.robot)` ([aura3d-assets skill](../../packages/aura3d-cli/skills/aura3d-assets/SKILL.md), [assets concept](../concepts/assets.md)) |
| `defineModelAssets` | A game bundles its own generated GLBs next to its code and wants one manifest with hashes, a license and a procedural fallback switch. | Below |
| `model.unverifiedUrl(url)` | You must load a URL that has no sha256 (a user upload, a prototype). | `model.unverifiedUrl("/uploads/chair.glb")`; diagnostics report it as `provenance.source: "unsafe-url"`. Not for public examples. |

Raw strings are not accepted: `model("robot")` and `model("/robot.glb")` fail the public-example boundary test and do not draw on the production path.

## `defineModelAssets`

`defineModelAssets(manifest, options)` gives each model a typed ref, a sha256 and a license, and fails at definition time on a bad hash or URL. The production bridge does not draw a model it cannot trust, so a mistake caught here would otherwise be a silent blank.

```ts
import { defineModelAssets, model, primitives, scene } from "@aura3d/engine";

const models = defineModelAssets(
  {
    hero: { url: new URL("./assets/hero.glb", import.meta.url).pathname, sha256: "9f2c5e1d7a3b4c6d8e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d", animations: ["run", "idle"], sizeBytes: 4_600_000 },
    tree: { url: new URL("./assets/tree.glb", import.meta.url).pathname, sha256: "sha256-1ab4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192", bounds: [2, 5, 2] }
  },
  { license: "Own text prompt" }
);

const world = scene({
  children: [
    models.node("hero", { name: "hero", position: [0, 0, 0] }, () => primitives.capsule({ size: [0.8, 1.6, 0.8] })),
    models.node("tree", { position: [4, 0, 2] }, () => primitives.cylinder({ size: [0.6, 3, 0.6] })),
    model(models.refs.tree, { position: [-4, 0, 2] })
  ]
});
```

Entry keys: `url` (same-origin URL or pathname), `sha256` (64 hex characters, `sha256-` prefix accepted), and optional `format`, `bounds`, `sizeBytes`, `animations` (clip names), `license`, `sourcePath`, `metadata`. Options: `license` (default for entries), `baseUrl` (joined in front of relative URLs), `enabled`, `queryParam`.

The returned set has `refs` (typed refs for `model(...)`, `instances.model(...)` and `cloneSkinned(...)`), `ids`, `enabled`, `declaredBytes` (sum of `sizeBytes`, for budget checks) and `node(id, options, fallback)`.

### What it checks

| Input | Result |
| --- | --- |
| `sha256` not 64 hex characters | throws `invalid-model-assets`, naming the asset |
| URL on another origin without a `sourcePath` under `public/aura-assets/` | throws `invalid-model-assets` (the bridge would refuse it) |
| absolute URL on the page's own origin | normalised to a pathname so it is treated as bundled |
| relative URL with `baseUrl` | joined; absolute paths left alone |
| unknown id passed to `node(...)` | throws `invalid-model-assets`, listing known ids |

Repeated `model()` nodes of one asset share decoded textures.

### Procedural fallback

`enabled` is `false` when the page URL carries `?models=0` (also `false`, `off`, `no`). Change the parameter with `queryParam: "gltf"`, ignore the URL with `queryParam: null`, or force it with `enabled: false` / `enabled: () => lowEnd`. When disabled, `node(id, options, fallback)` returns `fallback()`; with no fallback the model node is returned hidden, so scene code never branches. `modelsEnabledFromUrl(param?, href?)` applies the same rule elsewhere.

## Model handle behaviour

- `scene({ children, background, camera, timeline, diagnostics })` builds the scene from its argument; unknown keys throw `invalid-scene-options`.
- `handle.part(name)` returns a named GLB node as its own handle, or `undefined` when the GLB has no such node or static-mesh consolidation merged it.
- `handle.setUniform(name, value)` on a model without a custom material warns once per uniform (`MODEL_SETUNIFORM_NOOP`); give the model `material: material.custom(spec)` to drive uniforms.
- Tints multiply the GLB base colour and keep textures; `materialOverrides: [{ target, color, colorMode: "replace", replaceTextures: true }]` replaces them.

## Related

- [app-api.md](app-api.md#asset-boundary), [skinned-actors.md](skinned-actors.md), [native-formats.md](native-formats.md), [parity-loading.md](parity-loading.md)
- `@aura3d/engine/assets` for loaders and caches below the `model(...)` API ([api-surface.md](../agents/api-surface.md))
