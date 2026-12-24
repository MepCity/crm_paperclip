import { describe, expect, it } from "vitest";
import { isDatabaseFailure } from "./database-failure";

const failure = (code: string, more: object = {}) =>
  Object.assign(new Error("x"), { code, ...more });
const query = (cause: Error) => Object.assign(new Error("Failed query", { cause }), { query: "q" });
const URL_ = "postgres://crm_app@127.0.0.1:5432/crm";

describe("isDatabaseFailure", () => {
  it("knows a database that is away or behind the code", () => {
    for (const code of ["08006", "53300", "57P01", "42P01", "42703", "28P01"])
      expect(isDatabaseFailure(query(failure(code)), URL_), code).toBe(true);
    expect(isDatabaseFailure(query(failure("ECONNREFUSED")), URL_)).toBe(true);
    expect(isDatabaseFailure(failure("ECONNREFUSED", { port: 5432 }), URL_)).toBe(true);
    for (const message of [
      "Connection terminated unexpectedly",
      "Client has encountered a connection error and is not queryable",
    ])
      expect(isDatabaseFailure(query(new Error(message)), URL_), message).toBe(true);
  });

  it("leaves failures of the work itself alone", () => {
    for (const code of ["23505", "23514", "22P02", "57014", "EPERM"])
      expect(isDatabaseFailure(query(failure(code)), URL_), code).toBe(false);
    // A webhook address that refuses is not the database.
    expect(isDatabaseFailure(failure("ECONNREFUSED", { port: 443 }), URL_)).toBe(false);
    expect(isDatabaseFailure(new Error("bad value"), URL_)).toBe(false);
    expect(isDatabaseFailure(undefined, URL_)).toBe(false);
  });
});
