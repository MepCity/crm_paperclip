import { type Database, sql } from "@crm/db";
import { getDb } from "./database";

/**
 * Whether the database has every migration this code needs. A database that has more (another
 * instance was updated first) is ready: only missing names count.
 */
export type SchemaState = "ready" | "database_update_required" | "database_unavailable";

export interface SchemaGate {
  /** The last known state. Costs no query once the database is ready, or between two checks. */
  state(): Promise<SchemaState>;
  /** Runs `start` once the database is ready, now or later. Resolves after the first check. */
  whenReady(start: () => void, options?: { keepAlive?: boolean }): Promise<void>;
}

/** Names of the migrations the database lacks. Throws when the database cannot be asked. */
export async function missingMigrations(
  required: readonly string[],
  db: Database = getDb(),
): Promise<string[]> {
  let applied: Set<string>;
  try {
    const result = await db.execute<{ name: string }>(sql`select name from crm_migrations`);
    applied = new Set(result.rows.map(({ name }) => name));
  } catch (error) {
    // No table, or no right to read it: the migrate command creates and grants both.
    const { code } = ((error as { cause?: unknown }).cause ?? error) as { code?: string };
    if (code !== "42P01" && code !== "42501") throw error;
    applied = new Set();
  }
  return required.filter((name) => !applied.has(name));
}

export function createSchemaGate(options: {
  required: readonly string[];
  missing?: (required: readonly string[]) => Promise<string[]>;
  retryMs?: number;
  log?: (message: string) => void;
}): SchemaGate {
  const { required, retryMs = 3_000 } = options;
  const missing = options.missing ?? missingMigrations;
  const log = options.log ?? ((message: string) => console.error(message));
  let current: SchemaState = required.length ? "database_update_required" : "ready";
  let first: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keepAlive = false;
  let said = "";
  const waiting: (() => void)[] = [];

  const say = (message: string) => {
    if (message === said) return;
    said = message;
    log(message);
  };
  const check = async (): Promise<void> => {
    try {
      const names = await missing(required);
      if (names.length === 0) {
        current = "ready";
        if (said) log("database: up to date, starting");
        for (const start of waiting.splice(0)) start();
        return;
      }
      current = "database_update_required";
      say(
        `database: ${names.length} migrations are missing (first: ${names[0]}). Requests are refused and background work waits. Run \`pnpm db:migrate\`; no restart is needed.`,
      );
    } catch (error) {
      current = "database_unavailable";
      say(`database: cannot be checked, waiting (${(error as Error).message})`);
    }
    timer = setTimeout(() => void check(), retryMs);
    if (!keepAlive) timer.unref?.();
  };
  const checked = (): Promise<void> => {
    if (current === "ready") return Promise.resolve();
    first ??= check();
    return first;
  };

  return {
    async state() {
      await checked();
      return current;
    },
    async whenReady(start, settings) {
      if (settings?.keepAlive) {
        keepAlive = true;
        timer?.ref?.();
      }
      if (current === "ready") return start();
      waiting.push(start);
      await checked();
    },
  };
}

// One gate per process, also when the built application holds several copies of this module.
const gateKey = Symbol.for("crm.schemaGate");
const shared = globalThis as typeof globalThis & { [gateKey]?: SchemaGate };

/**
 * The gate of this process. `next.config.ts` writes the list of migrations of the build into
 * CRM_REQUIRED_MIGRATIONS; without it (tests) nothing is required.
 */
export function schemaGate(
  required: readonly string[] = process.env.CRM_REQUIRED_MIGRATIONS?.split(",").filter(Boolean) ??
    [],
): SchemaGate {
  shared[gateKey] ??= createSchemaGate({ required });
  return shared[gateKey];
}
