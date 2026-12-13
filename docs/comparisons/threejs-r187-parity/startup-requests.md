# WP04: first-load requests

The renderer factory uses its default shader library and temporal history directly, without
awaiting separate imports on every renderer creation. This does not change the return type
of `createRenderer` or the synchronous render methods. The non-forward drawing modes still
load their own implementations on demand.

The baked neutral environment's loader now waits behind the same first-frame gate as the
decode. The analytic floor is available synchronously. The first submitted frame (or the
existing timeout if no frame arrives) releases the gate; an application that uses the
neutral environment still upgrades to the baked probe. This does not by itself eliminate
the neutral download from the full startup window.

Run `pnpm pack:check --r187-esbuild --candidate-plan <path> --retain-r187-cube` against exact
candidate archives. The static request count includes the document and all statically
reachable outputs; it is a lower bound, not a measurement of runtime imports. The six
additional WP04 profile entries report the static bytes and requests and list their asset
inputs. Session requests and time to first useful frame require browser evidence.

The remote cube probe counts successful responses and requires at most eight, exactly
`[212,94,27]` at the canvas center, and no optional or unexpected requests or browser errors.
Neither a successful bundle nor a red-dominant pixel alone establishes a pass.
