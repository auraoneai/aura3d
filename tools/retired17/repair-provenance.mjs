#!/usr/bin/env node
/**
 * Truthful provenance repair for retired-17 release validation.
 * Never fabricates URLs or timestamps:
 *  - idol/fal-generated: evidence + retrievedAt from the real .idol.json generation record
 *  - aura3d-original: in-repo authored/synthesized; evidence cites existing sourcePage, retrievedAt = git first-commit
 *  - aura3d-legacy: retired-portfolio curation; retrievedAt = git first-commit
 *  - objaverse: downloadUrl derived by the deterministic blob->resolve huggingface transform
 *  - researched external assets: RESEARCHED table below (sha256-verified downloads, hash-guarded)
 * Other external assets are reported, not repaired here.
 * Usage: node tools/retired17/repair-provenance.mjs [--write]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const ROUTE_RE = /turbo|aura-clash|blockfall|skyline|neon-swarm|aurora|gravity|courier|pulse|mech|vault|bank-shot|patrol|gallery|deep-rec|rooftop|neon-corridor/;

function* manifestPaths(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const p = path.join(dir, entry.name, 'aura.assets.json');
    if (existsSync(p)) yield p;
  }
}

function gitFirstCommit(relPath) {
  try {
    const out = execFileSync('git', ['log', '--diff-filter=A', '--follow', '-1', '--format=%aI', '--', relPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch { return null; }
}

const report = { repaired: 0, skippedExternal: [], errors: [], perFamily: {}, researched: { verified: [], localOnly: [], unresolved: [], corrections: [] } };
const bump = (fam) => { report.perFamily[fam] = (report.perFamily[fam] ?? 0) + 1; };

// ---------------------------------------------------------------------------
// Researched provenance for the external-family assets (admission agent, 2026-11-26).
// Every `downloadUrl` below was fetched on 2026-11-26 and the sha256 of the downloaded
// file (or of the named archive member) was compared with the bytes in the repo.
// An entry is applied only when the manifest `hash` still equals `expectHash`, so a later
// byte change cannot inherit a verification it never had.
// `status`:
//   verified   - sourcePage + downloadUrl checked against real bytes
//   local-only - asset is authored in this repository; the old external-looking record was wrong
//   unresolved - no truthful downloadUrl could be verified; reason recorded, gate keeps failing
// ---------------------------------------------------------------------------
const CC0 = { license: 'CC0-1.0', licenseName: 'CC0 1.0 Universal', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const CCBY = { license: 'CC-BY-4.0', licenseName: 'Creative Commons Attribution 4.0 International', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const VERIFIED_ON = '2026-11-26';
const pp = (id, cdn, libAt, sha) => ({
  status: 'verified',
  set: { ...CC0, sourcePage: `https://poly.pizza/m/${id}`, downloadUrl: `https://static.poly.pizza/${cdn}.glb`, author: 'Quaternius', attribution: 'Quaternius', sourceFamily: 'quaternius', retrievedAt: libAt, downloadVerified: true },
  evidence: `downloadUrl fetched ${VERIFIED_ON}; sha256 ${sha} matches ${sha === 'route' ? 'the route bytes' : 'the aura.library.json copy'}; retrievedAt from aura.library.json acquisition record.`
});
const kenneySfx = (pack, member, archive) => ({
  status: 'verified',
  set: { ...CC0, sourcePage: `https://kenney.nl/assets/${pack}`, downloadUrl: archive, author: 'Kenney', attribution: 'Kenney (www.kenney.nl)', sourceFamily: 'kenney', retrievedAt: '2026-06-06T17:21:03-07:00', downloadVerified: true },
  evidence: `downloadUrl archive fetched ${VERIFIED_ON}; member ${member} sha256 equals the route bytes. retrievedAt = git first-commit of the route copy (upper bound on acquisition). Manifest sourcePath assets/source/audio/... is not present in the repo; the public/aura-assets copy is the verified file.`
});
const KENNEY_IMPACT = 'https://kenney.nl/download-link/6173736574732f696d706163742d736f756e6473';
const KENNEY_PLATFORMER = 'https://kenney.nl/download-link/6173736574732f706c6174666f726d65722d6b6974';
const KENNEY_LINK_NOTE = 'kenney.nl/download-link/<id> is the stable endpoint the pack page uses to issue a short-lived signed archive URL (needs the page session cookie);';
const crate = (r) => [`${r}|quaterniusCubeCrate`, { expectHash: 'sha256-e0c4c5946b53ba314ec6e22bdb5d3329e4a2f0950b3c477a88e0d456d85baea8', ...pp('YAghI6GBls', '9b0c7d9b-344c-48d2-9a49-a59df0f4f838', '2026-10-07T10:22:45.576Z', 'route') }];
const wall = (r) => [`${r}|quaterniusWallModular`, { expectHash: 'sha256-052a5ff5a468c946dcfe170d907a0c4554a96c7f253c89ff54e72fdf048d22c6', ...pp('itasw0GWNf', '7da31d48-b414-4eae-a8d6-7a1c7c796078', '2026-10-07T10:22:48.523Z', 'route') }];

const RESEARCHED = new Map([
  crate('showcase-blockfall-reactor'), wall('showcase-blockfall-reactor'),
  crate('showcase-gallery-shift'), wall('showcase-gallery-shift'),
  crate('showcase-mech-hangar'), wall('showcase-mech-hangar'),
  crate('showcase-skyline-runner'),
  ['showcase-mech-hangar|quaterniusMech', { expectHash: 'sha256-d61427def92c18148eaa9cebbc0dbd26b8e55ea5d048293840165077180bd181', ...pp('o3Ps8z8ByP', 'a242e73b-6a40-4bd9-bfa9-ed1d8e49ea21', '2026-10-07T10:20:32.093Z', 'route'), correct: { sourcePage: 'https://poly.pizza/m/2l4L8G0Z0D' } }],
  ['showcase-mech-hangar|quaterniusRobotEnemyLarge', { expectHash: 'sha256-1d21ee204a8080897623171baadcd3b4b10fd24c9c959eae2a94c0042a5462d7', ...pp('mPDR0L5uKx', '86da7c34-9196-43b3-975d-db2325c83a65', '2026-10-07T10:22:27.560Z', 'route'), correct: { sourcePage: 'https://poly.pizza/m/9h2N2a0Z0Z' } }],
  ['showcase-mech-hangar|quaterniusRobotEnemyLargeGun', { expectHash: 'sha256-5c5f5b28c002592f590b23503c2cb98bf230293b165e56496d650bd6eeaafd9e', ...pp('mWojM4i2IH', '78e23275-cb6a-4ba3-ae5e-48a9b4ee2e65', '2026-10-07T10:22:28.511Z', 'route'), correct: { sourcePage: 'https://poly.pizza/m/6k0d0l0z0A' } }],
  ['showcase-mech-hangar|quaterniusRobotEnemy', { expectHash: 'sha256-22022ffcbd02af23172f4eb3caeab8ac52d0e3a70de36b5c9b3f6649ebc69287', ...pp('1gNo5ezvmr', '9c45ab2b-c46a-4319-bc2a-88d6dbbc8e42', '2026-10-07T10:22:26.470Z', 'd5d1de1481560415c9006dd1989c2dd09ee1b59955c43bcd8d331445a5e69cb7'), derivative: 'Route GLB is a locally repaired derivative; upstream download sha256 d5d1de14... equals assets/library/characters/robots-mechs/quaternius-robot-enemy.glb, route bytes differ by the local rig repair.' }],
  ['showcase-mech-hangar|quaterniusFlyingGunDrone', { expectHash: 'sha256-0266e14449e36aa1086a2cdb1d5d34aa50ff3880754ccb9dee9d99f395798dd2', ...pp('UDTM6X1y9a', '6d0889f1-0c3f-4f98-b011-fbcf6c79a93b', '2026-10-07T10:22:38.597Z', 'af82b5b458530b31ce9694cf0461649839e1e822a922203faa16f4c32c21e595'), derivative: 'Route GLB is a locally repaired derivative; upstream download sha256 af82b5b4... equals assets/library/vehicles/air-space-sea/quaternius-flying-gun-drone.glb, route bytes differ by the local rig repair.' }],
  ['aura-clash-showcase|auraClashDashSfx', { expectHash: 'sha256-72b589eadd41781257ac859e4f4d030222e623390e4a1a83f6d05329a6e026f1', ...kenneySfx('sci-fi-sounds', 'Audio/laserSmall_000.ogg', 'https://opengameart.org/sites/default/files/sci-fi_sounds.zip') }],
  ['aura-clash-showcase|auraClashJumpSfx', { expectHash: 'sha256-0fdc474d93f209debf1fc4ea77765a669dcb7676db31b4d8a0a509685bccf374', ...kenneySfx('sci-fi-sounds', 'Audio/thrusterFire_000.ogg', 'https://opengameart.org/sites/default/files/sci-fi_sounds.zip') }],
  ['aura-clash-showcase|auraClashKoSfx', { expectHash: 'sha256-3cb48d86dab63140cfb9aaeea4d4a6846abaca5831d157d8adbec0490da26343', ...kenneySfx('sci-fi-sounds', 'Audio/lowFrequency_explosion_000.ogg', 'https://opengameart.org/sites/default/files/sci-fi_sounds.zip') }],
  ['aura-clash-showcase|auraClashSpecialSfx', { expectHash: 'sha256-a56d95794cd732d6c2d66ce488c14cf557fe526c282897c9a77675c2bd9b77e6', ...kenneySfx('sci-fi-sounds', 'Audio/laserLarge_000.ogg', 'https://opengameart.org/sites/default/files/sci-fi_sounds.zip') }],
  ['aura-clash-showcase|auraClashDeniedSfx', { expectHash: 'sha256-46e67425d16339772e8d328fb36a49426c9467418686e11beeb71ff84b0f6433', ...kenneySfx('interface-sounds', 'Audio/error_001.ogg', 'https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip') }],
  ['aura-clash-showcase|auraClashDrawSfx', { expectHash: 'sha256-d21d0f0b782445db579d11e2506b24cd1ac9d664ee33aeaf807761aa7b6fd710', ...kenneySfx('interface-sounds', 'Audio/bong_001.ogg', 'https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip') }],
  ['aura-clash-showcase|auraClashUiConfirmSfx', { expectHash: 'sha256-063564703b6094d70718a3e787a55cc9141611e4ecd6b6637f8828f79b4a8c3a', ...kenneySfx('interface-sounds', 'Audio/confirmation_001.ogg', 'https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip') }],
  ['aura-clash-showcase|auraClashUiToggleSfx', { expectHash: 'sha256-ca1d2dde5f0b286abac4f070e23edab8f30927c8a533665cdf2ac6492a415e49', ...kenneySfx('interface-sounds', 'Audio/toggle_001.ogg', 'https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip') }],
  ['aura-clash-showcase|auraClashWinSfx', { expectHash: 'sha256-568967a3d9f8a8f6af54ea01729c4882284308f2a27d78c07ffd7ee0d6951661', ...kenneySfx('interface-sounds', 'Audio/confirmation_004.ogg', 'https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip') }],
  ['aura-clash-showcase|auraClashGuardSfx', { expectHash: 'sha256-a96f879fec0864a8938e0c745b6996a6c5679c16a234ce31a01cc995e8401003', ...kenneySfx('impact-sounds', 'Audio/impactMetal_medium_000.ogg', KENNEY_IMPACT), note: KENNEY_LINK_NOTE }],
  ['aura-clash-showcase|auraClashHitSfx', { expectHash: 'sha256-b33a8f14068aec24ec69ba85e5e87fdc41228975f6a1a3e44a6e7d6fc3d9f8d8', ...kenneySfx('impact-sounds', 'Audio/impactPunch_heavy_000.ogg', KENNEY_IMPACT), note: KENNEY_LINK_NOTE }],
  ['showcase-skyline-runner|kenneyPlatformerKitKey', { expectHash: 'sha256-2e9309616c56536495d96fee85e75def26b63354139d19533773f23900984986', status: 'verified',
    set: { ...CC0, sourcePage: 'https://kenney.nl/assets/platformer-kit', downloadUrl: KENNEY_PLATFORMER, author: 'Kenney', attribution: 'Kenney (www.kenney.nl)', sourceFamily: 'kenney', retrievedAt: '2026-10-13T21:31:46-07:00', downloadVerified: true },
    evidence: `${KENNEY_LINK_NOTE} archive fetched ${VERIFIED_ON}; member "Models/GLB format/key.glb" sha256 equals the route bytes. retrievedAt = git first-commit of the route copy.` }],
  ['showcase-skyline-runner|kenneyPlatformerKitStar', { expectHash: 'sha256-a102a1b961fe0932c98ca29200ee6becae711b42437f14d58703388114eeff3c', status: 'verified',
    set: { ...CC0, sourcePage: 'https://kenney.nl/assets/platformer-kit', downloadUrl: KENNEY_PLATFORMER, author: 'Kenney', attribution: 'Kenney (www.kenney.nl)', sourceFamily: 'kenney', retrievedAt: '2026-10-13T21:31:46-07:00', downloadVerified: true },
    evidence: `${KENNEY_LINK_NOTE} archive fetched ${VERIFIED_ON}; member "Models/GLB format/star.glb" sha256 equals the route bytes. retrievedAt = git first-commit of the route copy.` }],
  ['showcase-courier-rush|courierZoneAwning', { expectHash: 'sha256-97e715389628c95fcb33ae6d4776481a3efc46072723b6bc1e04dd5dc87141bf', status: 'verified',
    set: { ...CCBY, sourcePage: 'https://sketchfab.com/3d-models/e8720eef53cc4202a44657e28dfbda96', downloadUrl: 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-131/e8720eef53cc4202a44657e28dfbda96.glb', author: 'Pixel_Monster', attribution: '"Shop Awning" by Pixel_Monster (https://sketchfab.com/ar.jethin), CC BY 4.0', sourceFamily: 'objaverse', retrievedAt: '2026-08-21T22:45:26.134Z', downloadVerified: true },
    evidence: `downloadUrl fetched ${VERIFIED_ON}; sha256 equals the route bytes; Sketchfab API lists "Shop Awning" by ar.jethin under CC Attribution 4.0. retrievedAt from the original registration in commit 54fd11016.` }],
  ['showcase-courier-rush|courierZoneBollard', { expectHash: 'sha256-a696b2f70a052d887b4560138a6f6d80258d8c5cdfa520a6abccb4a5b0d6e412', status: 'verified',
    set: { ...CCBY, sourcePage: 'https://sketchfab.com/3d-models/9b2904585b5f4276982553f45d74c173', downloadUrl: 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-131/9b2904585b5f4276982553f45d74c173.glb', author: 'chriskujath2', attribution: '"bollard" by chriskujath2 (https://sketchfab.com/chriskujath2), CC BY 4.0', sourceFamily: 'objaverse', retrievedAt: '2026-08-21T22:45:24.572Z', downloadVerified: true },
    evidence: `downloadUrl fetched ${VERIFIED_ON}; sha256 equals the route bytes; Sketchfab API lists "bollard" by chriskujath2 under CC Attribution 4.0. retrievedAt from the original registration in commit 54fd11016.` }],
  ['showcase-gravity-post|gravityPostDockBeacon', { expectHash: 'sha256-171e21cba4f1cca3abeaaa58ec54c3e672274d719bd1e5a7318e3ef681c72a14', status: 'verified',
    set: { ...CCBY, sourcePage: 'https://sketchfab.com/3d-models/f23b484cda664f1cb91b4f62ea5ef8bf', downloadUrl: 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-054/f23b484cda664f1cb91b4f62ea5ef8bf.glb', author: 'DjalalxJay', attribution: '"Simple Satellite Low Poly Free" by DjalalxJay (https://sketchfab.com/djalalxjay), CC BY 4.0', sourceFamily: 'objaverse', retrievedAt: '2026-08-22T00:06:43.030Z', downloadVerified: true },
    evidence: `downloadUrl fetched ${VERIFIED_ON}; sha256 equals the route bytes; Sketchfab API lists the model under CC Attribution 4.0. retrievedAt from apps/showcase-gravity-post/scripts/register-models.mjs.`,
    correct: { license: 'CC0-1.0', author: 'AuraOne', sourceFamily: 'aura3d-legacy', sourcePage: 'https://github.com/auraoneai/aura3d' } }],
  ['showcase-gravity-post|gravityPlanetEarth', { expectHash: 'sha256-05a5aea99db8ab472487a06debc3b5d0b2cae7636a1a6b9ecfa40b7d1722ba23', status: 'verified',
    set: { license: 'LicenseRef-NASA-media-guidelines', licenseName: 'NASA Images and Media Usage Guidelines (generally not copyrighted; NASA name, insignia and endorsement restricted)', licenseUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/', sourcePage: 'https://science.nasa.gov/learn/heat/resource/earth-3d-model/', downloadUrl: 'https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/e/Earth_1_12756.glb', author: 'NASA Visualization Technology Applications and Development (VTAD)', attribution: 'NASA/VTAD. Used as planet visuals for fictional arcade wells; no NASA endorsement or real orbital simulation is implied.', sourceFamily: 'nasa', retrievedAt: '2026-09-08T01:14:32-07:00', downloadVerified: true },
    evidence: `downloadUrl fetched ${VERIFIED_ON}; sha256 equals the route bytes and apps/showcase-gravity-post/assets/nasa-planets/sources.json; retrievedAt = git first-commit of assets/nasa-planets/earth.glb (same bytes).`,
    correct: { license: 'CC0-1.0', author: 'AuraOne', sourceFamily: 'aura3d-legacy', sourcePage: 'https://github.com/auraoneai/aura3d' } }],
  ['showcase-gravity-post|gravityPostCourierSkiff', { expectHash: 'sha256-de425661aec1efca380432c908e44ec01d837e5c1e12cbfb00aca2085e6a6c7e', status: 'local-only',
    set: { ...CC0, sourcePage: 'https://github.com/auraoneai/aura3d/blob/main/apps/showcase-gravity-post/scripts/build-courier-skiff.py', author: 'Aura3D synthesis', attribution: 'Aura3D synthesis — original CC0 Gravity Post courier skiff', sourceFamily: 'aura3d-original', retrievedAt: '2026-09-01T10:09:00.000Z' },
    evidence: 'local-only authored asset: generated in Blender by apps/showcase-gravity-post/scripts/build-courier-skiff.py; bytes equal assets/candidates/gravityPostCourierSkiff.candidate.glb (git first-commit 2026-08-31); retrievedAt from scripts/register-models.mjs.',
    correct: { sourceFamily: 'aura3d-legacy', author: 'AuraOne' } }],
  ['showcase-aurora-lander|auroraLanderProbe', { expectHash: 'sha256-bff8e15b8a4004d6631f42d55d2b5d664b3fe77c1564c9fa7def85dcd61b40cd', status: 'local-only',
    set: { ...CC0, sourcePage: 'https://github.com/auraoneai/aura3d/blob/main/apps/showcase-aurora-lander/scripts/build-models.mjs', author: 'Aura3D synthesis', sourceFamily: 'aura3d-original', retrievedAt: '2026-08-24T00:00:14-07:00' },
    evidence: 'local-only authored asset: written by apps/showcase-aurora-lander/scripts/build-models.mjs; retrievedAt = git first-commit of the GLB.' }],
  ['showcase-aurora-lander|auroraPadBeacon', { expectHash: 'sha256-c94a5b6b45fa0c3d52fa5c9b3e863aaa37c540e1d9fb57ec09c46956f4af14ef', status: 'local-only',
    set: { ...CC0, sourcePage: 'https://github.com/auraoneai/aura3d/blob/main/apps/showcase-aurora-lander/scripts/build-models.mjs', author: 'Aura3D synthesis', sourceFamily: 'aura3d-original', retrievedAt: '2026-08-24T00:00:14-07:00' },
    evidence: 'local-only authored asset: written by apps/showcase-aurora-lander/scripts/build-models.mjs; retrievedAt = git first-commit of the GLB.' }],
  ['showcase-aurora-lander|auroraExtractionBayBackdrop', { expectHash: 'sha256-23ba59592c969605e2647a5120da3c7582fd433af2c00e308c0f4a75bd772ff7', status: 'local-only',
    set: { ...CC0, sourcePage: 'https://github.com/auraoneai/aura3d/blob/main/apps/showcase-aurora-lander/scripts/build-review-extraction-bay.mjs', author: 'Aura3D art pipeline (OpenAI image generation)', sourceFamily: 'aura3d-original', retrievedAt: '2026-08-31T20:22:12-07:00' },
    evidence: 'local-only generated asset: card GLB built in this repository by scripts/build-review-extraction-bay.mjs from an OpenAI-generated image (prompt: assets/aurora-extraction-bay.prompt.md); the source PNG is not in the repository and survives only embedded in the GLB. retrievedAt = git first-commit of the GLB.' }],
  ['showcase-aurora-lander|auroraExtractionLanderHero', { expectHash: 'sha256-4b12940e15ea6e51d0bc71b3382b0364526bb16bb29f60dd72e8f8fb1735a2e1', status: 'local-only',
    set: { ...CC0, sourcePage: 'https://github.com/auraoneai/aura3d/blob/main/apps/showcase-aurora-lander/scripts/build-review-extraction-lander.mjs', author: 'Aura3D art pipeline (OpenAI image generation)', sourceFamily: 'aura3d-original', retrievedAt: '2026-08-31T20:22:12-07:00' },
    evidence: 'local-only generated asset: card GLB built in this repository by scripts/build-review-extraction-lander.mjs from an OpenAI-generated image (prompt: assets/aurora-extraction-lander.prompt.md); the source PNG is not in the repository and survives only embedded in the GLB. retrievedAt = git first-commit of the GLB.' }],
  ['aura-clash-showcase|auraClashSpectatorCard', { expectHash: 'sha256-a5b562b8a8880185033397fd751c5919801abe8dc4146ad166d02206eeac9a68', status: 'local-only',
    set: { retrievedAt: '2026-09-08T07:06:46-07:00', sourceFamily: 'aura3d-original' },
    evidence: 'local-only generated asset: spectator card produced in this repository from an OpenAI-generated image (prompt: apps/showcase-blockfall-reactor/assets/blockfall-reactor-mechanic.prompt.md) and registered by apps/aura-clash-showcase/scripts/register-assets.mjs; the card build script and source PNG are not in the repository. retrievedAt = git first-commit of the GLB.',
    correct: { sourceFamily: 'Aura3D Blockfall Reactor generated set dressing' } }],
  ['showcase-skyline-runner|showcaseKenneyOobiPlatformerHero', { expectHash: 'sha256-3f82114135cdf4b627d463901308eb0dcf4bbbb10f1958f044eaa42160ad5df5', status: 'unresolved',
    set: { sourceFamily: 'kenney', retrievedAt: '2026-10-09T17:05:16.221Z', downloadVerified: false },
    reason: 'Bytes are a Blender re-export (generator "Khronos glTF Blender I/O v5.1.19") of Kenney Platformer Kit character-oobi.glb: same mesh name and 25 clip names, but the current pack file (UnityGLTF, sha256 42cb1889...) differs and no archived download reproduces sha256 3f821141. aura.library.json cites https://kenney.nl/assets/characters, which returns 404.' }],
  ['aura-clash-showcase|auraClashPlayerRig', { expectHash: 'sha256-3318d671632878ed27b8af6de88c6e5ca647e0d4a04cf03780d555fa07cec087', status: 'unresolved',
    set: { retrievedAt: '2026-10-07T10:22:23.065Z', downloadVerified: false },
    reason: 'Composite rig: Quaternius "Modular Character Outfits - Fantasy" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + "Universal Animation Library" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match).' }],
  ['aura-clash-showcase|auraClashRivalRig', { expectHash: 'sha256-c8d844dc4a70bc5d548c1bdd5c20c7a2f336529088fd350098431adf87cdf13b', status: 'unresolved',
    set: { retrievedAt: '2026-10-07T10:22:24.337Z', downloadVerified: false },
    reason: 'Composite rig: Quaternius "Modular Character Outfits - Fantasy" (https://quaternius.itch.io/modular-character-outfits-fantasy, CC0) + "Universal Animation Library" (https://quaternius.itch.io/universal-animation-library, CC0). Both pages are live, but itch.io serves name-your-own-price downloads through session-bound, expiring links, and the combined GLB cannot be reproduced from an upstream file, so there is no verifiable downloadUrl. retrievedAt from aura.library.json (bytes match).' }],
  ['aura-clash-showcase|arenaNeonDowntownTextured', { expectHash: 'sha256-312f2320db1f8c7057a5f3e90ee10fa7ff2f16acd8e14460fdb6041a8e985af1', status: 'unresolved', replacementPlanned: true,
    set: { downloadVerified: false, replacementPlanned: true },
    reason: 'replacementPlanned (lane-l2 idol set piece). quaternius.com/packs/ultimatedowntownpack.html exposes no direct archive link (it links to Patreon only), and the textured arena GLB is a local assembly that matches no upstream file. aura.library.json retrievedAt 2026-10-09T00:00:00Z is a rounded placeholder and was not copied.' }],
  ['aura-clash-showcase|arenaRooftopBuilding', { expectHash: 'sha256-3e351f481bf801e63cef696fc1b6127516cbf63dc737244072dda348551e1319', status: 'unresolved', replacementPlanned: true,
    set: { downloadVerified: false, replacementPlanned: true },
    reason: 'replacementPlanned (lane-l2 idol set piece). Source GLB is untracked in git, not in aura.library.json, and quaternius.com/packs/ultimatedowntownpack.html exposes no direct archive, so neither a downloadUrl nor an acquisition timestamp can be verified.' }]
]);

function applyResearched(routeDir, asset) {
  const entry = RESEARCHED.get(`${routeDir}|${asset.id}`);
  if (!entry) return false;
  const p = asset.provenance;
  const key = `${asset.id} (${routeDir})`;
  if (asset.hash !== entry.expectHash) { report.errors.push(`${key}: hash drift ${asset.hash} != researched ${entry.expectHash}; not applied`); return true; }
  for (const [field, wrong] of Object.entries(entry.correct ?? {})) {
    if (p[field] === wrong) report.researched.corrections.push({ route: routeDir, id: asset.id, field, from: wrong, to: entry.set[field] ?? null });
  }
  let changed = false;
  for (const [field, value] of Object.entries(entry.set)) {
    if (p[field] !== value) { p[field] = value; changed = true; }
  }
  p.evidence = p.evidence ?? [];
  const lines = [entry.evidence, entry.derivative, entry.note, entry.reason && `provenance unresolved: ${entry.reason}`].filter(Boolean);
  for (const line of lines) if (!p.evidence.includes(line)) { p.evidence.push(line); changed = true; }
  if (entry.status === 'unresolved' && p.unresolvedReason !== entry.reason) { p.unresolvedReason = entry.reason; changed = true; }
  const bucket = entry.status === 'verified' ? 'verified' : entry.status === 'local-only' ? 'localOnly' : 'unresolved';
  report.researched[bucket].push(key);
  return changed;
}

for (const mf of [...manifestPaths('apps'), ...manifestPaths('examples')]) {
  if (!ROUTE_RE.test(mf)) continue;
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  const base = path.dirname(mf);
  let dirty = false;
  for (const asset of manifest.assets ?? []) {
    const p = asset.provenance;
    if (!p) continue;
    if (RESEARCHED.has(`${base.split('/').pop()}|${asset.id}`)) {
      if (applyResearched(base.split('/').pop(), asset)) dirty = true;
      continue;
    }
    const needsDl = !p.downloadUrl;
    const needsRt = !p.retrievedAt;
    if (!needsDl && !needsRt) continue;
    const fam = p.sourceFamily ?? 'unknown';

    if (fam === 'idol') {
      // find generation spec: same dir/basename with .idol.json, also try stripping .animated
      const sp = p.sourcePath ?? '';
      const baseName = sp.split('/').pop().replace(/\.animated\.glb$/, '').replace(/\.glb$/, '');
      const candidates = [
        sp.replace(/\.glb$/, '.idol.json'),
        sp.replace(/\.animated\.glb$/, '.idol.json'),
        `assets/idol/${baseName}.idol.json`,
        `assets/motion/${baseName}.idol.json`
      ].map((c) => path.join(base, c));
      const specPath = candidates.find((c) => c.endsWith('.idol.json') && existsSync(c));
      if (!specPath) { report.errors.push(`${asset.id}: idol spec missing (${sp})`); continue; }
      const spec = JSON.parse(readFileSync(specPath, 'utf8'));
      const relSpec = path.relative(base, specPath);
      if (!spec.generatedAt) { report.errors.push(`${asset.id}: idol spec lacks generatedAt`); continue; }
      if (needsRt) p.retrievedAt = spec.generatedAt;
      p.evidence = p.evidence ?? [];
      const marker = 'local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.';
      if (!p.evidence.some((e) => e.includes('local-only generated asset'))) p.evidence.push(marker);
      if (!p.evidence.includes(relSpec)) p.evidence.unshift(relSpec);
      if (!p.generation && (spec.generator || spec.prompt)) {
        p.generation = {
          provider: 'fal',
          providerCli: spec.generator ?? 'aura3d assets generate --provider idol',
          ...(spec.ledger?.taskId ? { taskId: spec.ledger.taskId } : {}),
          operation: spec.rig ? 'image-to-3d-rigged' : 'image-to-3d',
          ...(spec.prompt ? { promptHash: undefined } : {})
        };
        if (!p.generation.taskId) delete p.generation.taskId;
        if (!p.generation.promptHash) delete p.generation.promptHash;
      }
      dirty = true; bump('idol'); report.repaired += 1;
    } else if (fam === 'aura3d-original' || fam === 'aura3d-legacy') {
      const sp = p.sourcePath ?? '';
      const relFile = path.join(base, sp);
      const gitPath = path.relative(process.cwd(), relFile);
      const ts = needsRt ? gitFirstCommit(gitPath) : null;
      if (needsRt && !ts) { report.errors.push(`${asset.id}: no git first-commit for ${gitPath}`); continue; }
      if (needsRt) p.retrievedAt = ts;
      p.evidence = p.evidence ?? [];
      const marker = fam === 'aura3d-original'
        ? 'local-only authored asset: produced in this repository; the in-repo generator/source and output file are the durable acquisition record.'
        : 'local-only legacy asset: originally authored for the retired AuraOne portfolio and curated in this repository; the in-repo file is the durable acquisition record.';
      if (!p.evidence.some((e) => e.includes('local-only'))) p.evidence.push(marker);
      dirty = true; bump(fam); report.repaired += 1;
    } else if (fam === 'objaverse' && needsDl) {
      const page = p.sourcePage ?? '';
      const m = page.match(/^(https:\/\/huggingface\.co\/datasets\/[^/]+\/[^/]+)\/blob\/(.+)$/);
      if (!m) { report.errors.push(`${asset.id}: objaverse sourcePage not a blob URL`); continue; }
      p.downloadUrl = `${m[1]}/resolve/${m[2]}`;
      if (needsRt) {
        const ts = gitFirstCommit(path.relative(process.cwd(), path.join(base, p.sourcePath ?? '')));
        if (ts) p.retrievedAt = ts;
      }
      dirty = true; bump('objaverse'); report.repaired += 1;
    } else {
      report.skippedExternal.push(`${asset.id} (${fam}) in ${mf.split('/')[1]}`);
    }
  }
  if (dirty && WRITE) writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
}
const researchedSummary = { verified: report.researched.verified.length, localOnly: report.researched.localOnly.length, unresolved: report.researched.unresolved, corrections: report.researched.corrections };
console.log(JSON.stringify({ mode: WRITE ? 'write' : 'dry-run', ...report, researched: researchedSummary, skippedCount: report.skippedExternal.length, skippedExternal: report.skippedExternal.slice(0, 10) }, null, 1));
