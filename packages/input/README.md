# @aura3d/input

Device input for Aura3D: keyboard, pointer (mouse, pen, touch, wheel) and gamepad devices that produce one immutable `InputSnapshot` per frame, rebindable action maps, gestures, fighting-game combo detection, input recording and replay, virtual touch joysticks and genre touch layouts, haptics, pointer-capture leases, picking rays and an injectable WebXR session controller.

Published on npm as `@aura3d/input` (depends on `@aura3d/math` and `@aura3d/scene`); app code imports the same module from `@aura3d/engine/input`.

How apps usually reach input:

- **Root app:** `app.input({ actions })` on a `createAuraApp` app returns a game-input controller bound to the canvas; `interactions.*` scene nodes (`orbit`, `pointer`, `keyboard`, `hover`, `dragVector`, ...) handle picking and camera input declaratively.
- **Game runtime:** `@aura3d/engine/game` wraps this package in its game input, HUD and touch controls.
- **This package directly:** for custom loops, tools, replays and controls (`@aura3d/controls` reads `InputSnapshot`s from here).

## What it provides

| Area | Exports |
|---|---|
| Frame input | `InputSystem` (`attach`, `update(gamepads)`, `endFrame`, `snapshot`, `actions`, `dispose`), `InputSnapshot` (`key(code)`, `button(n)`, `gamepadButton(pad, n)`, `pointer`, `keys`), `ButtonState` (`down`, `pressed`, `released`) |
| Devices | `KeyboardDevice`, `PointerDevice`, `GamepadDevice` (alias `GamepadInput`) |
| Actions | `ActionMap` (`bind`, `bindAxis`, `rebind`, `unbind`, `down`, `pressed`, `released`, `axis`, `serializeBindings`, `restoreBindings`, `findConflicts`, `onChange`); bindings for keys, key chords, pointer buttons, gamepad buttons and axes |
| Value shaping | `processInputValue`, `InputValueProcessor` (`deadzone`, `scale`, `invert`, `clamp`, `exponential`) |
| Gestures and combos | `GestureRecognizer` (alias `GestureControls`), `ComboDetector` |
| Record and replay | `InputRecorder`, `InputPlayback`, `parseInputRecording` |
| Touch | `VirtualTouchJoystick`, `sampleVirtualTouchJoystickFixture`, `createTouchLayoutPreset`, `TOUCH_LAYOUT_GENRES` |
| Haptics | `probeHaptics`, `playHaptic` (gamepad rumble and `navigator.vibrate`) |
| Pointer ownership | `acquirePointerCapture`, `releasePointerCaptureLease`, `acquireTouchAction`, `releaseTouchAction` (shared leases so several controls can use one canvas) |
| Picking | `InteractionSystem` (targets, hits, listeners), `pickingRayFromCamera` |
| WebXR | `WebXRSessionController` and the `A3DXR*Like` structural types: controller, hand, viewer pose, hit-test, anchors, planes, depth, light estimate and haptic samples from an injected or real `XRSession` |

## Example

```ts
import { InputSystem } from "@aura3d/engine/input";

const canvas = document.querySelector("canvas")!;
const input = new InputSystem(canvas);
input.actions.bind("jump", [{ type: "keyboard", code: "Space" }, { type: "gamepad-button", button: 0 }]);
input.actions.bindAxis("moveX", [{ type: "keyboard-axis", negative: "KeyA", positive: "KeyD" }]);

function frame(): void {
  const snapshot = input.update(navigator.getGamepads());
  if (input.actions.pressed("jump", snapshot)) console.log("jump");
  const moveX = input.actions.axis("moveX", snapshot);
  console.log(moveX, snapshot.key("ShiftLeft").down);
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// When the canvas leaves the page:
// input.dispose();
```

Call `input.update(...)` once per frame and share the returned snapshot with simulation and UI; the action map reads the same snapshot. `input.snapshot` re-reads it without advancing button transitions. `input.dispose()` removes every DOM listener the system added and releases pointer captures.

## WebXR scope

`WebXRSessionController` samples whatever session it is given and reports capabilities it cannot confirm as `false`. Current evidence uses injected sessions; see the [WebXR real-device checklist](../../docs/controls/webxr-real-device-gap-checklist.md) before claiming headset behavior.

## Related

- [`@aura3d/controls`](../controls/README.md): camera, transform and selection controls driven by `InputSnapshot`.
- [Controls, interaction and picking](../../docs/controls/interaction-and-picking.md).
- [API surface map](../../docs/agents/api-surface.md).

Tests: `tests/unit/input/`, `tests/browser/input-browser.spec.ts`.
