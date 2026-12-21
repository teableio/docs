import { readFileSync, renameSync, rmdirSync } from "node:fs";
import { pages, site } from "./guide.mjs";

process.chdir(import.meta.dirname);
const routes = new Set(pages.map((page) => "/" + page));
for (const route of routes) {
  const dir = "dist" + route;
  const html = readFileSync(dir + "/index.html", "utf8");
  if (!html.includes('rel="canonical" href="' + site + route + '"')) {
    throw new Error("Incorrect canonical URL for " + route);
  }
  for (const [, path] of html.matchAll(/href="(\/zh\/[^"?#]+)/g)) {
    if (!routes.has(path)) throw new Error(route + " links outside the published guide: " + path);
  }

  // Pages serves /name.html at /name, and /name/index.html at /name/.
  // Flatten after indexing to keep original links, search results and canonicals in sync.
  renameSync(dir + "/index.html", dir + ".html");
  rmdirSync(dir);
}
