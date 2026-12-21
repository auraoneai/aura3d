#!/usr/bin/env tsx
/**
 * ingest-source.ts — repo / directory / URL → SourcePayload for launch films (WP-8, §3.7).
 *
 * Inputs: `owner/repo` or `https://github.com/owner/repo` (GitHub REST repos + readme, optional
 * `GITHUB_TOKEN`), a local directory (package.json / pyproject.toml / Cargo.toml / go.mod +
 * README), or any `https://` URL (og:title / og:description / og:image, <title>, meta description).
 *
 * Safety: HTTPS only, ≤ 3 redirects (each re-validated), AbortController timeout (default 8 s),
 * streaming 2 MB cap per response. Fetched content is untrusted DATA: it is only parsed with
 * regexes into short plain strings (tags/markdown stripped, length-capped) — never executed,
 * never followed as instructions. Nothing is sent anywhere except the requested URL (and, for
 * GitHub, api.github.com for that repo). og:image is downloaded into `public/ingest/` only when
 * it is an https image under the size cap.
 *
 * Usage: tsx scripts/ingest-source.ts <owner/repo|url|dir> [--json] [--no-image]
 */

import { closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SourcePayload } from "../src/episode-document.js";
import { argFlag, argPositionals, TEMPLATE_DIR } from "./lib/doc-store.js";

export type { SourcePayload };

export interface IngestOptions {
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly token?: string;
  /** Download og:image into `public/ingest/` (default true for URL inputs). */
  readonly downloadImage?: boolean;
  /** Injectable fetch (tests). */
  readonly fetchImpl?: typeof fetch;
  /** Injectable DNS resolver (tests). Defaults to `dns.lookup(host, { all: true })` unless `fetchImpl` is injected. */
  readonly lookupImpl?: HostLookup;
  /** Template root for `public/ingest/` (default the template dir). */
  readonly templateDir?: string;
}

/** Resolve a hostname to every address it maps to. */
export type HostLookup = (hostname: string) => Promise<readonly string[]>;

