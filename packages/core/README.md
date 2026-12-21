# @aura3d/core

The lowest layer of Aura3D: a browser-independent engine lifecycle with a phased scheduler, deterministic fixed-step time, typed events, diagnostics counters, logging, task queues, disposable resource scopes and versioned save data. It has no dependencies and no DOM, renderer, scene or physics code.

Published on npm as `@aura3d/core` (single `.` export). Most apps never import it: `createAuraApp` from `@aura3d/engine` owns its own frame loop (see [engine lifecycle](../../docs/concepts/engine-lifecycle.md)). Use `@aura3d/core` when you build your own runtime, tool or headless simulation on Aura3D primitives, or when you need deterministic timing outside an app.

## What it provides

| Area | Exports |
|---|---|
| Lifecycle | `Engine` (plugins via `use`, `init`, `start`, `stop`, `step`, `dispose`, `state`), `EnginePlugin`, `EngineState`, `EngineEvents` |
| Configuration | `EngineConfig`, `resolveEngineConfig`, `ResolvedEngineConfig` (`targetFPS`, `fixedDelta`, `maxDelta`, `maxFixedSteps`, `timeScale`, `autoStart`) |
| Scheduling | `Scheduler`, `SystemPhase` (`Platform`, `Tasks`, `Fixed`, `Update`, `Scene`, `Render`, `Present`, `Cleanup`), `ScheduledTask` (with `dependsOn`), `SchedulerContext` |
| Frame loop and time | `EngineLoop` (manual or `requestAnimationFrame` mode), `FrameContext`, `FixedStepAccumulator`, `Time`, `TimeSnapshot`, `FrameTimer` (returned by `Engine.timer()`) |
| Work and events | `TaskQueue` (flushed in the `Tasks` phase), `EventBus` (`on`, `once`, `off`, `emit`) |
| Diagnostics and logging | `Diagnostics` (`increment`, `gauge`, `begin`/`end` timers, `snapshot`), `Logger` (levels, sinks, rate limiting) |
| Resource ownership | `DisposableStack`, `ResourceScope` (child scopes, `leakSnapshot`), `isDisposable` |
| Save data | `VersionedSchema`, `MigrationRegistry`, `SaveSlot` |
| Errors | `ValidationError`, `LifecycleError`, `ResourceError`, `EngineError` |
| Render-worker assets | `installWorkerAssetsFromUrl`, `currentWorkerAssets`, `workerUrlWithAssets`, `AuraWorkerAssetUrls` (URLs for the decoders and data a render worker loads) |

## Example: a deterministic engine with a fixed-step system

```ts
import { Engine, SystemPhase } from "@aura3d/core";

const engine = new Engine({ fixedDelta: 1 / 60, maxFixedSteps: 4 });
let ticks = 0;

engine.use({
  id: "counter",
  init(e) {
    e.scheduler.add({ id: "physics", phase: SystemPhase.Fixed, run: () => { ticks += 1; } });
    e.scheduler.add({ id: "log", phase: SystemPhase.Update, dependsOn: [], run: () => e.diagnostics.gauge("ticks", ticks) });
  },
  dispose() { ticks = 0; }
});

async function main(): Promise<void> {
  await engine.init();
  const frame = await engine.step(1 / 30); // two fixed steps, then Update
  console.log(frame.fixedSteps, frame.time.elapsed, engine.state);
  await engine.dispose();
}
void main();
```

## Timing a custom frame loop

Use `Engine.timer()` when the host already drives animation frames. Feed it timestamps in milliseconds once per frame; systems then read the same delta and elapsed time in seconds.

```ts
import { Engine } from "@aura3d/core";

const timer = Engine.timer().setTimescale(0.5);
timer.update(1000); // first sample establishes the baseline
timer.update(1020);
console.log(timer.getDelta()); // 0.01
timer.reset(); // keep elapsed time and rebase on the next sample
timer.dispose();
```

In a browser, `timer.connect(document)` skips time spent in hidden tabs; `dispose()` removes that listener.

## Lifecycle contract

An `Engine` starts in `created`; plugins can only be registered there (`PLUGIN_AFTER_INIT`, `DUPLICATE_PLUGIN` otherwise). `init()` moves through `initializing` to `initialized`, calling plugin `init` in registration order. If one fails, the plugins already initialized are disposed in reverse order and the engine moves to `failed`.

`start()` is valid from `initialized` or `stopped` and moves to `running`; `stop()` moves back to `stopped`. `step(delta)` initializes a `created` engine first, then runs one deterministic frame from `initialized`, `running` or `stopped`.

Each frame runs the phases in this order: `Platform`, `Tasks`, queued `TaskQueue` work, `Fixed` (once per accumulated fixed step, capped by `maxFixedSteps`), `Update`, `Scene`, `Render`, `Present`, `Cleanup`. The scheduler rejects duplicate task ids, dependency cycles and cross-phase dependencies.

`dispose()` is idempotent: it stops a running engine, disposes plugins and engine-owned `ResourceScope` entries, clears events and moves to `disposed`. Disposal errors are reported together as an `AggregateError`.

## Related

- [`@aura3d/math`](../math/README.md), [`@aura3d/scene`](../scene/README.md) and [`@aura3d/ecs`](../ecs/README.md) build on this package.
- [Engine lifecycle](../../docs/concepts/engine-lifecycle.md): how `createAuraApp` runs frames.
- [API surface map](../../docs/agents/api-surface.md): every published `@aura3d/engine` entry point.

Tests: `tests/unit/core/`, `tests/integration/engine-loop.test.ts`, `tests/browser/core-raf-loop.spec.ts`.
