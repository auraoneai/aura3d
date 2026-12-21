# Character assembly

Character assembly describes a character built from one typed body asset plus attached part assets (hair, clothing,
accessories, weapons, props). There are two layers, and both work only with typed assets from `src/aura-assets.ts`,
never raw URLs:

- the CLI command `aura3d assets assemble-character`, which checks that the assets exist in `aura.assets.json` and
  writes a JSON plan;
- the root `characterAssembly` namespace, which builds and validates a typed plan in TypeScript.

For animating the assembled body, see [animation on the root API](animation-root.md) and
[animation runtime and events](animation-runtime-events.md).

## CLI: `aura3d assets assemble-character`

Register the body and parts first, then write the plan:

```bash
npx @aura3d/cli@latest assets add ./assets/body.glb --name heroBody
npx @aura3d/cli@latest assets add ./assets/hair.glb --name heroHair
npx @aura3d/cli@latest assets add ./assets/sword.glb --name heroSword

npx @aura3d/cli@latest assets assemble-character --name aura --body heroBody \
  --part hair=heroHair --part weapon=heroSword
```

Flags: `--name` and `--body` (required), `--part slot=assetId` (repeatable), `--output plan.json`. The default output is
`src/aura-character-<name>.assembly.json`. The command prints a JSON result and exits 1 when the body or a part is not
in the manifest. It warns when the body's humanoid inspection did not pass or a part is not a model asset.

Each part's `attachTo` comes from its slot name: `hair`, `hat` and `face` attach to `head`; `hand`, `weapon` and `prop`
to `rightHand`; `shoe` and `boot` to `feet`; `cape` and `back` to `spine`; anything else to `root`. The plan file looks
like this:

```json
{
  "schema": "aura3d.character-assembly/1.0",
  "name": "aura",
  "output": "src/aura-character-aura.assembly.json",
  "scale": 1,
  "body": { "slot": "body", "asset": "heroBody", "url": "/aura-assets/heroBody.abc12345.glb", "attachTo": "root" },
  "parts": [{ "slot": "hair", "asset": "heroHair", "attachTo": "head" }],
  "rules": {
    "normalizeScale": true,
    "facePositiveZ": true,
    "preserveTypedAssetReferences": true,
    "requireNamedAttachments": true
  }
}
```

Resolved parts also carry `type`, `format`, `animations` and the humanoid inspection from the manifest.

## Root API: `characterAssembly`

| Member | What it does |
| --- | --- |
| `characterAssembly.part(asset, role, options?)` | One part with a role (`base-body`, `head`, `hair`, `face`, `top`, `bottom`, `full-outfit`, `shoes`, `gloves`, `cape`, `accessory`, `weapon`, `prop`), optional transform, attachment rule, material overrides and tags. |
| `characterAssembly.createPlan(input)` | Builds a plan from `exportName`, `baseBody`, and `hair` / `clothing` / `accessories` / `parts` lists, with palette, scale, orientation (defaults: up `y`, forward `z`, pivot `feet`), attachment rules and gameplay intent. |
| `characterAssembly.definePlan(plan)` | Types a hand-written `CharacterAssemblyPlan` literal. |
| `characterAssembly.validatePlan(plan, policy?)` | Returns a `CharacterAssemblyValidationReport` (`ready`, `summary`, `checks`, `issues`): export name, typed assets, scale range, orientation, required parts, bounds, invisible materials, and an attachment rule for every part whose role needs one. |
| `characterAssembly.collectAssets(plan)` | The body asset followed by every part asset, for preloading or rendering. |

Attachment sockets are `root`, `hips`, `spine`, `chest`, `neck`, `head`, `hairline`, `left-hand`, `right-hand`,
`left-foot`, `right-foot`, `back` and `custom`.

```ts
import { characterAssembly, createAuraApp, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

const plan = characterAssembly.createPlan({
  exportName: "aura",
  baseBody: assets.heroBody,
  hair: [{ asset: assets.heroHair, attachment: { socket: "head" } }],
  accessories: [{ asset: assets.heroSword, role: "weapon", attachment: { socket: "right-hand" } }]
});

const report = characterAssembly.validatePlan(plan);
if (!report.ready) throw new Error(report.issues.map((issue) => issue.message).join("\n"));

createAuraApp("#app", {
  scene: scene().addMany(characterAssembly.collectAssets(plan).map((asset) => model(asset)))
});
```

## Related character namespaces

- `character` provides built-in stand-ins and helpers: `character.lowPolyHumanoid({ clip })`,
  `character.authoredHumanoid()`, `character.primitiveHumanoid()`, `character.proceduralHumanMesh(...)`,
  `character.builtInHumanoidAsset()`, `character.skeleton(...)`, `character.clips()`, `character.performance(...)`,
  `character.importedRigRuntime(options)` (lazy-loads the glTF animation runtime) and
  `character.validatePrimitiveHumanoid(...)`.
- `characters.clone` is `cloneSkinned`: independent copies of one rig ([skinned actors](skinned-actors.md)).

## Boundary

A plan and a passing `validatePlan` report prove that the assets exist, are typed, and have explicit attachment intent.
They do not retarget skeletons, rebind skinning across parts, simulate cloth, or prove the assembled character looks
right. Pair the plan with `aura3d assets validate-animation` (or `assets validate-game`), clip readiness checks, and a
captured frame of the assembled character.