export const DEFAULT_INGEST_TIMEOUT_MS = 8000;
export const DEFAULT_INGEST_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_INGEST_REDIRECTS = 3;
const USER_AGENT = "aura3d-animation-studio-ingest/1.0";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Strip markdown/HTML noise and cap length. */
export function cleanText(s: string | undefined | null, maxLen = 80): string {
  if (!s) return "";
  const plain = String(s)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/[`*_#>~]/g, "")
    // control characters never belong in on-screen copy
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen - 1).trimEnd()}…`;
}

/** github.com paths that are site pages, not `owner/repo`. */
const GITHUB_RESERVED_OWNERS = new Set([
  "features", "orgs", "settings", "marketplace", "topics", "collections", "explore", "sponsors", "about",
  "pricing", "enterprise", "login", "join", "notifications", "pulls", "issues", "search", "trending", "apps", "site", "security"
]);

export interface GitHubSlug {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
}

/** `owner/repo`, `https://github.com/owner/repo[/…]`, `git@github.com:owner/repo.git` → slug. */
export function parseGitHubSlug(input: string, opts: { readonly isLocalPath?: (p: string) => boolean } = {}): GitHubSlug | null {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim().replace(/^git@github\.com:/i, "https://github.com/").replace(/\/+$/, "").replace(/\.git$/i, "");
  const url = trimmed.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:[/?#].*)?$/i);
  const valid = (o: string, n: string): boolean => !/^\.+$/.test(o) && !/^\.+$/.test(n);
  if (url && valid(url[1]!, url[2]!) && !GITHUB_RESERVED_OWNERS.has(url[1]!.toLowerCase())) return { owner: url[1]!, name: url[2]!, fullName: `${url[1]}/${url[2]}` };
  const slug = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  const isLocal = opts.isLocalPath ?? ((p: string) => existsSync(p));
  if (slug && valid(slug[1]!, slug[2]!) && !isLocal(trimmed)) return { owner: slug[1]!, name: slug[2]!, fullName: `${slug[1]}/${slug[2]}` };
  return null;
}

export interface InstallInferenceInput {
  readonly fullName?: string;
  readonly name: string;
  readonly language?: string;
  readonly pkgJson?: { readonly name?: string; readonly bin?: unknown; readonly private?: boolean } | null;
  readonly pyprojectName?: string;
  readonly cargoName?: string;
  readonly goModule?: string;
}

/** Best-guess install command (ported idea from `repo-ingest.mjs:inferInstallCommand`). */
export function inferInstallCommand(input: InstallInferenceInput): string {
  const pkg = input.pkgJson;
  if (pkg && typeof pkg === "object" && pkg.name) {
    if (pkg.bin) return `npx ${pkg.name}`;
    if (!pkg.private) return `npm i ${pkg.name}`;
  }
  if (input.cargoName) return `cargo install ${input.cargoName}`;
  if (input.pyprojectName) return `pip install ${input.pyprojectName}`;
  if (input.goModule) return `go install ${input.goModule}@latest`;
  const lang = (input.language ?? "").toLowerCase();
  if (lang === "rust") return `cargo install ${input.name}`;
  if (lang === "python") return `pip install ${input.name}`;
  if (lang === "go" && input.fullName) return `go install github.com/${input.fullName}@latest`;
  if (input.fullName) return `git clone https://github.com/${input.fullName}`;
  return `git clone ${input.name}`;
}

const SKIP_HEADINGS = /^(install(ation|ing)?|getting started|quick ?start|setup|usage|license|licen[cs]e|contribut(e|ing|ors?)|table of contents|contents|toc|changelog|faq|support|credits|acknowledg(e)?ments?|authors?|sponsors?|requirements|prerequisites|development|build(ing)?|test(s|ing)?|documentation|docs|links?|community|code of conduct|security|roadmap|status|badges?|examples?)\b/i;

/**
 * Up to 5 feature lines: H2/H3 headings that aren't Install/License/Contributing/…, else the
 * first 5 bullets. Code fences are skipped.
 */
export function extractReadmeFeatures(md: string, max = 5): string[] {
  if (!md) return [];
  const lines = md.split(/\r?\n/);
  const headings: string[] = [];
  const bullets: string[] = [];
  let inFence = false;
  for (const raw of lines) {
    const ln = raw.trim();
    if (/^(```|~~~)/.test(ln)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const h = ln.match(/^#{2,3}\s+(.+?)\s*#*$/);
    if (h) {
      const text = cleanText(h[1]!.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, ""), 64);
      if (text && !SKIP_HEADINGS.test(text) && !headings.includes(text)) headings.push(text);
      continue;
    }
    const b = ln.match(/^[-*+]\s+(.+)$/);
    if (b) {
      const text = cleanText(b[1]!.replace(/^\[[ xX]\]\s*/, ""), 72);
      if (text.length >= 3 && !/^https?:\/\//.test(text) && !bullets.includes(text)) bullets.push(text);
    }
  }
  return (headings.length > 0 ? headings : bullets).slice(0, max);
}

/** First prose paragraph line of a README (skips headings, badges, HTML, tables, fences). */
export function extractReadmeTagline(md: string): string {
  if (!md) return "";
  let inFence = false;
  for (const raw of md.split(/\r?\n/)) {
    const ln = raw.trim();
    if (/^(```|~~~)/.test(ln)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !ln) continue;
    if (/^(#|!|\[!|<|\||---|>|[-*+]\s)/.test(ln)) continue;
    const cleaned = cleanText(ln, 96);
    if (cleaned.length >= 16) return cleaned;
  }
  return "";
}

export interface OgMeta {
  readonly title?: string;
  readonly description?: string;
  readonly image?: string;
  readonly siteName?: string;
}

function decodeAttr(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Parse og:* / twitter:* / <title> / meta description from (untrusted) HTML. */
export function parseOgMeta(html: string): OgMeta {
  const head = html.slice(0, 512 * 1024);
  const metas = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = new Map<string, string>();
    for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(m[1]!.toLowerCase(), decodeAttr(m[2] ?? m[3] ?? m[4] ?? ""));
    }
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    const content = attrs.get("content");
    if (key && content !== undefined && !metas.has(key)) metas.set(key, content);
  }
  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = cleanText(metas.get("og:title") ?? metas.get("twitter:title") ?? titleTag ?? "", 80) || undefined;
  const description = cleanText(metas.get("og:description") ?? metas.get("twitter:description") ?? metas.get("description") ?? "", 160) || undefined;
  const image = (metas.get("og:image") ?? metas.get("og:image:url") ?? metas.get("twitter:image") ?? "").trim() || undefined;
  const siteName = cleanText(metas.get("og:site_name") ?? "", 48) || undefined;
  return { title, description, image, siteName };
}

/** Minimal TOML `[section] key = "value"` lookup (enough for pyproject/Cargo names). */
export function tomlValue(toml: string, section: string, key: string): string | undefined {
  let current = "";
  for (const raw of toml.split(/\r?\n/)) {
    const ln = raw.replace(/#.*$/, "").trim();
    const sec = ln.match(/^\[([^\]]+)\]$/);
    if (sec) {
      current = sec[1]!.trim();
      continue;
    }
    if (current !== section) continue;
    const kv = ln.match(/^([A-Za-z0-9_.-]+)\s*=\s*["']([^"']*)["']/);
    if (kv && kv[1] === key) return kv[2];
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Network (HTTPS only, redirects ≤ 3, streaming size cap)
// ---------------------------------------------------------------------------

export class IngestError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly status?: number
  ) {
    super(hint ? `${message} — ${hint}` : message);
    this.name = "IngestError";
  }
}

function assertHttps(u: URL): void {
  if (u.protocol !== "https:") throw new IngestError(`refusing non-HTTPS URL ${u.protocol}//${u.host}`, "only https:// sources are ingested");
  if (isPrivateHost(u.hostname)) {
    throw new IngestError(`refusing private or loopback host ${u.hostname}`, "only public https:// sources are ingested");
  }
}

function isPrivateIPv4(a: number, b: number): boolean {
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

/** Expand an IPv6 literal (optionally with a trailing dotted IPv4) to 8 hextets; null if malformed. */
function parseIPv6(h: string): number[] | null {
  const addr = h.split("%")[0]!;
  const dotted = addr.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (dotted) {
    const q = dotted.slice(2, 6).map(Number);
    if (q.some((n) => n > 255)) return null;
    const parts = parseIPv6(`${dotted[1]}0:0`);
    if (!parts) return null;
    parts[6] = (q[0]! << 8) | q[1]!;
    parts[7] = (q[2]! << 8) | q[3]!;
    return parts;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const toNums = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = toNums(halves[0]!);
  const rest = halves.length === 2 ? toNums(halves[1]!) : [];
  if (!head || !rest) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - rest.length;
  if (fill < 1) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...rest];
}

/**
 * Loopback, link-local, RFC1918, CGNAT, multicast, unique-local IPv6, IPv4-mapped/-compatible
 * and NAT64 (64:ff9b::/96) forms of those, and `.local`/`localhost`/`.internal` names.
 */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "" || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return isPrivateIPv4(Number(v4[1]), Number(v4[2]));
  if (h.includes(":")) {
    const g = parseIPv6(h);
    if (!g) return true; // unparseable IPv6 literal: refuse rather than guess
    const zero = (from: number, to: number): boolean => g.slice(from, to).every((x) => x === 0);
    if (zero(0, 8)) return true; // ::
    if (zero(0, 7) && g[7] === 1) return true; // ::1
    if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0]! & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
    if ((g[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    const embedded =
      (zero(0, 5) && (g[5] === 0xffff || g[5] === 0)) || // ::ffff:a.b.c.d mapped, ::a.b.c.d compatible
      (zero(0, 4) && g[4] === 0xffff && g[5] === 0) || // ::ffff:0:a.b.c.d (SIIT)
      (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)); // 64:ff9b::/96 NAT64
    if (embedded) return isPrivateIPv4(g[6]! >> 8, g[6]! & 0xff);
  }
  return false;
}

/** Default resolver: every A/AAAA address for `hostname`. */
const defaultLookup: HostLookup = async (hostname) => (await dnsLookup(hostname, { all: true, verbatim: true })).map((r) => r.address);

/** Refuse a hostname that resolves (any address) to a private, loopback or link-local IP. */
export async function assertPublicResolution(hostname: string, lookupImpl: HostLookup): Promise<void> {
  const h = hostname.replace(/^\[|\]$/g, "");
  if (isIP(h)) return; // literals were already checked by isPrivateHost
  let addresses: readonly string[];
  try {
    addresses = await lookupImpl(h);
  } catch (err) {
    throw new IngestError(`cannot resolve ${h}: ${err instanceof Error ? err.message : String(err)}`, "check the host name");
  }
  if (addresses.length === 0) throw new IngestError(`cannot resolve ${h}: no addresses`, "check the host name");
  const bad = addresses.find((a) => isPrivateHost(a));
  if (bad) throw new IngestError(`refusing host ${h}: it resolves to private or loopback address ${bad}`, "only public https:// sources are ingested");
}

export interface SafeFetchResult {
  readonly status: number;
  readonly url: string;
  readonly headers: Headers;
  readonly body: Buffer;
}

/** Fetch with manual redirect handling (≤ 3, each HTTPS), timeout and streaming byte cap. */
export async function safeFetch(
  rawUrl: string,
  opts: {
    readonly headers?: Record<string, string>;
    readonly timeoutMs?: number;
    readonly maxBytes?: number;
    readonly fetchImpl?: typeof fetch;
    readonly lookupImpl?: HostLookup;
  } = {}
): Promise<SafeFetchResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  // DNS is re-checked on every hop. An injected fetch (tests) has no real DNS unless a resolver is injected too.
  // Residual risk: a resolver that answers differently at connect time (DNS rebinding) is not pinned here.
  const lookupImpl = opts.lookupImpl ?? (opts.fetchImpl ? undefined : defaultLookup);
  const maxBytes = opts.maxBytes ?? DEFAULT_INGEST_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_INGEST_TIMEOUT_MS);
  try {
    let url = new URL(rawUrl);
    const originHost = url.host;
    for (let hop = 0; ; hop += 1) {
      assertHttps(url);
      if (lookupImpl) await assertPublicResolution(url.hostname, lookupImpl);
      // Credentials (e.g. GITHUB_TOKEN) are only sent to the original host, never across a redirect.
      const extra = { ...(opts.headers ?? {}) };
      if (url.host !== originHost) {
        for (const k of Object.keys(extra)) if (/^(authorization|cookie|proxy-authorization)$/i.test(k)) delete extra[k];
      }
      const res = await doFetch(url.href, {
        headers: { "User-Agent": USER_AGENT, ...extra },
        redirect: "manual",
        signal: controller.signal
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        await res.body?.cancel().catch(() => undefined);
        if (hop >= MAX_INGEST_REDIRECTS) throw new IngestError(`too many redirects (> ${MAX_INGEST_REDIRECTS}) fetching ${rawUrl}`);
        url = new URL(res.headers.get("location")!, url);
        continue;
      }
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        throw new IngestError(`response from ${url.host} is ${declared} bytes (> ${maxBytes} cap)`);
      }
      const chunks: Buffer[] = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new IngestError(`response from ${url.host} exceeded ${maxBytes} byte cap`);
          }
          chunks.push(Buffer.from(value));
        }
      }
      return { status: res.status, url: url.href, headers: res.headers, body: Buffer.concat(chunks) };
    }
  } catch (err) {
    if (err instanceof IngestError) throw err;
    if (controller.signal.aborted) throw new IngestError(`timed out after ${opts.timeoutMs ?? DEFAULT_INGEST_TIMEOUT_MS} ms fetching ${new URL(rawUrl).host}`, "retry or raise --timeout");
    throw new IngestError(`network error fetching ${rawUrl}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

interface GitHubRepoJson {
  readonly name?: string;
  readonly full_name?: string;
  readonly description?: string | null;
  readonly html_url?: string;
  readonly homepage?: string | null;
  readonly stargazers_count?: number;
  readonly language?: string | null;
  readonly license?: { readonly spdx_id?: string | null } | null;
  readonly private?: boolean;
}

/** Map a GitHub repos JSON + README text into a payload (pure; used by tests). */
export function githubPayloadFromJson(slug: GitHubSlug, repo: GitHubRepoJson, readme: string, fetchedAt: string): SourcePayload {
  const name = cleanText(repo.name ?? slug.name, 48) || slug.name;
  const language = cleanText(repo.language ?? "", 24) || undefined;
  const spdx = repo.license?.spdx_id;
  const description = cleanText(repo.description ?? "", 120);
  return {
    kind: "github",
    name,
    tagline: description || extractReadmeTagline(readme) || `${name} on GitHub`,
    url: repo.html_url && /^https:\/\/github\.com\//.test(repo.html_url) ? repo.html_url : `https://github.com/${slug.fullName}`,
    ...(typeof repo.stargazers_count === "number" ? { stars: repo.stargazers_count } : {}),
    ...(language ? { language } : {}),
    ...(spdx && spdx !== "NOASSERTION" ? { license: cleanText(spdx, 24) } : {}),
    installCommand: inferInstallCommand({ fullName: repo.full_name ?? slug.fullName, name, language }),
    features: extractReadmeFeatures(readme),
    fetchedAt
  };
}

