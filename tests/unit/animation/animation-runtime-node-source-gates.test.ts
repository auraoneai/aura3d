import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { describe, expect, it } from "vitest";

describe("animation runtime-node source gates", () => {
  it("keeps runtime-node clip playback bound through public node handles", () => {
    const agentApi = readSourceDir("packages/engine/src/agent-api");
    const appCore = readSource("packages/engine/src/agent-api/app/createAuraAppCore.ts");
    const shotTimeline = readSource("packages/engine/src/agent-api/ShotTimeline.ts");

    expectIncludesAll(agentApi, [
      "readonly animation?: AuraAnimationSpec",
      "play(clip: string, options?: Omit<AuraAnimationSpec, \"clip\">): this",
      "setAnimation(animation: AuraAnimationSpec | undefined): this",
      "node.animation = { ...options, clip };",
      "node.animation = animation;",
      "animation: node.animation,"
    ]);
    // Scene replacement binds the render snapshot and authored snapshot while retiring replaced node handles.
    expect(appCore).toContain("runtimeNodes.reset(renderSnapshot, snapshot, replacedRuntimeIds);");
    expectIncludesAll(shotTimeline, [
      "export interface ShotPlaybackRuntimeNodeHandle",
      "play?(clip: string",
      "readonly animationClip?: string",
      "if (playAnimationClips && update.animationClip) node.play?.(update.animationClip, { loop: true });"
    ]);
  });
});

function readSource(file: string): string {
  return readFileSync(resolve(process.cwd(), file), "utf8");
}
function readSourceDir(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? readSourceDir(join(dir, e.name)) : e.name.endsWith(".ts") ? [readSource(join(dir, e.name))] : []))
    .join("\n");
}

function expectIncludesAll(source: string, tokens: readonly string[]): void {
  for (const token of tokens) expect(source).toContain(token);
}
