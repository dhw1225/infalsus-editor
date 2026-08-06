import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

const SERVER_URL = "http://127.0.0.1:1420";

async function serverReady(): Promise<boolean> {
  try {
    const response = await fetch(SERVER_URL);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForServer(server: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await serverReady()) return;
    if (server.exitCode !== null) {
      throw new Error(`Vite exited before becoming ready (code ${server.exitCode})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  server.kill();
  throw new Error("Timed out waiting for the Vite E2E server");
}

export default async function globalSetup(): Promise<(() => Promise<void>) | undefined> {
  if (await serverReady()) return undefined;
  const viteEntry = path.resolve("node_modules/vite/bin/vite.js");
  const server = spawn(process.execPath, [viteEntry, "--host", "127.0.0.1"], {
    cwd: process.cwd(),
    stdio: "ignore",
    windowsHide: true,
  });
  await waitForServer(server);
  return async () => {
    if (server.exitCode === null) server.kill();
    await new Promise<void>((resolve) => {
      if (server.exitCode !== null) resolve();
      else {
        const timeout = setTimeout(resolve, 2_000);
        server.once("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
      }
    });
  };
}
