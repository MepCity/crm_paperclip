export function isDatabaseFailure(error: unknown, databaseUrl?: string): boolean {
  return databaseFailureCode(error, databaseUrl) !== undefined;
}

/**
 * The SQLSTATE or network code of an error that says that the database could not be reached or does not have the expected
 * schema, rather than that the work itself is wrong. Such work must be kept, not failed.
 */
export function databaseFailureCode(
  error: unknown,
  databaseUrl = process.env.DATABASE_URL,
): string | undefined {
  let port: number | undefined;
  try {
    port = databaseUrl ? Number(new URL(databaseUrl).port || 5432) : undefined;
  } catch {
    port = undefined;
  }
  let query = false;
  for (let next = error, depth = 0; next && depth < 8; depth++) {
    const link = next as Partial<{
      code: string;
      message: string;
      port: number;
      query: unknown;
      cause: unknown;
      errors: unknown[];
    }>;
    // The query wrapper of the database client: what lies below came from the database.
    query ||= typeof link.query === "string";
    const code = typeof link.code === "string" ? link.code : "";
    // Connection, resources, system, sign-in; server shutting down; missing table, column,
    // function, type or database.
    if (/^(08|28|53|58)[0-9A-Z]{3}$/.test(code)) return code;
    if (/^(57P0\d|42P01|42703|42883|42704|3D000)$/.test(code)) return code;
    // A refused webhook address is not the database: ask for its port or its query.
    if (NETWORK.has(code) && (query || (port !== undefined && link.port === port))) return code;
    if (LOST.test(link.message ?? "")) return "connection";
    next = link.cause ?? link.errors?.[0];
  }
  return undefined;
}

/** The driver gives these no code; the last one is a query after the connection was lost. */
const LOST =
  /Connection terminated|timeout exceeded when trying to connect|connection error and is not queryable/;

const NETWORK = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
