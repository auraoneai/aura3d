# @aura3d/navigation-recast

Navigation for Aura3D: navmesh generation, path queries, Detour crowds, tile-cache obstacles and navmesh serialization, backed by `recast-navigation@0.43.1`. It is optional: `recast-navigation` is an optional peer of `@aura3d/engine`, and the package is absent from apps that do not use navigation.

The root `navigation` namespace in `@aura3d/engine` (`navigation.bake`, `navigation.path`, `navigation.dispose`, `navigation.isAvailable`) loads this package on first use and covers bake-and-query. Import the package directly for crowds, obstacles, serialization and navmesh assets.

## Example

```ts
import { createRecastNavigation } from "@aura3d/navigation-recast";

const positions = [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10];
const indices = [0, 2, 1, 0, 3, 2];

async function main(): Promise<void> {
  const nav = await createRecastNavigation();
  const mesh = nav.generateSolo({ positions, indices }, { cs: 0.2, ch: 0.2 });
  const route = mesh.computePath([-8, 0, -8], [8, 0, 8]);
  console.log(route.success, route.points.length);

  const crowd = mesh.createCrowd(16, 0.6);
  const agent = crowd.addAgent([-8, 0, -8], { radius: 0.4, maxSpeed: 3 });
  crowd.requestMoveTarget(agent, [8, 0, 8]);
  crowd.update(1 / 60);
  console.log(crowd.agentStates()[0]?.position);

  const restored = nav.import(mesh.serialize()); // bake offline, import at runtime
  restored.dispose();
  crowd.dispose();
  mesh.dispose();
}
void main();
```

Static worlds should bake and serialize the navmesh offline, then import it at runtime; runtime generation is for procedural worlds.

## API

| Export | What it does |
| --- | --- |
| `createRecastNavigation(options?)` | Initializes the WASM runtime and returns a `RecastNavigation`. Fails with a message naming the missing package when `recast-navigation` is not installed; it never returns a no-op navigator. |
| `RecastNavigation` | `generateSolo(triangles, config)`, `generateTileCache(triangles, config)`, `import(bytes)`, `importAsset(navigationAssetRef, { verifyHash })` (fetches a typed `AuraAssetRef<"navigation">` and checks its SHA-256), `rawModule`. |
| `RecastNavMeshHandle` | `computePath(start, end)`, `createCrowd(maxAgents, maxAgentRadius)`, `serialize()`, `unsafeRecastNavMesh()`, `dispose()`. |
| `RecastCrowdHandle` | `addAgent`, `requestMoveTarget` / `setTarget`, `update(dt)`, `positions()`, `agentStates()`, `count()`, `unsafeRecastCrowd()`, `dispose()`. |
| `RecastTileCacheHandle` | `addCylinderObstacle`, `removeObstacle`, `update`, `serialize`, `navMesh`, `dispose()`. |

## Related

- [Physics: Navigation](../../docs/concepts/physics.md#navigation) for the root `navigation` namespace.
- [@aura3d/physics](../physics/README.md) for colliders and queries; navigation does not depend on the physics solver.

## Verification

`pnpm exec vitest run tests/unit/navigation-recast` covers generation, queries, serialization, crowd telemetry, lifecycle and the optional-dependency boundary.
