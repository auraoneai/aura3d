import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateEpisodeDocumentShape, EXPLAINER_KIND_DATA_TYPES, EXPLAINER_OVERLAY_KINDS, type ExplainerOverlayKind, type SourcePayload } from "../src/episode-document";
import { buildLaunchFilmDocument } from "../src/director/launch-film";
import {
  classifySource,
  cleanText,
  extractReadmeFeatures,
  githubPayloadFromJson,
  inferInstallCommand,
  ingestLocalDir,
  ingestSource,
  parseGitHubSlug,
  isPrivateHost,
  readLocalFileCapped,
  parseOgMeta,
  safeFetch
} from "../scripts/ingest-source";

const README = `# Widget

[![build](https://img.shields.io/badge.svg)](https://ci)

Widget renders **fast** dashboards from plain SQL queries.

## Installation
\`\`\`sh
## not a heading
npm i widget
\`\`\`

## Live reload
## Zero-config deploys
### Typed SQL results
## License
## Contributing
## Plugin system
## Offline mode
## Extra heading six
`;

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("ingest-source pure helpers", () => {
  it("parses GitHub slugs and URLs", () => {
    const noLocal = { isLocalPath: () => false };
    expect(parseGitHubSlug("doorlessai/explainer-video", noLocal)).toEqual({ owner: "doorlessai", name: "explainer-video", fullName: "doorlessai/explainer-video" });
    expect(parseGitHubSlug("https://github.com/vitejs/vite/tree/main/docs", noLocal)?.fullName).toBe("vitejs/vite");
    expect(parseGitHubSlug("git@github.com:rust-lang/cargo.git", noLocal)?.fullName).toBe("rust-lang/cargo");
    expect(parseGitHubSlug("https://example.com/a/b", noLocal)).toBeNull();
    expect(parseGitHubSlug("acme/widget.git/", noLocal)?.name).toBe("widget");
    expect(parseGitHubSlug("https://github.com/features/actions", noLocal)).toBeNull();
    expect(parseGitHubSlug("https://github.com/orgs/acme", noLocal)).toBeNull();
    expect(parseGitHubSlug("../..", noLocal)).toBeNull();
    expect(parseGitHubSlug("some/dir", { isLocalPath: () => true })).toBeNull();
  });

  it("classifies inputs", () => {
    expect(classifySource("owner/repo", () => false)).toBe("github");
    expect(classifySource("https://example.com", () => false)).toBe("url");
    expect(classifySource("./pkg", () => true)).toBe("local");
    expect(() => classifySource("just words", () => false)).toThrow(/cannot interpret/);
  });

  it("infers install commands", () => {
    expect(inferInstallCommand({ name: "x", pkgJson: { name: "create-x", bin: { x: "cli.js" } } })).toBe("npx create-x");
    expect(inferInstallCommand({ name: "x", pkgJson: { name: "lib-x" } })).toBe("npm i lib-x");
    expect(inferInstallCommand({ name: "x", pkgJson: { name: "app", private: true }, fullName: "o/x" })).toBe("git clone https://github.com/o/x");
    expect(inferInstallCommand({ name: "ripgrep", language: "Rust" })).toBe("cargo install ripgrep");
    expect(inferInstallCommand({ name: "httpie", language: "Python" })).toBe("pip install httpie");
    expect(inferInstallCommand({ name: "hugo", language: "Go", fullName: "gohugoio/hugo" })).toBe("go install github.com/gohugoio/hugo@latest");
    expect(inferInstallCommand({ name: "p", pyprojectName: "pkg-py" })).toBe("pip install pkg-py");
  });

  it("extracts README features from H2/H3 (skipping install/license/contributing and fences)", () => {
    expect(extractReadmeFeatures(README)).toEqual(["Live reload", "Zero-config deploys", "Typed SQL results", "Plugin system", "Offline mode"]);
  });

  it("falls back to bullets when there are no feature headings", () => {
    const md = "# T\n\n- Fast **builds**\n- [Typed](https://x) API\n- https://link.only\n\n## License\n";
    expect(extractReadmeFeatures(md)).toEqual(["Fast builds", "Typed API"]);
  });

  it("parses og meta / title from untrusted HTML", () => {
    const html = `<html><head><title>Fallback &amp; Title</title>
      <meta property="og:title" content="Acme Rockets — Launch">
      <meta name="description" content='Rockets &lt;b&gt;for&lt;/b&gt; everyone'>
      <meta property="og:image" content="/img/og.png"><meta property="og:site_name" content="Acme"></head></html>`;
    expect(parseOgMeta(html)).toEqual({ title: "Acme Rockets — Launch", description: "Rockets for everyone", image: "/img/og.png", siteName: "Acme" });
    expect(parseOgMeta("<title>Only Title</title>").title).toBe("Only Title");
    expect(cleanText("a".repeat(100), 10)).toHaveLength(10);
  });

  it("maps GitHub JSON + README into a payload", () => {
    const p = githubPayloadFromJson(
      { owner: "acme", name: "widget", fullName: "acme/widget" },
      { name: "widget", full_name: "acme/widget", description: "Dashboards from SQL", stargazers_count: 4200, language: "Rust", license: { spdx_id: "MIT" }, html_url: "https://github.com/acme/widget" },
      README,
      "2026-01-01T00:00:00.000Z"
    );
    expect(p).toMatchObject({ kind: "github", name: "widget", tagline: "Dashboards from SQL", stars: 4200, license: "MIT", installCommand: "cargo install widget" });
    expect(p.features).toHaveLength(5);
    const noDesc = githubPayloadFromJson({ owner: "a", name: "b", fullName: "a/b" }, { description: null, license: { spdx_id: "NOASSERTION" } }, "", "t");
    expect(noDesc.tagline).toBe("b on GitHub");
    expect(noDesc.license).toBeUndefined();
  });

  it("ingests a local directory fixture", () => {
    const dir = mkdtempSync(join(tmpdir(), "ingest-local-"));
    tmp.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@acme/widget", description: "Dashboards from SQL", license: "Apache-2.0", bin: { widget: "cli.js" } }));
    writeFileSync(join(dir, "tsconfig.json"), "{}");
    writeFileSync(join(dir, "README.md"), README);
    const p = ingestLocalDir(dir, "t");
    expect(p).toMatchObject({ kind: "local", name: "@acme/widget", language: "TypeScript", license: "Apache-2.0", installCommand: "npx @acme/widget" });
    const rust = mkdtempSync(join(tmpdir(), "ingest-rust-"));
    tmp.push(rust);
    mkdirSync(join(rust, "src"));
    writeFileSync(join(rust, "Cargo.toml"), '[package]\nname = "fastgrep"\ndescription = "Grep, but fast"\nlicense = "MIT"\n');
    expect(ingestLocalDir(rust, "t")).toMatchObject({ name: "fastgrep", language: "Rust", tagline: "Grep, but fast", installCommand: "cargo install fastgrep" });
  });

  it("ignores symlinks that escape the directory and non-regular files", () => {
    const outside = mkdtempSync(join(tmpdir(), "ingest-secret-"));
    const dir = mkdtempSync(join(tmpdir(), "ingest-link-"));
    tmp.push(outside, dir);
    writeFileSync(join(outside, "credentials"), "aws_secret_access_key = SHOULD-NOT-LEAK\n");
    symlinkSync(join(outside, "credentials"), join(dir, "README.md"));
    mkdirSync(join(dir, "package.json"));
    const p = ingestLocalDir(dir, "t");
    expect(JSON.stringify(p)).not.toContain("SHOULD-NOT-LEAK");
    expect(readLocalFileCapped(dir, "README.md")).toBeUndefined();
    expect(readLocalFileCapped(dir, "package.json")).toBeUndefined();
    writeFileSync(join(dir, "big.txt"), "x".repeat(50));
    expect(readLocalFileCapped(dir, "big.txt", 10)).toBeUndefined();
    expect(readLocalFileCapped(dir, "big.txt", 100)).toBe("x".repeat(50));
  });
});

