import { expect, it, vi } from "vitest";
import { createRapierPhysics } from "@aura3d/physics-rapier";
import { DebugLineCanvasRenderer, PhysicsDebugAdapter } from "@aura3d/debug";

it("R187-779 projects a falling rotated collider and clears the live lines on removal", async () => {
  const world = await createRapierPhysics();
  const body = world.createRigidBody({ position: [0, 4, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] });
  const collider = world.createCollider(body, { shape: { kind: "box", halfExtents: [1, 0.5, 0.25] } });
  collider.unsafeRapierCollider().setTranslationWrtParent({ x: 0.5, y: 0, z: 0 });
  const read = vi.spyOn(world, "debugSnapshot");
  const helper = new PhysicsDebugAdapter().bindRapier(world);
  const view = new DebugLineCanvasRenderer();
  const context = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn()
  };
  try {
    const initialY = body.position()[1];
    for (let i = 0; i < 15; i++) world.step();
    const y = body.position()[1];
    expect(y).toBeLessThan(initialY);
    const snapshot = world.debugSnapshot();
    snapshot.vertices.fill(999);
    const scale = 64;
    const origin = [128, 380] as const;
    const result = view.render(context as unknown as CanvasRenderingContext2D, helper.update(), { scale, origin });
    expect(result.lineCount).toBeGreaterThanOrEqual(12);
    const endpoints = [...context.moveTo.mock.calls, ...context.lineTo.mock.calls];
    for (const x of [-0.5, 0.5]) for (const dy of [-0.5, 1.5]) {
      expect(Math.min(...endpoints.map(([px, py]) => Math.hypot(px - (origin[0] + x * scale), py - (origin[1] - (y + dy) * scale))))).toBeLessThanOrEqual(1);
    }
    body.remove();
    expect(helper.update()).toEqual([]);
    helper.dispose();
    expect(helper.lines()).toEqual([]);
    expect(() => helper.update()).toThrow(/disposed/);
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    helper.dispose();
    world.dispose();
  }
});
