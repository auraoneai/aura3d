// Keep corpus.enc and its 32-byte raw key in separate trust domains.
// Only the evaluation controller needs the key. Never distribute it to workers.
import assert from "node:assert/strict";
import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const encryptedSeal = "6e7ffb005785ecdb93351f8c0e2a0e30ddfe55b30f5f9d9b9885b2db47f5850b";
export const corpusSeal = "601bb1bfdcbafbddb4be3a88346e887215b996bf38139d0131fba874460f72d3";

export function encryptedCorpus() {
  const bytes = readFileSync(new URL("corpus.enc", import.meta.url));
  assert.equal(hash(bytes), encryptedSeal, "encrypted task fixture changed");
  return bytes;
}

export function assertCorpus(tasks) {
  assert(Array.isArray(tasks) && tasks.length === 100, "expected 100 tasks");
  // Bind order, seeds, category, scene and every byte of each prompt independently
  // of run-specific package versions, model, documentation and device.
  assert.equal(hash(JSON.stringify(tasks)), corpusSeal, "W6 task corpus mismatch");
  assert.equal(new Set(tasks.map(t => t.seed)).size, 100);
  for (const category of ["creation", "change", "debugging", "porting"]) {
    assert.equal(tasks.filter(t => t.category === category).length, 25, category);
    for (const scene of new Set(tasks.map(t => t.scene))) {
      const n = tasks.filter(t => t.scene === scene && t.category === category).length;
      assert(n === 2 || n === 3, scene + " " + category);
    }
  }
}

export function readCorpus(key) {
  assert.equal(key.length, 32, "expected a raw 32-byte W6 key");
  const bytes = encryptedCorpus();
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  const plaintext = Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
  const tasks = JSON.parse(plaintext);
  assertCorpus(tasks);
  return tasks;
}