function fakeFetch(routes: Record<string, { status: number; body?: string; headers?: Record<string, string> }>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    const r = routes[url];
    if (!r) return new Response("nf", { status: 404 });
    return new Response(r.body ?? "", { status: r.status, headers: r.headers });
  }) as typeof fetch;
}

describe("ingest-source network guards (mocked fetch)", () => {
  it("refuses plain http and too many redirects; enforces the byte cap", async () => {
    await expect(safeFetch("http://example.com", { fetchImpl: fakeFetch({}) })).rejects.toThrow(/non-HTTPS/);
    const loop = fakeFetch({
      "https://a.test/": { status: 302, headers: { location: "https://a.test/1" } },
      "https://a.test/1": { status: 302, headers: { location: "https://a.test/2" } },
      "https://a.test/2": { status: 302, headers: { location: "https://a.test/3" } },
      "https://a.test/3": { status: 302, headers: { location: "https://a.test/4" } }
    });
    await expect(safeFetch("https://a.test/", { fetchImpl: loop })).rejects.toThrow(/too many redirects/);
    const downgrade = fakeFetch({ "https://a.test/": { status: 301, headers: { location: "http://a.test/" } } });
    await expect(safeFetch("https://a.test/", { fetchImpl: downgrade })).rejects.toThrow(/non-HTTPS/);
    const big = fakeFetch({ "https://a.test/": { status: 200, body: "x".repeat(5000) } });
    await expect(safeFetch("https://a.test/", { fetchImpl: big, maxBytes: 1000 })).rejects.toThrow(/cap/);
  });

  it("refuses private hosts and drops credentials on cross-host redirects", async () => {
    for (const h of ["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "[::1]", "fd00::1", "box.local"]) {
      expect(isPrivateHost(h)).toBe(true);
    }
    // IPv4-mapped / -compatible / NAT64 (WHATWG URL rewrites ::ffff:127.0.0.1 to the hex form), trailing dots.
    for (const h of ["[::ffff:7f00:1]", "[::ffff:a00:1]", "[::7f00:1]", "[::ffff:0:7f00:1]", "[64:ff9b::a9fe:a9fe]", "::ffff:127.0.0.1", "localhost.", "foo.localhost.", "127.0.0.1.", "[::]", "[fe80::1%25en0]", "[ff02::1]"]) {
      expect(isPrivateHost(h), h).toBe(true);
    }
    expect(isPrivateHost(new URL("https://[::ffff:127.0.0.1]/").hostname)).toBe(true);
    expect(isPrivateHost("[2606:4700::1111]")).toBe(false);
    expect(isPrivateHost("[::ffff:808:808]")).toBe(false);
    expect(isPrivateHost("api.github.com")).toBe(false);
    expect(isPrivateHost("8.8.8.8")).toBe(false);
    await expect(safeFetch("https://127.0.0.1/", { fetchImpl: fakeFetch({}) })).rejects.toThrow(/private or loopback/);
    const toMeta = fakeFetch({ "https://a.test/": { status: 302, headers: { location: "https://169.254.169.254/latest" } } });
    await expect(safeFetch("https://a.test/", { fetchImpl: toMeta })).rejects.toThrow(/private or loopback/);

    const seen: Array<{ url: string; auth: string | null }> = [];
    const hop = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
      if (url === "https://a.test/") return new Response("", { status: 302, headers: { location: "https://b.test/x" } });
      return new Response("ok", { status: 200 });
    }) as typeof fetch;
    await safeFetch("https://a.test/", { fetchImpl: hop, headers: { Authorization: "Bearer secret" } });
    expect(seen[0]!.auth).toBe("Bearer secret");
    expect(seen[1]!.auth).toBeNull();
  });

  it("refuses hostnames whose DNS answers include a private address, on every hop", async () => {
    const dns = async (h: string): Promise<string[]> => (h === "rebind.test" ? ["93.184.216.34", "127.0.0.1"] : h === "mapped.test" ? ["::ffff:10.0.0.1"] : ["93.184.216.34"]);
    const ok = fakeFetch({ "https://a.test/": { status: 200, body: "ok" } });
    await expect(safeFetch("https://a.test/", { fetchImpl: ok, lookupImpl: dns })).resolves.toMatchObject({ status: 200 });
    await expect(safeFetch("https://rebind.test/", { fetchImpl: ok, lookupImpl: dns })).rejects.toThrow(/resolves to private or loopback address 127\.0\.0\.1/);
    await expect(safeFetch("https://mapped.test/", { fetchImpl: ok, lookupImpl: dns })).rejects.toThrow(/resolves to private/);
    const redirect = fakeFetch({ "https://a.test/": { status: 302, headers: { location: "https://rebind.test/x" } } });
    await expect(safeFetch("https://a.test/", { fetchImpl: redirect, lookupImpl: dns })).rejects.toThrow(/resolves to private/);
  });

  it("cancels the body when content-length is over the cap", async () => {
    let cancelled = false;
    const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(10)); }, cancel() { cancelled = true; } });
    const declared = (async () => new Response(stream, { status: 200, headers: { "content-length": "5000" } })) as typeof fetch;
    await expect(safeFetch("https://a.test/", { fetchImpl: declared, maxBytes: 1000 })).rejects.toThrow(/cap/);
    expect(cancelled).toBe(true);
  });

  it("ingests GitHub via REST (mocked) and reports 404 / rate limits actionably", async () => {
    const base = "https://api.github.com/repos/acme/widget";
    const ok = fakeFetch({
      [base]: { status: 200, body: JSON.stringify({ name: "widget", full_name: "acme/widget", description: "Dashboards", stargazers_count: 7, language: "Python" }) },
      [`${base}/readme`]: { status: 200, body: README }
    });
    const p = await ingestSource("acme/widget", { fetchImpl: ok, token: "t" });
    expect(p).toMatchObject({ kind: "github", stars: 7, installCommand: "pip install widget" });
    await expect(ingestSource("acme/widget", { fetchImpl: fakeFetch({}), token: "" })).rejects.toThrow(/not found/);
    const limited = fakeFetch({ [base]: { status: 403, headers: { "x-ratelimit-remaining": "0" } } });
    await expect(ingestSource("acme/widget", { fetchImpl: limited, token: "" })).rejects.toThrow(/GITHUB_TOKEN/);
  });

  it("ingests an https URL via og tags (mocked, no image download)", async () => {
    const f = fakeFetch({ "https://acme.test/": { status: 200, body: '<meta property="og:title" content="Acme | Home"><meta property="og:description" content="Rockets for all">' } });
    const p = await ingestSource("https://acme.test/", { fetchImpl: f, downloadImage: false });
    expect(p).toMatchObject({ kind: "url", name: "Acme", tagline: "Rockets for all", url: "https://acme.test/" });
  });
});

