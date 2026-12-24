import { access } from "node:fs/promises";
import { resolve } from "node:path";
import type { FullConfig } from "@playwright/test";
import { preview } from "vite";

export default async function setup(config: FullConfig) {
  const base = new URL(config.projects[0].use.baseURL!);
  const outDir = resolve(process.env.PLAYTEST_DIST_DIR || "dist");
  await access(resolve(outDir, "index.html"));
  const server = await preview({
    configFile: false,
    build: { outDir },
    preview: { host: base.hostname, port: Number(base.port), strictPort: true },
  });
  return () => server.close();
}
