import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const cargoToml = await readFile(resolve(root, "src-tauri", "Cargo.toml"), "utf8");
const tauriConfig = JSON.parse(await readFile(resolve(root, "src-tauri", "tauri.conf.json"), "utf8"));
const cargoVersion = cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1];

const failures = [];
if (!cargoVersion) failures.push("Cargo package version was not found");
if (packageJson.version !== cargoVersion) {
  failures.push(`package.json ${packageJson.version} does not match Cargo.toml ${cargoVersion}`);
}
if (Object.hasOwn(tauriConfig, "version")) {
  failures.push("tauri.conf.json must inherit the Cargo package version");
}
if (JSON.stringify(tauriConfig.bundle?.targets) !== JSON.stringify(["nsis"])) {
  failures.push("the desktop release must target only NSIS");
}
if (tauriConfig.bundle?.windows?.nsis?.installMode !== "currentUser") {
  failures.push("the NSIS installer must use currentUser install mode");
}
if (tauriConfig.bundle?.windows?.webviewInstallMode?.type !== "skip") {
  failures.push("the Windows release must use the configured WebView2 install mode");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`release check: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`release check passed for ${cargoVersion} (Windows x64, NSIS current-user)`);
}