describe("launch film", () => {
  const payload: SourcePayload = {
    kind: "github",
    name: "widget",
    tagline: "Dashboards from plain SQL",
    url: "https://github.com/acme/widget",
    stars: 4200,
    language: "Rust",
    license: "MIT",
    installCommand: "cargo install widget",
    features: ["Live reload", "Zero-config deploys", "Typed SQL results"],
    fetchedAt: "2026-01-01T00:00:00.000Z"
  };

  for (const aspect of ["16:9", "9:16"] as const) {
    it(`builds a valid 6-beat ${aspect} document`, () => {
      const doc = buildLaunchFilmDocument(payload, { aspect });
      const v = validateEpisodeDocumentShape(doc);
      expect(v.errors).toEqual([]);
      expect(doc.duration).toBe(aspect === "9:16" ? 20 : 30);
      expect(doc.shots).toHaveLength(6);
      expect(doc.shots[0]!.startTime).toBe(0);
      expect(doc.shots.at(-1)!.endTime).toBe(doc.duration);
      expect(doc.set.enhancement641?.templateId).toBe("broadcast-desk");
      expect(doc.sourcePayload).toEqual(payload);
      const kinds = doc.editorial!.overlays.map((o) => o.kind);
      expect(kinds).toEqual(["counter", "quote", "window-terminal", "flow", "metric", "end-card"]);
      for (const o of doc.editorial!.overlays) {
        expect(o.startSec).toBeGreaterThanOrEqual(0);
        expect(o.endSec).toBeLessThanOrEqual(doc.duration);
        if (o.data && (EXPLAINER_OVERLAY_KINDS as readonly string[]).includes(o.kind)) {
          expect(EXPLAINER_KIND_DATA_TYPES[o.kind as ExplainerOverlayKind]).toContain(o.data.type);
        }
      }
      for (const l of doc.dialogue!.lines) expect(l.endTime).toBeGreaterThan(l.startTime);
    });
  }

  it("uses compare-split for two features and degrades without stars", () => {
    const doc = buildLaunchFilmDocument({ ...payload, stars: undefined, features: ["A", "B"] }, { stylePackId: "custom-pack" });
    expect(validateEpisodeDocumentShape(doc).ok).toBe(true);
    expect(doc.editorial!.overlays.map((o) => o.kind)).toEqual(["title", "quote", "window-terminal", "compare-split", "lower-third", "end-card"]);
    expect(doc.stylePackId).toBe("custom-pack");
  });
});
