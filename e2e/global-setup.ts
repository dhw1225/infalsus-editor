import type { FullConfig } from "@playwright/test";
import { createServer } from "vite";

export default async function globalSetup(config: FullConfig) {
  const base = new URL(config.projects[0].use.baseURL!);
  // Respect an existing development server. Otherwise keep the server in
  // the test process so startup errors and shutdown stay visible to the run.
  const existing = await fetch(base).catch(() => undefined);
  if (existing?.ok) return;

  const server = await createServer({
    server: {
      host: base.hostname,
      port: Number(base.port),
      strictPort: true,
      // No hot reload or file watchers during a timed input trace.
      watch: null,
      hmr: false,
    },
  });
  await server.listen();
  return () => server.close();
}
