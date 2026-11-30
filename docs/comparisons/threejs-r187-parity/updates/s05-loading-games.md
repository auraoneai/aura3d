# Step s05-loading: what changes for existing Aura3D games and apps

Nothing changes for an existing app unless it adopts one of the additions below. No default, name or rendered output of an existing scene changed.

## A model can now be loaded from a URL without a SHA-256

Before, the scene API refused any model that was not a typed asset with a hash. The only way to show a file whose bytes are not known at build time (a user upload, a CDN file that changes) was to leave the scene API and drive the low-level loaders.

Before (rejected at mount with "inline model definitions without manifest hashes are blocked from the production bridge"):

```ts
import { defineAuraAssets, model, scene } from "@aura3d/engine";

const assets = defineAuraAssets({ robot: { type: "model", format: "glb", url: "/models/robot.glb" } });
scene().add(model(assets.robot));
```

After (opt-in, per model):

```ts
import { model, scene } from "@aura3d/engine";

const robot = model.unverifiedUrl("/models/robot.glb");
scene().add(model(robot));
```

The typed path is unchanged and is still the default for shipped assets: `defineModelAssets` and `aura3d assets add` keep verifying the SHA-256, and a wrong digest still draws nothing. A model loaded through `model.unverifiedUrl` is listed in `app.diagnostics().assets` with `provenance.source: "unsafe-url"` and `provenance.unverifiedOptIn: true`, and adds one line to `app.diagnostics().warnings`. Code that treats any warning as a failure will see that line.

`aura3d assets validate --source` and the assets step of `aura3d verify` still report a raw `.glb` or `.gltf` URL in source as a failure. That gate was not changed.

The removed 4.x helper `unsafeModelUrl` was not brought back and stays blocked. Do not migrate to it.
