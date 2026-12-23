import { mkdirSync } from "node:fs";
import path from "node:path";
import { startLocalPostgres } from "@crm/db/local-postgres";
import { startWithSignalShutdown } from "@crm/db/signal-shutdown";
import { InstallationError } from "./format";
import { loadLocalSettings, repositoryRoot } from "./settings";

/** `--name value` and `--name`; undefined for anything that is not expected. */
export function readArguments(
  args: readonly string[],
  values: readonly string[],
  switches: readonly string[],
): Map<string, string> | undefined {
  const found = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const name = args[index] ?? "";
    // pnpm hands the separator through.
    if (name === "--" && index === 0) continue;
    if (found.has(name)) return undefined;
    if (switches.includes(name)) found.set(name, "");
    else if (values.includes(name)) {
      const value = args[++index];
      if (!value || value.startsWith("--")) return undefined;
      found.set(name, value);
    } else return undefined;
  }
  return found;
}

/** Folders on the command line are meant from where the operator stands. */
export const fromHere = (folder: string) => path.resolve(process.env.INIT_CWD ?? ".", folder);

/**
 * The database of this installation: DATABASE_URL, or the embedded one of `pnpm dev`. An embedded
 * server that already runs belongs to the application and is left running.
 */
export async function openInstallation(
  use: "read" | "replace",
): Promise<{ databaseUrl: string; stop(): Promise<void> }> {
  if (process.env.DATABASE_URL)
    return { databaseUrl: process.env.DATABASE_URL, stop: async () => undefined };
  const dataDir = path.join(repositoryRoot, ".data/postgres");
  mkdirSync(dataDir, { recursive: true });
  const server = await startWithSignalShutdown(async () => {
    const started = await startLocalPostgres({ dataDir });
    return started.adopted ? { ...started, stop: async () => undefined } : started;
  });
  // An idle application holds no connection, so this is the only sign that it is still there.
  if (use === "replace" && server.adopted)
    throw new InstallationError(
      "The embedded database is running. Stop the application first. If none runs, end the process that the first line of .data/postgres/postmaster.pid names.",
    );
  return { databaseUrl: server.urlFor("crm"), stop: server.stop };
}

export async function runCommand(work: () => Promise<void>): Promise<void> {
  // Everything written from here on is for its owner only.
  process.umask(0o077);
  loadLocalSettings();
  try {
    await work();
  } catch (error) {
    console.error(error instanceof InstallationError ? `\n${error.message}` : error);
    process.exitCode = 1;
  }
}

export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
