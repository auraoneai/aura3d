// Typed offering-matched developer conversion resolver & topical link-graph metadata for Aura3D marketing docs.
// Maps every docs route slug to its matching commercial/developer offer, scaffold command, attributed deep links,
// secondary low-friction toolkit capture, and topical cluster.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ORIGIN = (process.env.AURA3D_SITE_URL ?? "https://auraone.ai/aura3d").replace(/\/+$/, "");
export const GITHUB_URL = "https://github.com/auraoneai/aura3d";
// The address the site already publishes in every footer. GitHub Discussions is not enabled on the repository,
// so a link to it returns 404; enterprise enquiries go to the inbox instead.
export const SUPPORT_EMAIL = "support@auraone.ai";
export const NPM_URL = "https://www.npmjs.com/package/@aura3d/engine";

// Counts in CTA copy are read from the repository so they cannot drift (tests/unit/marketing/seo-aeo-contract.test.ts
// checks MIGRATION_ROW_COUNT against THREE_TO_A3D_MAPPINGS itself).
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const subfolders = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
export const TEMPLATE_COUNT = subfolders("packages/create-aura3d/templates").length;
export const SKILL_COUNT = subfolders("packages/aura3d-cli/skills").filter((name) => existsSync(join(repoRoot, "packages/aura3d-cli/skills", name, "SKILL.md"))).length;
export const MIGRATION_ROW_COUNT = (readFileSync(join(repoRoot, "packages/aura3d-cli/src/migrate-three/mappings.ts"), "utf8").match(/\bconstruct: "/g) ?? []).length;

/**
 * @typedef {"engine-sdk"|"migration"|"react-adapter"|"asset-pipeline"|"product-viewer"|"game-kit"|"ai-workflow"|"performance"|"deployment"|"procedural"} OfferingTrack
 * @typedef {{
 *   track: OfferingTrack;
 *   cluster: string;
 *   intent: string;
 *   headline: string;
 *   body: string;
 *   primaryLabel: string;
 *   primaryPath: string;
 *   secondaryLabel: string;
 *   secondaryPath: string;
 *   commandTemplate: string;
 *   toolkitLabel: string;
 *   toolkitPath: string;
 * }} TrackConversion
 */

/** @type {Record<OfferingTrack, TrackConversion>} */
const TRACKS = {
  "engine-sdk": {
    track: "engine-sdk",
    cluster: "core-workflow",
    intent: "evaluate-sdk",
    headline: "Start a typed WebGPU scene in one command.",
    body: "MIT licensed and free. Scaffold a Vite TypeScript project with studio lighting, a typed model, llms.txt and agent skills.",
    primaryLabel: "Open the quickstart",
    primaryPath: "/docs/agent-quickstart",
    secondaryLabel: `Explore ${TEMPLATE_COUNT} templates`,
    secondaryPath: "/docs/templates",
    commandTemplate: "npx create-aura3d@{{VERSION}} my-scene --template product-viewer",
    toolkitLabel: "Copy llms.txt agent context",
    toolkitPath: "/llms.txt",
  },
  migration: {
    track: "migration",
    cluster: "comparisons-migration",
    intent: "migrate-from-threejs",
    headline: "Audit your Three.js project with one CLI pass.",
    body: `Run aura3d migrate three to check your code against ${MIGRATION_ROW_COUNT} Three.js API mappings and get an annotated port worklist. Aura3D turns ambient occlusion, contact-hardening shadows, reflections, bloom and grade on by default, so you can drop those composer passes.`,
    primaryLabel: "Run the quickstart",
    primaryPath: "/docs/agent-quickstart",
    secondaryLabel: "Compare Aura3D vs three.js",
    secondaryPath: "/docs/aura3d-vs-threejs",
    commandTemplate: "npx @aura3d/cli@{{VERSION}} migrate three \"src/**/*.ts\"",
    toolkitLabel: "Download full llms-full.txt reference",
    toolkitPath: "/llms-full.txt",
  },
  "react-adapter": {
    track: "react-adapter",
    cluster: "architecture-runtime",
    intent: "adopt-react-3d",
    headline: "Drop an Aura3D canvas into React 18 or 19.",
    body: "Use @aura3d/react with typed GLB models, Suspense preloading and imperative ref updates without pulling in three.js.",
    primaryLabel: "Open the quickstart",
    primaryPath: "/docs/agent-quickstart",
    secondaryLabel: "Read the TypeScript API",
    secondaryPath: "/docs/api",
    commandTemplate: "npm install --save-exact @aura3d/engine@{{VERSION}} @aura3d/react@{{VERSION}}",
    toolkitLabel: "Inspect GLB asset pipeline",
    toolkitPath: "/docs/gltf-glb-asset-pipeline",
  },
  "asset-pipeline": {
    track: "asset-pipeline",
    cluster: "assets-ai",
    intent: "build-asset-pipeline",
    headline: "Admit, optimize and hash your GLB models.",
    body: "Convert FBX, OBJ, USD and STL into typed, SHA-256 verified GLB assets with skin checks and role-based vertex budgets.",
    primaryLabel: "Run the asset quickstart",
    primaryPath: "/docs/agent-quickstart",
    secondaryLabel: "Check deployment gates",
    secondaryPath: "/docs/deployment",
    commandTemplate: "npx @aura3d/cli@{{VERSION}} assets add ./assets/model.glb --name hero",
    toolkitLabel: "Read the CLI asset overview",
    toolkitPath: "/docs/assets",
  },
  "product-viewer": {
    track: "product-viewer",
    cluster: "commercial-use-cases",
    intent: "build-product-viewer",
    headline: "Ship a 10-line 3D product studio for your catalog.",
    body: "Start with studio HDRI lighting, framed orbit controls, typed GLB provenance and static CDN deploy verification.",
    primaryLabel: "Scaffold product-viewer",
    primaryPath: "/docs/agent-quickstart",
    secondaryLabel: "Inspect live Vesper GT studio",
    secondaryPath: "/apps/vesper-gt/",
    commandTemplate: "npx create-aura3d@{{VERSION}} store-viewer --template product-viewer",
    toolkitLabel: "Embed in React with @aura3d/react",
    toolkitPath: "/docs/react-3d-without-threejs",
  },
  "game-kit": {
    track: "game-kit",
    cluster: "browser-games",
    intent: "build-browser-game",
    headline: "Scaffold a playable browser game with HUD, touch and QA.",
    body: "Start from mini-game or racing-starter with createGame, fixed-step simulation, Rapier physics and ?autoplay=1 verification.",
    primaryLabel: "Start from a game template",
    primaryPath: "/docs/templates",
    secondaryLabel: "Play the live showcase games",
    secondaryPath: "/apps/showcase-index/",
    commandTemplate: "npx create-aura3d@{{VERSION}} my-game --template mini-game",
    toolkitLabel: "Read the AI game build loop",
    toolkitPath: "/docs/build-a-browser-game-with-ai",
  },
  "ai-workflow": {
    track: "ai-workflow",
    cluster: "assets-ai",
    intent: "build-with-ai-agent",
    headline: "Give Claude, Cursor or Codex a typed 3D engine.",
    body: `Every create-aura3d scaffold writes llms.txt, ${SKILL_COUNT} agent skills and compiled recipes so agents verify their own scenes.`,
    primaryLabel: "Configure agent rules",
    primaryPath: "/docs/agent-rules",
    secondaryLabel: "Run the quickstart",
    secondaryPath: "/docs/agent-quickstart",
    commandTemplate: "npx create-aura3d@{{VERSION}} my-game --template mini-game",
    toolkitLabel: "Open /llms.txt agent briefing",
    toolkitPath: "/llms.txt",
  },
  performance: {
    track: "performance",
    cluster: "architecture-runtime",
    intent: "optimize-runtime",
    headline: "Run WebGPU first with automatic WebGL2 fallback and workers.",
    body: "Move rendering to an OffscreenCanvas worker, smooth 120 Hz motion with createFixedStepPresenter and govern frame budgets automatically.",
    primaryLabel: "Explore live WebGPU games",
    primaryPath: "/apps/showcase-index/",
    secondaryLabel: "Open the quickstart",
    secondaryPath: "/docs/agent-quickstart",
    commandTemplate: "npx create-aura3d@{{VERSION}} perf-scene --template large-scene",
    toolkitLabel: "Inspect WebGPU vs WebGL2 support",
    toolkitPath: "/docs/webgpu-vs-webgl2",
  },
  deployment: {
    track: "deployment",
    cluster: "core-workflow",
    intent: "ship-production",
    headline: "Gate every static deploy before it hits production.",
    body: "Verify hashed GLB files, headless Chromium route loads and release licences with check-deploy before uploading dist/.",
    primaryLabel: "Run check-deploy workflow",
    primaryPath: "/docs/deployment",
    secondaryLabel: "Inspect verification evidence",
    secondaryPath: "/docs/evidence",
    commandTemplate: "npm run build && npx @aura3d/cli@{{VERSION}} check-deploy --dist dist --browser",
    toolkitLabel: "Review capabilities & claim proof",
    toolkitPath: "/docs/claims",
  },
  procedural: {
    track: "procedural",
    cluster: "architecture-runtime",
    intent: "author-procedural-3d",
    headline: "Sculpt multi-material 3D models directly in TypeScript.",
    body: "Combine @aura3d/engine/sculpt SDF meshes, spline sweeps and cavity AO with physical materials and zero external modeling tools.",
    primaryLabel: "Browse prompt recipes",
    primaryPath: "/docs/prompt-recipes",
    secondaryLabel: "Open the quickstart",
    secondaryPath: "/docs/agent-quickstart",
    commandTemplate: "npx create-aura3d@{{VERSION}} sculpt-lab --template procedural-scene",
    toolkitLabel: "Inspect interactive examples",
    toolkitPath: "/docs/#examples",
  },
};

/** @type {Record<string, OfferingTrack>} */
export const SLUG_TO_TRACK = {
  index: "engine-sdk",
  "agent-quickstart": "engine-sdk",
  api: "engine-sdk",
  templates: "game-kit",
  assets: "asset-pipeline",
  deployment: "deployment",
  claims: "deployment",
  evidence: "deployment",
  "agent-rules": "ai-workflow",
  claude: "ai-workflow",
  cursor: "ai-workflow",
  "prompt-recipes": "procedural",
  "aura3d-vs-threejs": "migration",
  showdown: "migration",
  "choose-a-browser-game-engine": "game-kit",
  "webgpu-vs-webgl2": "performance",
  "build-a-browser-game-with-ai": "ai-workflow",
  "migration/4-to-5": "migration",
  // 10 new flagship guides:
  "migrate-from-threejs": "migration",
  "react-3d-without-threejs": "react-adapter",
  "gltf-glb-asset-pipeline": "asset-pipeline",
  "browser-3d-physics-rapier": "game-kit",
  "3d-product-viewer-ecommerce": "product-viewer",
  "browser-3d-character-animation": "game-kit",
  "webgpu-worker-performance": "performance",
  "ai-3d-model-generation-workflow": "ai-workflow",
  "browser-3d-game-architecture": "game-kit",
  "procedural-3d-modeling-typescript": "procedural",
  // 10 guides added 2026-12 (docs/seo/audit-2026-12-16/content-engine-playbook.md):
  "mcp-server-for-3d-coding-agents": "ai-workflow",
  "test-3d-scenes-in-ci": "deployment",
  "fix-black-webgl-canvas": "deployment",
  "browser-3d-post-processing-effects": "performance",
  "instancing-lod-large-3d-scenes": "performance",
  "procedural-game-audio-web-audio": "game-kit",
  "tsl-node-materials-webgpu-webgl2": "engine-sdk",
  "game-feel-hit-stop-screen-shake": "game-kit",
  "procedural-pbr-materials-no-textures": "product-viewer",
  "webgpu-water-sky-fire-typescript": "engine-sdk",
  "browser-sand-snow-mud-water-simulation": "engine-sdk",
  // Reference pages added 2026-12-21:
  "animation-studio": "ai-workflow",
  cli: "asset-pipeline",
  packages: "engine-sdk",
};

/**
 * Append standard developer-funnel attribution query params to internal or external links.
 */
export function buildAttributedUrl(targetHref, { slug, placement, product, intent }) {
  const originRoute = slug === "index" ? "/docs/" : `/docs/${slug}`;
  const isExternal = /^https?:\/\//i.test(targetHref);
  const url = new URL(targetHref, ORIGIN);
  // Avoid stamping query params onto plain text files or static assets.
  if (/\.(?:txt|xml|json|glb|png|jpg|webp|svg)$/i.test(url.pathname)) {
    return targetHref;
  }
  url.searchParams.set("source", "docs");
  url.searchParams.set("from", `docs:${slug}`);
  url.searchParams.set("originRoute", originRoute);
  url.searchParams.set("originCta", placement);
  url.searchParams.set("product", product);
  url.searchParams.set("intent", intent);
  return isExternal ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Resolve offering-matched conversion CTAs and attribution URLs for a docs slug.
 */
export function resolveDocsConversion(slug, version = "6.0.0") {
  const trackKey = SLUG_TO_TRACK[slug] ?? "engine-sdk";
  const track = TRACKS[trackKey];
  const command = track.commandTemplate.replaceAll("{{VERSION}}", version);
  const ctx = (placement) => ({ slug, placement, product: track.track, intent: track.intent });
  return {
    slug,
    track: track.track,
    cluster: track.cluster,
    intent: track.intent,
    headline: track.headline,
    body: track.body,
    command,
    primary: {
      label: track.primaryLabel,
      href: buildAttributedUrl(track.primaryPath, ctx("after-faq-primary")),
      cta: `${slug}-after-faq-primary`,
    },
    secondary: {
      label: track.secondaryLabel,
      href: buildAttributedUrl(track.secondaryPath, ctx("after-faq-secondary")),
      cta: `${slug}-after-faq-secondary`,
    },
    heroPrimary: {
      label: track.primaryLabel,
      href: buildAttributedUrl(track.primaryPath, ctx("hero-primary")),
      cta: `${slug}-hero-primary`,
    },
    sidebarPrimary: {
      label: track.primaryLabel,
      href: buildAttributedUrl(track.primaryPath, ctx("sidebar-primary")),
      cta: `${slug}-sidebar-primary`,
    },
    toolkit: {
      label: track.toolkitLabel,
      href: buildAttributedUrl(track.toolkitPath, ctx("toolkit-secondary")),
      cta: `${slug}-toolkit`,
    },
    github: {
      label: "Star or ask on GitHub",
      href: buildAttributedUrl(GITHUB_URL, ctx("github-star")),
      cta: `${slug}-github`,
    },
    enterpriseInquiry: {
      label: "Enterprise & custom support",
      // A mailto link cannot carry query attribution, so the subject names the offering and the page it came from.
      href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Aura3D enterprise support (${track.track}, from ${slug === "index" ? "/docs/" : `/docs/${slug}`})`)}`,
      cta: `${slug}-enterprise`,
    },
  };
}
