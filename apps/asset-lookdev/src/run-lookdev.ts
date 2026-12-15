import { loadLookdevStage } from "./stage";
import { parseLookdevRequest } from "./shared";
import type { LookdevRunResult as AuraResult } from "./aura-adapter";
type Result = AuraResult | (Omit<AuraResult, "engine" | "materialsWithDebugView"> & { readonly engine: "three" });

declare global {
  interface Window {
    __a3dLookDev?: {
      readonly status: "loading" | "ready" | "error";
      readonly result?: Result;
      readonly error?: string;
    };
  }
}

export async function runLookdev(
  engine: Result["engine"],
  render: (request: ReturnType<typeof parseLookdevRequest>, stage: Awaited<ReturnType<typeof loadLookdevStage>>, host: HTMLElement) => Promise<Result>
): Promise<void> {
  const host = document.getElementById("viewport-host");
  if (!(host instanceof HTMLElement)) throw new Error("asset-lookdev requires #viewport-host");
  window.__a3dLookDev = { status: "loading" };
  try {
    const request = parseLookdevRequest(window.location.search);
    if (request.engine !== engine) throw new Error("Use the isolated look-dev capture server for the reference renderer");
    const stage = await loadLookdevStage();
    const result = await render(request, stage, host);
    if (result.engine !== engine) throw new Error("Look-dev renderer mismatch");
    window.__a3dLookDev = { status: "ready", result };
    document.title = `asset-lookdev ${request.engine} ${request.debug ?? "beauty"}`;
  } catch (error) {
    window.__a3dLookDev = {
      status: "error",
      error: error instanceof Error ? error.stack ?? error.message : String(error)
    };
  }
}
