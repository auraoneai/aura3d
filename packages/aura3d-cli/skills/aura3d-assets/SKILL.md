---
name: aura3d-assets
description: Finds, admits, inspects, validates, and types GLB/glTF, texture, environment, and audio assets through the Aura3D CLI so scenes use `model(assets.x)`. Use when a prompt names a real object, the user brings a GLB, or the task touches `assets search`, `assets resolve`, `assets add`, `assets convert`, `assets generate`, `assets normalize`, `assets preview`, `assets inspect`, `assets validate`, `assets typegen`, `aura.assets.json`, or `src/aura-assets.ts`.
when-to-use: Whenever a scene needs a real model, texture, environment or audio file; resolve and admit it before writing model() code.
compatibility: [node>=22, network]
related-skills: [aura3d-scene-authoring, aura3d-character-animation, aura3d-evidence-review]
---

# Aura3D assets

The CLI is the only path from a file or search hit to a typed `assets.<key>`.
Shared rules (resolve-first, typed assets, paid generation) are in
[boundaries](../aura3d-core/references/boundaries.md); the end-to-end page is
[asset workflow](https://github.com/auraoneai/aura3d/blob/main/docs/agents/asset-workflow.md).

## Look target

Preview candidates under the target look, not a neutral stage: a GLB that
reads clean under `product-studio` softboxes can disappear into `night-city`
shadow pools or bloom out under `neon-arcade`. The route's recipe row sets the
lighting you evaluate materials and silhouettes against.

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and `npx @aura3d/cli@latest assets add
   --help`. Use only the flags they print; `--profile` values for search and
   resolve come from the usage line, not memory.
2. Read `aura.assets.json` and `src/aura-assets.ts`. Reuse an existing key
   before adding a duplicate.
3. Note each asset's role: `character`, `vehicle`, `world`, `environment`,
   `track`, `product`, `weapon`, `prop`, `set-dressing`, `debug`, `abstract`,
   or `unknown`. Role decides the evidence you need later.

## Procedure

1. User supplied a file: skip search and admit it with provenance.

   ```bash
   npx @aura3d/cli@latest assets add ./assets/robot.glb --name robot \
     --type model --role character --quality candidate \
     --license CC0-1.0 --license-url <url> --source-page <url> \
     --author "<name>" --retrieved-at <ISO-8601>
   ```

   Use `--type texture|environment|audio|navigation` for non-model files, and
   `--public-path /cdn/aura-assets/` when assets are served from a CDN. FBX,
   OBJ, DAE, USD, PLY, STL, 3MF, VOX or BVH: run
   `assets convert in.fbx --out out.glb` first ([generate, convert, post-process](references/generate-convert-post.md)).
2. Prompt names a real object: check `assets resolve` or `assets search` for a
   clean project or open CC0/CC-BY GLB first. If none is clean and the route
   needs a lifelike character, creature or vehicle, `assets generate` (paid
   fal.ai; `--dry-run` prints the cost) makes, normalises and admits a
   candidate; otherwise sculpt a multi-part procedural `@aura3d/engine` model.

   ```bash
   npx @aura3d/cli@latest assets resolve "battle-worn knight helmet" --dry-run
   npx @aura3d/cli@latest assets search "battle-worn knight helmet" --json
   npx @aura3d/cli@latest assets search "animated humanoid fighting character" \
     --profile fighting-character --json
   ```

   Narrow with `--license cc0|cc-by`, `--max-tris N`, or `--animated`.
3. Read the result. Only auto-pullable candidates may be pulled. Marketplace
   deep-links and `manual license check required` rows are user-handled: hand
   the link to the user and admit their download with `assets add`.
4. Pull the chosen candidate into a typed key.

   ```bash
   npx @aura3d/cli@latest assets resolve "battle-worn knight helmet" --name helmet
   ```

   Pick a non-top candidate with `--index N` or `--candidate-id ID`, and repeat
   the same `--profile` you searched with.
5. Inspect before naming clips, joints, morphs, or materials in code.

   ```bash
   npx @aura3d/cli@latest assets inspect public/aura-assets/<file>.glb \
     --animation --humanoid --skeleton --morphs --license
   ```

   Treat `"ok": false` warnings (for example missing orientation metadata) as
   facts to record, not noise. Never trust a generated model's PBR maps as delivered: run `assets inspect <file.glb> --pbr` (metalness, roughness and normal-tilt percentiles per material, texture encodings, `PBR_*` warnings), make painted bodies dielectric with a clearcoat, split body, glass, chrome and tyres into separate materials, keep normal maps lossless PNG and lower `normalScale` ([generated PBR maps](references/generate-convert-post.md#generated-pbr-maps-are-not-trustworthy-as-delivered)).
6. Regenerate types and validate the shipping set.

   ```bash
   npx @aura3d/cli@latest assets typegen
   npx @aura3d/cli@latest assets validate --asset helmet --source
   npx @aura3d/cli@latest assets validate --asset helmet --pbr   # PBR_* material warnings
   ```

   `--source` scans `src` for raw ids, URLs, and loader code, and lists
   `typedAssetUsages`. Add `--no-placeholders --require-license` for anything
   public. Refresh stale manifest bounds by re-adding the file. Every admitted
   entry needs a 64-character `sha256-...` `hash` and a `public/aura-assets/...`
   path: the production glTF bridge only accepts `createAssetProvenance(node.asset).source
   === "typed-aura-assets-manifest"`. Never omit `hash` in `defineAuraAssets(...)`
   or put unhashed duplicate GLBs in route-local `apps/<route>/public/aura-assets/`.
7. Mount typed keys via `model(assets.<name>, { targetMaxDimension, role })`
   (`targetHeight` only for upright humanoids; `handle.setAnimation({ clip, loop:
   true, speed })` on `skins > 0`). With no clean GLB, sculpt multi-part
   `@aura3d/engine` geometry (`primitives.extrude`, `primitives.lathe`,
   `geometry.define`, `geometry.multiMaterial`) — never 1-box placeholders or blurry single-mesh clay.

   Worked example: [preview under look](references/preview-under-look.md#grounded-placement-example).

8. Games and examples without a project manifest declare models with
   `defineModelAssets` (same-origin URL, `sha256`, license; `?models=0` falls
   back to a procedural stand-in) and never use an http(s) URL: the production
   bridge refuses it and the scene draws nothing. Never run `assets add`,
   `validate` or `typegen` from the Aura3D repo root while other work is open:
   they rewrite `aura.assets.json`, `src/aura-assets.ts` (a 100k-line diff) and
   `public/aura-assets/*`; admit a game's models from the game's own folder.
9. Hand off: fighters and games to `aura3d-browser-game`
   (`assets validate-game`), rigs and clips to `aura3d-character-animation`
   (`assets validate-animation`, `assets validate --skin`), release checks to
   `aura3d-evidence-review`.

## Reject a candidate when

- license, source page, author, or acquisition time is missing or temp-only;
- no material or texture evidence exists where the role expects texture;
- a character route claims animation but inspection shows `skins === 0` or no
  usable clips for skeletal look and silhouette motion;
- bounds are extreme, pivot is bad, or orientation is unknown and public APIs
  cannot correct it;
- the hash duplicates another asset without an explanation;
- a generated GLB has not been through `assets optimize --file in.glb --out
  out.glb --role prop` (role budgets: prop 6k, character 30k, hero or vehicle 40k
  vertices; textures capped at 1024 to 2048 px; 16-bit indices);
- it is placeholder-like, or only a generated thumbnail proves it is readable;
- `assets inspect --pbr` reports `PBR_PAINT_METALLIC` or `PBR_NORMAL_LOSSY_GLOSSY` on a visible glossy surface (a high-metalness painted body, or a JPEG normal map on paint, glass or chrome; `assets slim --allow-glossy` makes the second).

## Stop and report

- Search returns no clean auto-pullable candidate, or candidates fail the reject
  list: sculpt a multi-part, multi-material procedural `@aura3d/engine` assembly
  (`primitives.extrude`, `primitives.lathe`, `primitives.tube`, `geometry.define`,
  `geometry.multiMaterial`) or accept a user-supplied licensed GLB; use
  `assets generate` (dry run first, never from competitor frames) only when requested, and never drop 1-box placeholders.
- Search prints a source fetch warning (for example an HTTP 404): report it
  verbatim, label asset-dependent work `blocked`, and never treat fallback
  deep-links as auto-pullable.
- `assets validate --release` fails on provenance: keep the route `prototype`
  until durable evidence is added; never weaken the check.
- A needed key is absent from `src/aura-assets.ts` after typegen: fix the admission.

## References

- [Boundaries](../aura3d-core/references/boundaries.md)
- [Asset workflow](https://github.com/auraoneai/aura3d/blob/main/docs/agents/asset-workflow.md)
- [Asset selection](https://github.com/auraoneai/aura3d/blob/main/docs/agents/asset-selection.md)
- [Assets docs](https://auraone.ai/aura3d/docs/assets)
- [Previewing assets under a look](references/preview-under-look.md)
- [Generate, convert and post-process](references/generate-convert-post.md)
- [CLI reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md)
