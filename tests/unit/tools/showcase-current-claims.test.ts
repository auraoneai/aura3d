import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { listShowcaseRouteGates } from "../../../tools/showcase-library/route-gates.mjs";

// Restored after 5.7.2 as live games in the site catalog; their historical gates stay blocked and unpublished.
const restoredShowcases = [
  "showcase-blockfall-reactor", "showcase-vault-breakers", "showcase-bank-shot", "showcase-patrol-wing"
] as const;
const retiredPrototypes = [
  "showcase-turbo-drift-circuit",
  "showcase-skyline-runner"
] as const;
// These nine directories were retired in the same 4.0.1 commit.
const otherRetiredPrototypes = [
  "showcase-siege-golf", "showcase-neon-swarm", "showcase-gravity-post",
  "showcase-courier-rush", "showcase-pulse-tunnel", "showcase-mech-hangar",
  "showcase-rooftop-buckets", "showcase-gallery-shift", "showcase-deep-recovery"
] as const;

function routeList(source: string, name: string): string[] {
  const match = source.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  expect(match, `missing ${name} in marketing build`).not.toBeNull();
  return Array.from((match?.[1] ?? "").matchAll(/"([^"]+)"/g), (entry) => entry[1]!);
}

describe("current showcase claims", () => {
  it.each(restoredShowcases)("keeps restored %s a live development showcase whose legacy gate stays blocked", (routeId) => {
    const route = listShowcaseRouteGates(process.cwd(), { publishedOnly: false })
      .find((candidate) => candidate.id === routeId);
    // The historical gate stays, and it is never a release build target or a promotion.
    expect(route).toMatchObject({ published: false, releaseClass: "prototype-blocked" });
    expect(listShowcaseRouteGates(process.cwd()).some((candidate) => candidate.id === routeId)).toBe(false);
    expect(existsSync(`apps/${routeId}`), `${routeId} restored app directory`).toBe(true);
    const catalog = JSON.parse(readFileSync("tools/site/games.catalog.json", "utf8")) as { games: { appFolder: string }[] };
    expect(catalog.games.some((game) => game.appFolder === routeId), `${routeId} is catalogued`).toBe(true);
  });

  it.each(retiredPrototypes)("retains %s as an explicitly unpublished, source-missing prototype", (routeId) => {
    const allRoutes = listShowcaseRouteGates(process.cwd(), { publishedOnly: false });
    const route = allRoutes.find((candidate) => candidate.id === routeId);
    expect(route, `${routeId} historical gate must not be removed`).toBeDefined();
    expect(route).toMatchObject({
      published: false,
      releaseClass: "prototype-blocked",
      gameTemplateStatus: { publicTemplateReady: false }
    });
    expect(listShowcaseRouteGates(process.cwd()).some((candidate) => candidate.id === routeId)).toBe(false);
    expect(existsSync(`apps/${routeId}`), `${routeId} retired app directory`).toBe(false);
    expect(existsSync(`apps/${routeId}/route-health.json`), `${routeId} missing route health`).toBe(false);
    expect(route?.gameTemplateStatus?.blocker).toMatch(/^visual-review:/);
    expect(route?.gameTemplateStatus?.requiredBeforePublic).toEqual(
      expect.arrayContaining([expect.stringContaining(`apps/${routeId}/route-health.json`)])
    );
    expect(route?.gameTemplateStatus?.requiredBeforePublic?.join(" ")).toMatch(/restore.*source/i);
    expect(route?.gameTemplateStatus?.evidence?.length).toBeGreaterThan(0);
    for (const evidence of route?.gameTemplateStatus?.evidence ?? []) {
      expect(evidence, `${routeId} evidence must not masquerade as current`).toMatch(/historic/i);
    }
  });

  it("describes restored and retired prototypes consistently with the marketing redirects", () => {
    const ids = retiredPrototypes;
    const build = readFileSync("marketing/scripts/build-showcase-routes.mjs", "utf8");
    const liveRoutes = routeList(build, "showcaseRoutes");
    const retiredRoutes = routeList(build, "retiredPrototypeRoutes");
    const indexSource = readFileSync("apps/showcase-index/src/main.ts", "utf8");
    const indexHtml = readFileSync("apps/showcase-index/index.html", "utf8");
    const classifications = readFileSync("docs/project/showcase/apps-classification.md", "utf8");
    for (const routeId of ids) {
      expect(liveRoutes, `${routeId} is not a marketing app build`).not.toContain(routeId);
      expect(retiredRoutes, `${routeId} has a retired marketing redirect`).toContain(routeId);
      // invariant: source must not reintroduce `<retired route id>` in the showcase index — retired prototypes are not presented as current playable apps
      expect(indexSource, `${routeId} is not a current index app`).not.toContain(routeId);
      expect(indexHtml, `${routeId} is not a current index link`).not.toContain(`/apps/${routeId}/`);
      const row = classifications.split("\n").find((line) => line.startsWith(`| \`${routeId}\``));
      expect(row, `${routeId} classification row`).toContain("| prototype |");
      expect(row).toMatch(/redirect/i);
      expect(row).toMatch(/retired.*source and route health are absent/i);
      expect(row).toMatch(/historical.*not a current playable-route or approval claim/i);
    }
    for (const routeId of restoredShowcases) {
      expect(retiredRoutes, `${routeId} is no longer a retired marketing redirect`).not.toContain(routeId);
      const row = classifications.split("\n").find((line) => line.startsWith(`| \`${routeId}\``));
      expect(row, `${routeId} classification row`).toContain("| development showcase |");
      expect(row).toMatch(/restored.*prototype-blocked.*not release-ready/i);
    }
    expect(build).toContain('window.location.replace("/apps/showcase-index/")');
    expect(build).toMatch(
      /for \(const route of retiredPrototypeRoutes\) \{[\s\S]*?writeFileSync\(path\.join\(retiredDir, "index\.html"\), redirectHtml/
    );
  });

  it.each(otherRetiredPrototypes)("keeps retired %s out of build targets and current claims", (routeId) => {
    const route = listShowcaseRouteGates(process.cwd(), { publishedOnly: false })
      .find((candidate) => candidate.id === routeId);
    expect(route).toMatchObject({
      published: false,
      releaseClass: "prototype-blocked",
      gameTemplateStatus: { publicTemplateReady: false }
    });
    expect(existsSync(`apps/${routeId}`)).toBe(false);
    expect(route?.gameTemplateStatus?.requiredBeforePublic)
      .toEqual(expect.arrayContaining([expect.stringContaining(`apps/${routeId}/route-health.json`)]));
    expect(route?.gameTemplateStatus?.evidence?.length).toBeGreaterThan(0);
    for (const evidence of route?.gameTemplateStatus?.evidence ?? []) {
      expect(evidence).toMatch(/^Historical reference:/);
    }
    const build = readFileSync("marketing/scripts/build-showcase-routes.mjs", "utf8");
    expect(routeList(build, "showcaseRoutes")).not.toContain(routeId);
    expect(routeList(build, "retiredPrototypeRoutes")).toContain(routeId);
    const row = readFileSync("docs/project/showcase/apps-classification.md", "utf8")
      .split("\n").find((line) => line.startsWith(`| \`${routeId}\``));
    expect(row).toMatch(/\| prototype \|.*retired.*source and route health are absent.*historical/i);
  });

  it("does not treat the retired July 19 review as current approval", () => {
    const review = JSON.parse(readFileSync("docs/project/showcase-visual-review.json", "utf8")) as {
      schema?: string;
      overallVerdict?: string;
      reviewedAt?: string;
      reviewer?: { kind?: string; id?: string };
    };
    expect(review.schema).toBe("aura3d-showcase-visual-review/2.0");
    /*
     * The invariant is that the *retired July 19* review is not being passed off as
     * current -- not that no approval may ever exist. The document now records a genuine
     * later human approval, so pinning `overallVerdict` to "needs-work" would forbid the
     * approval this test was always meant to allow eventually.
     *
     * What still must hold: the review is dated after the retired one, and it names a real
     * human reviewer rather than a placeholder.
     */
    expect(Date.parse(review.reviewedAt ?? "")).toBeGreaterThan(Date.parse("2026-07-19T23:59:59Z"));
    if (review.overallVerdict === "pass") {
      expect(review.reviewer?.kind).toBe("human");
      expect(review.reviewer?.id ?? "").not.toMatch(/pending|unassigned|unknown|machine|bot|automated/i);
    } else {
      // A freshly hash-bound rejected baseline is the honest state until a
      // human signs the exact frames; it must not masquerade as approval.
      expect(review.overallVerdict).toBe("needs-work");
      expect(review.reviewer?.kind).toBe("pending");
      expect(review.reviewer?.id ?? "").toMatch(/pending/i);
    }
  });
});
