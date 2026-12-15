// Evaluation controller: node prepare.mjs settings.json private-key-file private-manifest.json
// Settings supply gitSha, comparatorSha, model, device, runId, orderSeed, wallMs,
// heldOut, usedForTuning, docs and excludedPromptHashes for all solved and tuning prompts (see run.mjs).
// Store stdout separately before dispatch. Never feed the manifest into tuning.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { THREE_R187_VERSION } from "../shared/arms.mjs";
import { readCorpus } from "./corpus.mjs";
import { openManifest } from "./run.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export function prepare(settings, key, output) {
  const fields = ["gitSha", "comparatorSha", "model", "device", "runId", "orderSeed", "wallMs",
    "heldOut", "usedForTuning", "docs", "excludedPromptHashes"];
  assert.deepEqual(Object.keys(settings).sort(), fields.sort(), "unexpected or missing W6 settings");
  const bytes = JSON.stringify({
    schema: "aura3d.w6/1", three: THREE_R187_VERSION,
    manifestSha256: hash(readFileSync(new URL("../visual/manifest.json", import.meta.url))),
    ...settings, tasks: readCorpus(key)
  });
  const seal = hash(bytes);
  openManifest(bytes, seal);
  writeFileSync(output, bytes, { mode: 0o600, flag: "wx" });
  return seal;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [settings, key, output] = process.argv.slice(2);
  console.log(prepare(JSON.parse(readFileSync(settings)), readFileSync(key), output));
}
