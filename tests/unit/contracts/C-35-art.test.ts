import { describe, expect, it } from "vitest";
import { auditArtDirection } from "@aura3d/engine-runtime/contracts";
import { auditArtDirection as rootAuditArtDirection } from "../../../packages/engine/src/public/index";
import { auditArtDirection as gameAuditArtDirection } from "@aura3d/game/art";

function thrown(callback: () => unknown): unknown {
  try {
    callback();
  } catch (error) {
    return error;
  }
  throw new Error("expected the root auditArtDirection to throw");
}

describe("C-35-art symbols", () => {
  it("contract surface is present", () => {
    expect(auditArtDirection).toBeDefined();
  });

  it("the root slot refuses to audit and names @aura3d/engine/game/art instead of returning a fake result", () => {
    expect(rootAuditArtDirection).toBe(auditArtDirection);
    expect(rootAuditArtDirection).not.toBe(gameAuditArtDirection);
    const error = thrown(() => rootAuditArtDirection({}, {}));
    expect(error).toMatchObject({ name: "AuraGameMigrationError", code: "AUDIT_ART_DIRECTION_ROOT_MOVED", version: 1 });
    expect((error as Error).message).toContain("@aura3d/engine/game/art");
    expect((error as Error).message).not.toContain("PENDING");
  });
});