async function ingestGitHub(slug: GitHubSlug, opts: IngestOptions): Promise<SourcePayload> {
  const token = opts.token ?? process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const base = `https://api.github.com/repos/${encodeURIComponent(slug.owner)}/${encodeURIComponent(slug.name)}`;
  const common = { headers, timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes, fetchImpl: opts.fetchImpl, lookupImpl: opts.lookupImpl };
  const repoRes = await safeFetch(base, common);
  if (repoRes.status === 404) {
    throw new IngestError(`GitHub repo ${slug.fullName} not found (404)`, token ? "check the slug or token scope (private repos need repo access)" : "check the slug; for a private repo export GITHUB_TOKEN", 404);
  }
  if (repoRes.status === 403 || repoRes.status === 429) {
    const remaining = repoRes.headers.get("x-ratelimit-remaining");
    throw new IngestError(
      `GitHub API ${repoRes.status}${remaining === "0" ? " (rate-limited)" : ""} for ${slug.fullName}`,
      token ? "token rate limit hit; retry later" : "export GITHUB_TOKEN to raise the rate limit",
      repoRes.status
    );
  }
  if (repoRes.status !== 200) throw new IngestError(`GitHub API returned HTTP ${repoRes.status} for ${slug.fullName}`, undefined, repoRes.status);
  let repo: GitHubRepoJson;
  try {
    repo = JSON.parse(repoRes.body.toString("utf8")) as GitHubRepoJson;
  } catch {
    throw new IngestError(`GitHub API returned non-JSON for ${slug.fullName}`);
  }
  let readme = "";
  const readmeRes = await safeFetch(`${base}/readme`, { ...common, headers: { ...headers, Accept: "application/vnd.github.raw+json" } }).catch(() => null);
  if (readmeRes && readmeRes.status === 200) readme = readmeRes.body.toString("utf8");
  return githubPayloadFromJson(slug, repo, readme, new Date().toISOString());
}

