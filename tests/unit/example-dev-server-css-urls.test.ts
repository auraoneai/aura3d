import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { rewriteCssUrls, startExampleDevServer } from "../browser/example-dev-server";

describe("example dev server: relative url() in injected CSS", () => {
  const root = mkdtempSync(join(tmpdir(), "aura3d-devserver-css-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("resolves relative refs against the stylesheet and leaves absolute, data and fragment refs alone", () => {
    const css = [
      'src: url("./fonts/a.woff2") format("woff2");',
      "src: url('../x/b.png');",
      "src: url(c.svg);",
      'src: url("/abs.woff2");',
      'src: url("data:font/woff2;base64,AAAA");',
      'src: url("https://cdn.example/x.woff2");',
      "fill: url(#grad);"
    ].join("\n");
    expect(rewriteCssUrls(css, "/apps/shared/hud.css").split("\n")).toEqual([
      'src: url("/apps/shared/fonts/a.woff2") format("woff2");',
      "src: url('/apps/x/b.png');",
      "src: url(/apps/shared/c.svg);",
      'src: url("/abs.woff2");',
      'src: url("data:font/woff2;base64,AAAA");',
      'src: url("https://cdn.example/x.woff2");',
      "fill: url(#grad);"
    ]);
  });

  it("resolves quoted and url() @imports without dropping media queries or URL suffixes", () => {
    const css = `@import "./tokens.css?v=1" screen;
@import url('./theme.css#palette') layer(theme);
@import "/keep.css";
@import "https://cdn.example/base.css";`;
    expect(rewriteCssUrls(css, "/apps/shared/hud.css")).toBe(`@import "/apps/shared/tokens.css?v=1" screen;
@import url('/apps/shared/theme.css#palette') layer(theme);
@import "/keep.css";
@import "https://cdn.example/base.css";`);
  });

  it("an app importing a shared stylesheet gets nested stylesheet and font URLs that serve 200", async () => {
    mkdirSync(join(root, "apps", "showcase-port-shared", "fonts"), { recursive: true });
    mkdirSync(join(root, "apps", "showcase-tunnel", "src"), { recursive: true });
    writeFileSync(join(root, "apps", "showcase-port-shared", "fonts", "whitney-medium.woff2"), "wOF2");
    writeFileSync(join(root, "apps", "showcase-port-shared", "tokens.css"), ":root { --hud-token: green; }");
    writeFileSync(join(root, "apps", "showcase-port-shared", "hud.css"), '@import "./tokens.css";\n@font-face { font-family: "W"; src: url("./fonts/whitney-medium.woff2") format("woff2"); }\n');
    writeFileSync(join(root, "apps", "showcase-tunnel", "src", "main.ts"), 'import "../../showcase-port-shared/hud.css";\nexport {};\n');
    const server = await startExampleDevServer(root);
    try {
      const body = await (await fetch(`${server.origin}/apps/showcase-tunnel/src/main.ts`)).text();
      expect(body).toContain("/apps/showcase-port-shared/tokens.css");
      expect(body).toContain("/apps/showcase-port-shared/fonts/whitney-medium.woff2");
      expect(body).not.toContain("./fonts/whitney-medium.woff2");
      const tokens = await fetch(`${server.origin}/apps/showcase-port-shared/tokens.css`);
      expect(tokens.status).toBe(200);
      expect(await tokens.text()).toContain("--hud-token: green");
      const font = await fetch(`${server.origin}/apps/showcase-port-shared/fonts/whitney-medium.woff2`);
      expect(font.status).toBe(200);
      expect(font.headers.get("content-type")).toBe("font/woff2");
      // The URL the page resolved before the fix: the app's own directory, where no fonts exist.
      expect((await fetch(`${server.origin}/apps/showcase-tunnel/fonts/whitney-medium.woff2`)).status).toBe(404);
    } finally {
      await server.close();
    }
  }, 60_000);
});
