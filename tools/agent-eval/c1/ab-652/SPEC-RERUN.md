# E1 rerun (Aura3D 6.5.2): the same A/B with a stacker probe that does not depend on luck

Fixed before any paid run of the rerun; not edited after it starts. The first A/B (`SPEC.md`, result in
`evidence/e1-652/ab/`) stays "not shipped"; none of its runs count here.

- **Same as `SPEC.md`:** tasks 101, 102, 104, 106, 109; 3 fresh runs per task and arm (30); model, route, caps, seeds, rubric,
  judge calls; `signatures.md` byte for byte (every line still type-checks against 6.5.2); both arms at the same time;
  scoring on the Apple M6 one run at a time, each score under `~/gpu.lock` with the scorer's time limit.
- **Version:** 6.5.2 went live (npm `latest`, tag `v6.5.2`) before this spec was frozen, so both arms use the published
  `@aura3d/engine`, `@aura3d/assets` and `@aura3d/cli` 6.5.2 and the `v6.5.2` docs (`make-docs.sh v6.5.2`), not 6.5.1. The
  rerun is therefore not a same-version repeat of the first A/B; the two are not pooled.
- **One change, in both arms:** the `stacker` probe (`../probes.mjs`) makes its first drop when the sliding slab crosses the
  middle of its swing, read from pixels, instead of at a fixed moment. The other drops and every other check are as before.
  The file is frozen with this spec; its SHA-256 is in `PROBE.sha256`, and the runner refuses to start if it differs.
- **Batches:** `e1-652-rr-base` and `e1-652-rr-sigshot`.
- **Probe check before freezing** (`evidence/e1-652/rerun/probe-check.json`): on the 30 retained first-round builds, software
  GL and the M6 GPU agree: the 6 working stackers pass `dropStacks` (16 GPU scores, 3 each for 4 of
  them and 2 each for the others; the first-round failure included); 9 broken variants (Space ignored, every drop misses, height never counted; 3 games each) fail it; 24 scenes of
  the other tasks fail it.
- **Rule:** ship only if all hold, as before:
  1. median turns and median input tokens (task + follow-up) are both lower on at least 3 of 5 tasks;
  2. runs passing every main check, and runs passing every follow-up check, are each not fewer than the baseline's;
  3. the test arm gets at least 50% of the blind pairs (ties half), and its mean rubric score is not lower.
- **Measurement failures:** a score that ends without a result (the scorer's time limit, a lost browser) is run once more; a
  second one is recorded as a measurement failure, and that run counts as failing. A completed score is never repeated,
  whatever it says. Infrastructure errors of an agent run are re-run once; a valid agent run never is.
- **Spend:** E1 in total at most $120 at list price, with $35.60 already used. The runner stops launching at $108.
