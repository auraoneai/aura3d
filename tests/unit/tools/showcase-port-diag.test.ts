import { describe, expect, it } from "vitest";
import { portDiagnostics } from "../../../apps/showcase-port-shared/diag";

describe("showcase port diagnostics (?diag=1)", () => {
  it("is inert outside a browser and without the query parameter", () => {
    expect(portDiagnostics.enabled).toBe(false);
    expect(portDiagnostics.lines).toEqual([]);
  });
});
