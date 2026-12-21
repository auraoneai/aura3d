# @aura3d/scripting

Gameplay logic for Aura3D without a physics or render dependency: behaviors
with start/fixed/update/destroy phases, state machines, behavior trees, GOAP
and HTN planners, utility AI, decision trees, perception sensors, deterministic
weapon and wave samplers, and a typed visual-scripting graph with a node
catalog and executor.

Import it as `@aura3d/scripting` or, from the published engine, as
`@aura3d/engine/scripting` (same exports). The package has no dependencies.

## Example

```ts
import {
  BehaviorAction, BehaviorCondition, BehaviorHost, BehaviorSequence, BehaviorSystem, BehaviorTree,
  Blackboard, State, StateMachine, createVisualNode, createVisualScriptingGraph, type Behavior
} from "@aura3d/engine/scripting";

// Behaviors attached to a host, run by a system.
const system = new BehaviorSystem();
const host = new BehaviorHost({ target: { name: "spinner" } });
let angle = 0;
const spin: Behavior = { onUpdate: (ctx) => { angle += ctx.deltaSeconds; } };
host.attach(spin);
system.registerHost(host);
await system.update({ deltaSeconds: 1 / 60 });

// State machine over a blackboard.
const machine = new StateMachine(new Blackboard())
  .addState(new State("idle").addTransition("chase", (b) => b.get<boolean>("seen", false)))
  .addState(new State("chase"));
machine.start("idle");
machine.set("seen", true);
machine.update(0.016).currentState; // "chase"

// Behavior tree.
const tree = new BehaviorTree(new BehaviorSequence("attack", [
  new BehaviorCondition("in-range", (c) => c.blackboard.get("distance", 10) < 2),
  new BehaviorAction("swing", () => "success")
]));
tree.tick(0.016).status; // "failure" until distance < 2

// Visual graph: const -> add, executed in dependency order.
const graph = createVisualScriptingGraph({
  nodes: [createVisualNode("const", "five", { value: 5 }), createVisualNode("add", "sum")],
  edges: [{ fromNode: "five", fromPort: "out", toNode: "sum", toPort: "in" }]
});
const result = graph.attach();
result.values.get("sum.out"); // 5
graph.roundTrip().stable;     // true
```

## What is in the package

| Area | Exports |
| --- | --- |
| Behaviors | `Behavior` (`onStart`, `onFixedUpdate`, `onUpdate`, `onDestroy`), `BehaviorHost`, `BehaviorRegistry`, `BehaviorSystem` (`update`, `fixedUpdate`, `setService`, captured `errors`), `ScriptContext` (`phase`, `deltaSeconds`, `getService`) |
| State and trees | `StateMachine`, `State`, `Blackboard`, `BehaviorTree`, `BehaviorSequence`, `BehaviorSelector`, `BehaviorCondition`, `BehaviorAction`, `DecisionTree` |
| Planning and AI | `GOAPPlanner`, `GOAPAction`, `WorldState`, `HTNPlanner`, `HTNTask`, `UtilityAI`, `UtilityAction`, `UtilityConsideration`, `PerceptionSensor` |
| Deterministic game samplers | `sampleWeaponBurst`, `sampleFpsWeaponCycle`, `sampleFpsEnemyTactics`, `sampleFpsLevelLayout`, `sampleFpsHudOverlay`, `sampleSpaceShooterWave`, `samplePowerUpEffect` |
| Visual graph | `VisualNode`, `VisualPort`, `validateNode`, `VisualGraph`, `validateGraph`, `serializeGraph`, `deserializeGraph`, `VisualGraphExecutor` |
| Node catalog | `createVisualNode`, `getVisualNodeDefinition`, `listVisualNodeDefinitions`, `listVisualScriptingNodeCatalog`, `serializeVisualNodeCatalog`, `animationVisualNodeDefinitions`, `animationNodeCategories` |
| Graph helpers | `createVisualScriptingGraph` (validate, then `attach` and `roundTrip`), `attachVisualScriptingGraph`, `roundTripVisualScriptingGraph`, `createVisualNodeForGraph`, `createVisualGameplayState`, `applyVisualGameplaySideEffects` |

Port types are `flow`, `number`, `boolean`, `string`, `object` and `any`.
`validateGraph` rejects unknown ports, type mismatches and cycles.

The node catalog groups kinds into categories: `value`, `math`, `logic`,
`flow`, `debug`, `runtime`, `input`, `animation`, `physics`, `combat`,
`scene`, `dialogue`, `audio`, `timing`, `publishing`, `camera`, `ai`, `game`
and `evidence`. Examples: math (`add`, `clamp`, `lerp`), flow (`branch`,
`sequence`, `forRange`, `gate`), input (`pressed`, `axis`, `combo`), animation
(`playClip`, `crossFade`, `setMorphTarget`), physics (`raycast`, `overlap`,
`jump`), combat (`openHitbox`, `applyDamage`), camera (`follow`, `shake`,
`cutTo`), AI (`runBehaviorTree`, `planGoap`, `scoreUtility`), game
(`setState`, `addScore`, `spawnWave`). Call `listVisualNodeDefinitions()` for
the full list with ports.

The executor computes values and records side effects (for example
`game.score.add`); it does not move scene nodes itself. Fold the side effects
into your game state with `applyVisualGameplaySideEffects` or your own handler.

## Relation to the rest of Aura3D

- The `@aura3d/engine/game` genre kits and `createGame` run their own fixed-step
  loops; use scripting for enemy AI, state machines and authored graphs inside
  them.
- [`@aura3d/editor-runtime`](https://github.com/auraoneai/aura3d/blob/main/packages/editor-runtime/README.md)
  `EditorPluginHost` can register visual scripting nodes for an editor UI.

## Verification

`packages/scripting/tests/scripting.test.ts`, `tests/unit/scripting/*.test.ts`,
`tests/unit/workstream5-input-audio-scripting-editor.test.ts`,
`tests/integration/scripting-scene-ecs.test.ts`, and the browser specs
`tests/browser/scripting-browser.spec.ts`, `part-o2-visual-scripting.spec.ts`
and `visual-scripting-105.spec.ts`.
