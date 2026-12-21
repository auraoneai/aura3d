# checkDoubleFrame: find the "double framed" player

`import { checkDoubleFrame } from "@aura3d/engine/game"`

```ts
import { checkDoubleFrame } from "@aura3d/engine/game";

const report = checkDoubleFrame({
  draws: [{ meshId: "hero-body", skeletonId: "hero-rig" }, { meshId: "hero-body-lod1", skeletonId: "hero-rig" }],
  instances: [{ id: "player", modelId: "runner", position: [0, 0, 0] }],
  layers: [{ name: "base", clip: "run", weight: 1 }, { name: "aim", clip: "aim", weight: 0.4, blendMode: "additive" }]
});
if (!report.ok) console.warn(report.findings.map((finding) => finding.detail).join("; ")); // one shared-skeleton finding
```

The three checks are also exported on their own: `detectSharedSkeleton(draws)`, `detectCoincidentModels(instances, epsilon?)` and `detectDoubleBlend(layers)`.

Findings:
- `shared-skeleton`: two meshes bound to one skeleton in the same frame draw the pose twice.
- `coincident-model`: two instances of the same model within `epsilon` (0.08 m) read as a ghost.
- `double-blend`: override layers whose weights sum past 1, or one clip applied on two layers. Additive layers are left out of the weight sum; layers at weight 0.001 or less are ignored.

Call it from a QA hook during a run and assert `ok` in the game's remote spec.
