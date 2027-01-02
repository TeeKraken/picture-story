// @vitest-environment node
import { describe, expect, it } from "vitest";
import { build, type Plugin } from "vite";

/** Builds the real app in memory, optionally with a different page title. */
async function builtWorker(title?: string) {
  const retitle: Plugin = {
    name: "retitle",
    transformIndexHtml: (html) => (title ? html.replace(/<title>.*?<\/title>/, `<title>${title}</title>`) : html),
  };
  const result = await build({ logLevel: "silent", build: { write: false }, plugins: [retitle] });
  if (!("output" in result)) throw new Error("expected a single build");
  const text = (name: string) => {
    const file = result.output.find((f) => f.fileName === name);
    if (file?.type !== "asset") throw new Error(`${name} was not built`);
    return String(file.source);
  };
  const config = /registerWorker\(self, (\{.*\})\);/.exec(text("sw.js"));
  if (!config) throw new Error("sw.js has no config");
  return { html: text("index.html"), ...(JSON.parse(config[1]) as { cacheName: string; precache: string[] }) };
}

describe("the built worker's cache name", () => {
  it("changes when only the page's HTML changes, so offline visitors get the new page", async () => {
    const before = await builtWorker();
    const same = await builtWorker();
    const after = await builtWorker("Only the title changed");

    expect(after.html).toContain("<title>Only the title changed</title>");
    expect(same.cacheName).toBe(before.cacheName);
    expect(after.cacheName).not.toBe(before.cacheName);
    // Only the page changed: the same files are cached, and the page is cached as "/".
    expect(after.precache).toEqual(before.precache);
    expect(before.precache).toContain("/");
    expect(before.precache).not.toContain("/index.html");
  }, 30_000);
});