/**
 * Read `root/<name>` only when it is a regular file whose real path stays inside `root`
 * (symlinks to `~/.aws/credentials`, `/dev/zero` etc. are ignored), capped at the ingest byte limit.
 */
export function readLocalFileCapped(root: string, name: string, maxBytes = DEFAULT_INGEST_MAX_BYTES): string | undefined {
  let real: string;
  try {
    const base = realpathSync(root);
    const p = join(base, name);
    if (!existsSync(p)) return undefined;
    real = realpathSync(p);
    if (!real.startsWith(base + sep)) return undefined;
    const st = statSync(real);
    if (!st.isFile() || st.size > maxBytes) return undefined;
  } catch {
    return undefined;
  }
  const fd = openSync(real, "r");
  try {
    const buf = Buffer.alloc(maxBytes + 1);
    const n = readSync(fd, buf, 0, buf.length, 0);
    if (n > maxBytes) return undefined;
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** Local directory → payload (package.json / pyproject.toml / Cargo.toml / go.mod + README). */
export function ingestLocalDir(dir: string, fetchedAt = new Date().toISOString()): SourcePayload {
  const abs = resolve(dir);
  const read = (f: string): string | undefined => readLocalFileCapped(abs, f);
  let name = basename(abs);
  let tagline = "";
  let language: string | undefined;
  let license: string | undefined;
  let url: string | undefined;
  interface LocalPkgJson { name?: string; bin?: unknown; private?: boolean; description?: string; license?: unknown; homepage?: unknown }
  let pkgJson: LocalPkgJson | null = null;
  let pyprojectName: string | undefined;
  let cargoName: string | undefined;
  let goModule: string | undefined;

  const pkgText = read("package.json");
  if (pkgText) {
    try {
      const parsed = JSON.parse(pkgText) as LocalPkgJson;
      pkgJson = parsed;
      if (typeof parsed.name === "string") name = parsed.name;
      tagline = cleanText(parsed.description, 120);
      license = typeof parsed.license === "string" ? cleanText(parsed.license, 24) : undefined;
      language = existsSync(join(abs, "tsconfig.json")) ? "TypeScript" : "JavaScript";
      if (typeof parsed.homepage === "string" && /^https:\/\//.test(parsed.homepage)) url = parsed.homepage;
    } catch {
      pkgJson = null;
    }
  }
  const py = read("pyproject.toml");
  if (py) {
    pyprojectName = tomlValue(py, "project", "name") ?? tomlValue(py, "tool.poetry", "name");
    if (!pkgJson) {
      name = pyprojectName ?? name;
      tagline = tagline || cleanText(tomlValue(py, "project", "description") ?? tomlValue(py, "tool.poetry", "description"), 120);
      language = "Python";
    }
  }
  const cargo = read("Cargo.toml");
  if (cargo) {
    cargoName = tomlValue(cargo, "package", "name");
    if (!pkgJson && !py) {
      name = cargoName ?? name;
      tagline = tagline || cleanText(tomlValue(cargo, "package", "description"), 120);
      license = license ?? tomlValue(cargo, "package", "license");
      language = "Rust";
    }
  }
  const gomod = read("go.mod");
  if (gomod) {
    goModule = gomod.match(/^module\s+(\S+)/m)?.[1];
    if (!pkgJson && !py && !cargo) {
      name = goModule ? goModule.split("/").pop()! : name;
      language = "Go";
    }
  }
  const readmeName = ["README.md", "readme.md", "Readme.md", "README.markdown", "README"].find((f) => existsSync(join(abs, f)));
  const readme = readmeName ? (read(readmeName) ?? "") : "";
  if (!tagline) tagline = extractReadmeTagline(readme);
  if (!license) {
    const lic = read("LICENSE") ?? read("LICENSE.md");
    if (lic) license = /MIT License/i.test(lic) ? "MIT" : /Apache License/i.test(lic) ? "Apache-2.0" : /GNU GENERAL PUBLIC/i.test(lic) ? "GPL" : undefined;
  }
  return {
    kind: "local",
    name: cleanText(name, 48) || basename(abs),
    tagline: tagline || `${cleanText(name, 48)}${language ? ` — a ${language} project` : ""}`,
    ...(url ? { url } : {}),
    ...(language ? { language } : {}),
    ...(license ? { license } : {}),
    installCommand: inferInstallCommand({ name, language, pkgJson, pyprojectName, cargoName, goModule }),
    features: extractReadmeFeatures(readme),
    fetchedAt
  };
}

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

async function downloadOgImage(imageUrl: string, pageUrl: string, opts: IngestOptions): Promise<string | undefined> {
  try {
    const abs = new URL(imageUrl, pageUrl);
    if (abs.protocol !== "https:") return undefined;
    const res = await safeFetch(abs.href, { timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes, fetchImpl: opts.fetchImpl, lookupImpl: opts.lookupImpl });
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const ext = IMAGE_EXT[type];
    if (res.status !== 200 || !ext || res.body.byteLength === 0) return undefined;
    const dir = join(opts.templateDir ?? TEMPLATE_DIR, "public", "ingest");
    mkdirSync(dir, { recursive: true });
    const host = new URL(pageUrl).hostname.replace(/[^a-z0-9.-]/gi, "-");
    const file = `${host}-og.${ext}`;
    writeFileSync(join(dir, file), res.body);
    return `public/ingest/${file}`;
  } catch {
    return undefined;
  }
}

async function ingestUrl(input: string, opts: IngestOptions): Promise<SourcePayload> {
  const res = await safeFetch(input, { headers: { Accept: "text/html,application/xhtml+xml" }, timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes, fetchImpl: opts.fetchImpl, lookupImpl: opts.lookupImpl });
  if (res.status !== 200) throw new IngestError(`${new URL(input).host} returned HTTP ${res.status}`, "check the URL is public");
  const meta = parseOgMeta(res.body.toString("utf8"));
  const host = new URL(res.url).hostname.replace(/^www\./, "");
  const ogImagePath = meta.image && opts.downloadImage !== false ? await downloadOgImage(meta.image, res.url, opts) : undefined;
  const name = meta.siteName ?? meta.title?.split(/\s[|–—-]\s/)[0]?.trim() ?? host;
  return {
    kind: "url",
    name: cleanText(name, 48) || host,
    tagline: meta.description ?? meta.title ?? `Launch film for ${host}`,
    url: res.url,
    features: [],
    ...(ogImagePath ? { ogImagePath } : {}),
    fetchedAt: new Date().toISOString()
  };
}

/** Classify the input string. */
export function classifySource(input: string, isLocalPath: (p: string) => boolean = (p) => existsSync(p)): "github" | "local" | "url" {
  const trimmed = input.trim();
  if (isLocalPath(trimmed) && !/^https?:\/\//i.test(trimmed)) return "local";
  if (parseGitHubSlug(trimmed, { isLocalPath })) return "github";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return "url";
  throw new IngestError(`cannot interpret "${trimmed}"`, "pass owner/repo, https://github.com/owner/repo, an https:// URL or an existing directory");
}

/** Ingest a GitHub repo, local directory or HTTPS URL into a SourcePayload. */
export async function ingestSource(input: string, opts: IngestOptions = {}): Promise<SourcePayload> {
  const kind = classifySource(input);
  if (kind === "local") {
    if (!statSync(resolve(input)).isDirectory()) throw new IngestError(`${input} is not a directory`);
    return ingestLocalDir(input);
  }
  if (kind === "github") return ingestGitHub(parseGitHubSlug(input)!, opts);
  const u = new URL(input.trim());
  assertHttps(u);
  return ingestUrl(u.href, opts);
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const [input] = argPositionals(argv);
  if (!input) {
    console.error("usage: tsx scripts/ingest-source.ts <owner/repo|https-url|dir> [--json] [--no-image]");
    process.exit(1);
  }
  ingestSource(input, { downloadImage: !argFlag(argv, "no-image") })
    .then((p) => {
      if (argFlag(argv, "json")) console.log(JSON.stringify(p, null, 2));
      else {
        console.log(`[ingest] ${p.kind} ${p.name}${p.stars !== undefined ? ` ★${p.stars}` : ""} — ${p.tagline}`);
        if (p.installCommand) console.log(`  install: ${p.installCommand}`);
        p.features.forEach((f, i) => console.log(`  feature ${i + 1}: ${f}`));
      }
    })
    .catch((err: unknown) => {
      console.error(`[ingest] FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
