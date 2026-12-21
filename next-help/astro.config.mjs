import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { groups, site } from "./guide.mjs";

export default defineConfig({
  site,
  trailingSlash: "never",
  integrations: [
    starlight({
      title: "Teable Next",
      logo: { src: "../images/teable-logo.png" },
      favicon: "/images/teable-logo.png",
      locales: { root: { label: "简体中文", lang: "zh-CN" } },
      sidebar: groups.map(({ group, pages }) => ({ label: group, items: pages })),
      customCss: ["./src/site.css"],
      components: { PageTitle: "./src/PageTitle.astro" },
      credits: false,
    }),
  ],
});
