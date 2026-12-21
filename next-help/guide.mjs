import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../docs.json", import.meta.url)));
const chinese = config.navigation.languages.find(({ language }) => language === "zh");
export const { groups } = chinese.tabs.find(({ tab }) => tab === "Teable Next");
export const pages = groups.flatMap(({ pages }) => pages);
export const site = "https://next-help.teable.ai";
