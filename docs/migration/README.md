# Migration guides

Upgrade guides for existing Aura3D projects, plus the guide for porting three.js code. Read the ones that cover the versions you are crossing, oldest first. Per-release detail is in [`CHANGELOG.md`](../../CHANGELOG.md).

| Guide | Use it when |
|---|---|
| [`from-threejs.md`](from-threejs.md) | Porting a three.js or React Three Fiber project: migration templates, the `aura3d migrate three` codemod, `aura3d import-three`, the mapping table and what you finish by hand. |
| [`5-to-6.md`](5-to-6.md) | Moving from 5.x to 6.x: visual defaults (AO, SSR, contact-hardening shadows, bloom, grade) on by default, opt-out keys, readiness on the first complete frame. |
| [`6.1.md`](6.1.md) | Moving from 6.0 to 6.1 and later, including 6.5: new defaults, governor and TAA defaults, `defineStage`, deferred physics, the `migrate three` write mode. |
| [`4-to-5.md`](4-to-5.md) | Still on 4.x: removed root values and subpaths (B14, B15), the root `createGame` migration error, typed `renderer.backend`. Also published at `/docs/migration/4-to-5` on the site. |

Older guides (2.0, 4.0 to 4.1, 4.2.0, ECS and scripting subpaths, the 5.8.0 three.js parity changes, the 5.9.0 game upgrade plan) are kept for history under [`docs/archive/migration/`](../archive/migration/) and [`docs/archive/docs/migration/`](../archive/docs/migration/).
