// Cloudflare Worker: mounts Cloudflare Pages sites under root-domain subpaths on auraone.ai
// so they inherit auraone.ai's domain authority and daily Googlebot crawl budget:
//   - https://auraone.ai/aura3d/*     -> https://aura3d.pages.dev/*
//   - https://auraone.ai/auraglass/*  -> https://auraglasswebsite.pages.dev/*
//   - https://auraone.ai/sitemap.xml  -> origin sitemap index + idempotent child sitemaps
//   - https://aura3d.auraone.ai/*     -> 301 https://auraone.ai/aura3d/*
//   - https://auraglass.auraone.ai/*  -> 301 https://auraone.ai/auraglass/*

const MOUNTS = [
  {
    prefix: "/aura3d",
    upstream: "https://aura3d.pages.dev",
    subdomain: "aura3d.auraone.ai",
    keepNoindex: (upstreamPath) =>
      upstreamPath.endsWith("/route-health.json") || upstreamPath.startsWith("/previews/source/"),
  },
  {
    prefix: "/auraglass",
    upstream: "https://auraglasswebsite.pages.dev",
    subdomain: "auraglass.auraone.ai",
    keepNoindex: () => false,
  },
];

const CHILD_SITEMAPS = [
  "https://auraone.ai/aura3d/sitemap.xml",
  "https://auraone.ai/auraglass/sitemap.xml",
];

function rewriteLocation(location, mount) {
  if (!location) return location;
  if (location.startsWith(mount.upstream)) {
    const rest = location.slice(mount.upstream.length) || "/";
    return `https://auraone.ai${mount.prefix}${rest.startsWith("/") ? rest : `/${rest}`}`;
  }
  if (location.startsWith("/") && !location.startsWith("//")) {
    if (location === mount.prefix || location.startsWith(`${mount.prefix}/`)) {
      return `https://auraone.ai${location}`;
    }
    return `https://auraone.ai${mount.prefix}${location}`;
  }
  return location;
}

async function handleSitemapIndex(request) {
  const upstream = await fetch(request);
  const ct = upstream.headers.get("content-type") || "";
  if (upstream.status !== 200 || !ct.includes("xml")) return upstream;
  let xml = await upstream.text();
  if (!xml.includes("</sitemapindex>")) {
    return new Response(xml, { status: upstream.status, headers: upstream.headers });
  }
  const toInsert = CHILD_SITEMAPS
    .filter((loc) => !xml.includes(`<loc>${loc}</loc>`))
    .map((loc) => `<sitemap>\n<loc>${loc}</loc>\n</sitemap>`)
    .join("");
  if (toInsert) {
    xml = xml.replace("</sitemapindex>", `${toInsert}\n</sitemapindex>`);
  }
  const headers = new Headers(upstream.headers);
  headers.delete("content-length");
  return new Response(xml, { status: upstream.status, headers });
}

async function proxyMount(request, url, mount) {
  // Redirect bare /aura3d or /auraglass -> /aura3d/ or /auraglass/ cleanly in 1 hop.
  if (url.pathname === mount.prefix) {
    return Response.redirect(`https://auraone.ai${mount.prefix}/${url.search}`, 301);
  }

  const upstreamPath = url.pathname.slice(mount.prefix.length) || "/";
  const targetUrl = `${mount.upstream}${upstreamPath}${url.search}`;

  const upstreamHeaders = new Headers();
  for (const h of ["accept", "accept-encoding", "accept-language", "if-none-match", "if-modified-since", "range", "user-agent"]) {
    const val = request.headers.get(h);
    if (val) upstreamHeaders.set(h, val);
  }

  const upstreamResp = await fetch(targetUrl, {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers: upstreamHeaders,
    redirect: "manual",
  });

  const respHeaders = new Headers(upstreamResp.headers);

  // Strip pages.dev's X-Robots-Tag: noindex on indexable canonical routes under auraone.ai.
  if (!mount.keepNoindex(upstreamPath)) {
    const xRobots = respHeaders.get("x-robots-tag");
    if (xRobots && /noindex/i.test(xRobots)) {
      respHeaders.delete("x-robots-tag");
    }
  }

  // Rewrite relative or pages.dev redirect targets to stay under https://auraone.ai/<prefix>.
  const location = respHeaders.get("location");
  if (location && upstreamResp.status >= 300 && upstreamResp.status < 400) {
    respHeaders.set("location", rewriteLocation(location, mount));
  }

  // Prevent Cloudflare Pages upstream host leakage in Vary / Link headers.
  respHeaders.set("x-auraone-subpath", mount.prefix);

  return new Response(upstreamResp.body, {
    status: upstreamResp.status,
    statusText: upstreamResp.statusText,
    headers: respHeaders,
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    // 1. Subdomain -> canonical root-domain subfolder 301 redirects (single hop).
    for (const mount of MOUNTS) {
      if (host === mount.subdomain) {
        const path = url.pathname.startsWith("/") ? url.pathname : `/${url.pathname}`;
        return Response.redirect(`https://auraone.ai${mount.prefix}${path}${url.search}`, 301);
      }
    }

    // 2. Root-domain sitemap index enrichment.
    if (host === "auraone.ai" && url.pathname === "/sitemap.xml") {
      return handleSitemapIndex(request);
    }

    // 3. Root-domain subpath mounts (/aura3d/*, /auraglass/*).
    if (host === "auraone.ai") {
      for (const mount of MOUNTS) {
        if (url.pathname === mount.prefix || url.pathname.startsWith(`${mount.prefix}/`)) {
          return proxyMount(request, url, mount);
        }
      }
    }

    return fetch(request);
  },
};
