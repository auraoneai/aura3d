import { buildScene, measureGates, sampleFrame } from "./fixture.mjs";
import { distance, list } from "../B06/paired.mjs";

// This is the separate forest run from the production target input. A B09
// shadow pass count cannot establish how the original forest performed.
function forestDraws(data, record) {
  const pair = data?.forest;
  if (!/^[0-9a-f]{40}$/.test(record.candidate) ||
      !["lockfileSha256","tarballSetSha256"].every(k => /^[0-9a-f]{64}$/.test(record[k])) ||
      !["candidate","lockfileSha256","tarballSetSha256","comparator"].every(k => data?.[k] === record[k]) ||
      data.comparator !== "0.187.0" || pair?.pixelsMatched !== true ||
      !/^[0-9a-f]{64}$/.test(pair.aura?.workloadSha256) || pair.aura.workloadSha256 !== pair.three?.workloadSha256 ||
      !Number.isSafeInteger(pair.aura.triangles) || pair.aura.triangles <= 0 ||
      pair.aura.triangles !== pair.three.triangles || !["aura","three"].includes(record.arm))
    throw new Error("missing or mismatched B09 legacy forest evidence");
  return pair[record.arm].draws;
}

// The visual attachment stores a category, not the 10,000 instance IDs. Use
// independent frustum centers for expected IDs and actual submission telemetry
// for membership. Never allow a later draw to erase an earlier false cull.
export function createGateReader(seq) {
  const scene = buildScene({ ...seq, origin: 0 });
  const expectedVisibleIds = [], submittedIds = [], uploads = [];
  let next = 0, worst = -1, local, rebased, legacyForestDraws;
  return {
    push({ frame, record, sample, reference }) {
      if (frame !== next || sample.width !== reference.width || sample.height !== reference.height ||
          sample.ids.length !== sample.width * sample.height || reference.ids.length !== sample.ids.length)
        throw new Error("unpaired or out-of-order B09 capture");
      const t = record.telemetry;
      if (t?.index !== frame || t.unknownWrites !== 0 || t.unknownCommands ||
          !Number.isSafeInteger(t.shadowDraws) || t.shadowDraws < 1) throw new Error("unverified B09 submission");
      if (!reference.ids.includes(1) || !sample.ids.includes(1)) throw new Error("missing B09 visible instance mask");
      const state = sampleFrame(frame, { ...seq, origin: 0, width: sample.width, height: sample.height,
        resizeWidth: sample.width, resizeHeight: sample.height });
      const { points } = scene.controls(state);
      const submitted = new Set(list(t.submittedIds, "B09 submitted IDs"));
      if (submitted.size !== t.submittedIds.length) throw new Error("duplicate B09 submission");
      const visible = new Set(points.map(p => p.id));
      for (const id of submitted) {
        if (!Number.isInteger(id) || id < 1 || id > 10000) throw new Error("invalid B09 submitted ID");
      }
      // Keep the first observation and every miss, discarding hits after the
      // first. Frame-qualified IDs preserve the exact sequence-wide miss count.
      const offset = frame * 10000;
      if (!frame) submittedIds.push(submitted.values().next().value);
      for (const { id } of points) {
        if (!submitted.has(id)) expectedVisibleIds.push(offset + id);
        else if (!expectedVisibleIds.length) {
          expectedVisibleIds.push(offset + id);
          submittedIds.push(offset + id);
        }
      }
      const a = list(t.localPixels, "B09 local pixels"), b = list(t.rebasedPixels, "B09 10 km pixels");
      if (a.length !== b.length || a.length !== submitted.size) throw new Error("unpaired B09 projections");
      for (let i = 0; i < a.length; i++) {
        const error = distance(a[i], b[i], 2);
        if (visible.has(t.submittedIds[i]) && error > worst) {
          worst = error;
          local = [...a[i]];
          rebased = [...b[i]];
        }
      }
      for (const { bytes, changedBytes } of list(t.uploads, "B09 upload spans")) {
        if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(changedBytes) ||
            changedBytes < 0 || changedBytes > bytes) throw new Error("invalid B09 upload");
        if (!uploads.length || changedBytes === 0) uploads.push({ bytes, changedBytes });
      }
      if (frame === 239) legacyForestDraws = forestDraws(seq.legacyForest, record);
      next++;
    },
    finish() {
      if (next !== 240) throw new Error("incomplete B09 sequence");
      return measureGates({ expectedVisibleIds, submittedIds, localPixels: [local], rebasedPixels: [rebased],
        uploads, legacyForestDraws });
    }
  };
}
