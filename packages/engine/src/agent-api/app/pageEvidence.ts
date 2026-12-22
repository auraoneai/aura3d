// Startup-failure cleanup of the page's compile evidence: split from liveApps.ts, which every app loads at startup.
import { COMPILE_EVIDENCE_GLOBALS } from "../compiler/compileEvidence.js";
import { publishedAuraApps } from "./liveApps.js";

/**
 * Startup-failure cleanup: a publishing app mirrors compile evidence before it is registered, so a
 * failed construction removes those globals unless another publishing app still owns them.
 */
export function clearPageEvidenceWithoutPublishers(): void {
  if (publishedAuraApps.size > 0 || typeof globalThis === "undefined") return;
  const page = globalThis as Record<string, unknown>;
  for (const key of COMPILE_EVIDENCE_GLOBALS) delete page[key];
}
