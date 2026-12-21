# s02-bundle: what changes for existing games and apps

Nothing changes for existing apps.

## Smaller bundles, same behaviour

No API, option, default or rendered output changed. No subsystem was moved behind `import()`, so nothing
loads later than before and no first use of a feature costs an extra network request.

The only difference is in the built bundle. The `agent-api` builder namespaces (`prefabs`, `city`,
`instances`, `charts`, `neon`, `product`, `solar` and the others) are now marked as free of side effects.
A bundler leaves out a namespace that the app's code never names. An app that does name one gets exactly
the code it got before.

Measured with esbuild (minified, statically imported chunks): the product-viewer starter went from
1,779,157 to 1,747,924 gzip bytes, the cinematic-scene starter from 1,785,863 to 1,777,828, and the
mini-game starter from 1,888,145 to 1,860,506. No source change is needed to get this.

## Already available, not new: skip the physics solver download

A one-cube app built without the Aura3D Vite plugin downloads the Rapier solver (1,078,386 gzip bytes)
although it never uses physics. `docs/concepts/physics.md` documents the plugin as removing that download
for an app that never mentions physics. The plugin existed before this work and was not exercised in it;
it is listed here because Rapier is 36% of what such a build fetches.

Before:

```ts
// vite.config.ts
import { defineConfig } from "vite";

export default defineConfig({});
```

After:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { aura3d } from "@aura3d/assets/vite";

export default defineConfig({ plugins: [aura3d()] });
```

`docs/concepts/physics.md` describes the plugin's `physics` option and what `physics: "lazy"` changes in
`app.physics`.
