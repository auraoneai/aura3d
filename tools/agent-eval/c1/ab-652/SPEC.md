# E1 A/B (Aura3D 6.5.1): exact signatures plus a screenshot, no done rule

Fixed before any model run; not edited after the first paid run. Item E1 of `docs/project/future-engine-work.md`.

- **Tasks:** C1 tasks 101 spider, 104 stacker, 109 product, plus 102 portal and 106 materials. The last two were picked before any run because they add two categories (effect, materials) and their probes are sound. 110 is out (its `pendulumMoves` probe is known to be defective) and 111 is out (cost). Task and follow-up text, probes, caps (40 + 15 turns) and rubric are the frozen C1 ones.
- **Runs:** 3 per task and arm, 30 in all. Same model (`claude-sonnet-5.5` through Prism), same seeds, both arms running at the same time.
- **Baseline arm (`e1-652-base`):** `@aura3d/engine`, `assets`, `cli` 6.5.1 from npm, docs and skills at `v6.5.1` (`make-docs.sh`: `AGENTS.md` is the one `create-aura3d` ships; four pages about working inside this repository are left out because they hold private paths). The tool description is the published CLI's own help wording: a text summary, PNG only with `--screenshot` (`AGENT_EVAL_RENDER_DESC=summary`).
- **Test arm (`e1-652-sigshot`):** the same packages and docs, with three differences:
  1. `signatures.md` is inserted in `llms.txt` before "Fast path". It is one general block, not written per task (its gaps were filled from what the 5.5.1 transcripts of these tasks looked up).
  2. Every `aura3d render` returns the screenshot as an image (`AGENT_EVAL_RENDER_SHOT=1`), and the tool description says so (the C1 wording).
  3. The CLI's done rule ("stop and finish; do not keep polishing", the `done` field) is taken out of the render report.
- **Where:** agents run on a Linux box. `aura3d render` there uses SwiftShader in both arms, at the canvas size, so an agent's screenshot is a true render of its scene without a GPU; the software frame rate is blanked in both arms. Scoring (build, probes, frames) runs on an Apple M6 with ANGLE Metal, one run at a time.
- **Rule:** ship only if all hold:
  1. median turns and median input tokens (task + follow-up) are both lower on at least 3 of 5 tasks;
  2. the number of runs passing every main check, and every follow-up check, is not lower;
  3. blind visual pairs (test vs baseline, same task and replicate, 3 judge calls, majority, ties half) give the test arm at least 50%, and its mean rubric score is not lower than the baseline's.
- **Invalid runs:** infrastructure errors only; those are re-run once. A valid run is never re-run.
- **Spend:** at most $120 at list price, including failed runs and judges. The runner stops launching at $108.
