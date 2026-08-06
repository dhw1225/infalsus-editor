import { SCHEMA_VERSION } from "./types";

function manifestVersion(input: unknown): number | undefined {
  if (!input || typeof input !== "object") return undefined;
  const manifest = (input as { manifest?: unknown }).manifest;
  if (!manifest || typeof manifest !== "object") return undefined;
  const version = (manifest as { schemaVersion?: unknown }).schemaVersion;
  return typeof version === "number" ? version : undefined;
}

/**
 * Single entry point for future on-disk upgrades. The native project rollout
 * intentionally has no v1 JSON migration; future migrations must clone input
 * and never mutate the parsed source object.
 */
export function migrateProjectBundle(input: unknown): unknown {
  const version = manifestVersion(input);
  if (version === SCHEMA_VERSION) return input;
  if (version === undefined) throw new Error("Project manifest schemaVersion is missing");
  if (version > SCHEMA_VERSION) {
    throw new Error(`Project schema v${version} is newer than this editor supports (v${SCHEMA_VERSION})`);
  }
  throw new Error(`No migration is registered for project schema v${version}`);
}
