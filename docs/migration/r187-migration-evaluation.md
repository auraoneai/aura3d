# Three.js r187: 100-program migration evaluation

This evaluates the first, unedited output of `aura3d migrate three` for
[WP17 and M1](../comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md).
It does not measure the difficulty or quality of a finished manual port, and it
is separate from WP17's held-out agent-authoring trial.

## Corpus and method

- [Corpus](./r187-corpus.csv): 100 distinct official runnable example pages
  from Three.js **0.187.0**, pinned at
  [`7e89746a687bb88271253698fa108b1dd59825d0`](https://github.com/mrdoob/three.js/tree/7e89746a687bb88271253698fa108b1dd59825d0)
  under the [MIT license](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/LICENSE).
  Selection was fixed before the first run and spans rendering (24), assets (18),
  animation (9), controls (8), shaders/compute (13), postprocessing (14),
  audio (5), and XR (9). MIT describes program source; it does not assert the
  license of every model, media file or texture referenced by the applications.
- The runner extracts each page's inline module verbatim and invokes the
  registered CLI handler with that file alone and `--write --report`. It
  keeps page markup upstream and does not add shims, edit the output, or drop
  failed ports. The per-port receipt includes the exact source URL and license,
  source/output hashes, full mapping rows, imports and diagnostics. Add
  `htmlLineOffset` to a mapping row's line to get its upstream HTML line.
- **Build** means esbuild bundled the emitted browser entry against this
  checkout's public source aliases, with the Three.js runtime forbidden. It
  is not a packed-consumer check. A JavaScript bundle can still contain free
  identifiers, so a separate TypeScript check inspects each entry alone for
  syntax and missing bindings before it can enter the ACR browser queue.
- **Run** is a separate gate. A missing build or static prerequisite is
  reported as blocked, not as a browser test result. Visual and behavioral
  equivalence are not inferred from parsing or bundling.

To reproduce from the Aura3D candidate checkout:

```sh
git clone --depth 1 --branch r187 https://github.com/mrdoob/three.js.git ../three-r187
pnpm install --frozen-lockfile
pnpm exec tsx --tsconfig tsconfig.base.json docs/migration/r187-evaluate.mjs ../three-r187 ../r187-eval-replay
```

Use a new output directory. The runner verifies the pinned Three.js revision
and version, retains every emitted module and successful bundle, and writes
`summary.json` and `results.jsonl`. It does not run a browser.
