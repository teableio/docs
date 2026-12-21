import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import { pages } from "./guide.mjs";

process.chdir(import.meta.dirname);

// Build only the published Next navigation, leaving the Mintlify sources untouched.
if (!pages.includes("zh/basic/next/start") || new Set(pages).size !== pages.length) {
  throw new Error("Missing overview or duplicate Next page in docs.json");
}
const docs = "src/content/docs";
for (const path of [docs, "public/images"]) rmSync(path, { recursive: true, force: true });
mkdirSync(docs + "/zh/basic/next", { recursive: true });
mkdirSync("public/images/docs/next", { recursive: true });
copyFileSync("../images/teable-logo.png", "public/images/teable-logo.png");

for (const page of pages) {
  if (!/^zh\/basic\/next\/[a-z0-9-]+$/.test(page)) throw new Error("Unexpected page " + page);
  const source = readFileSync("../" + page + ".mdx", "utf8");
  const [, frontmatter, body] = source.match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]*)$/);
  const { title, description, sidebarTitle } = parse(frontmatter);
  const metadata = stringify({
    title, description, sidebar: { label: sidebarTitle ?? title },
    ...(title.startsWith("Teable Next ") && { head: [{ tag: "title", content: title }] }),
  });

  for (const [, src] of body.matchAll(/\bsrc="([^"]+)"/g)) {
    if (!/^\/images\/docs\/next\/[\w.-]+\.(png|webp|jpe?g)$/.test(src)) {
      throw new Error("Unexpected image in " + page + ": " + src);
    }
    copyFileSync(".." + src, "public" + src);
  }

  const mdx = body.replaceAll("className=", "class=").replace(/<img\s/g, "<Screenshot ");
  const components = 'import { Accordion, AccordionGroup, Card, CardGroup, Columns, Screenshot, Warning } from "../../../../../components.js"';
  writeFileSync(docs + "/" + page + ".mdx", "---\n" + metadata + "---\n\n" + components + "\n\n" + mdx);
}
