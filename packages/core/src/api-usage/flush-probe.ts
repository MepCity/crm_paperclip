import { once } from "node:events";
import { createInterface } from "node:readline";
import { closeDb } from "@crm/db";
import { getDb } from "../database";
import type { OrgContext } from "../tenancy/types";
import { countApiCall, flushApiUsage } from "./counter";

const [raw = "", value = "0", route = ""] = process.argv.slice(2);
const ctx = JSON.parse(raw) as OrgContext;
const input = createInterface({ input: process.stdin });
console.log("ready");
await once(input, "line");
input.close();
for (let index = 0; index < Number(value); index++)
  countApiCall(ctx, { method: "GET", route, ok: true });
await flushApiUsage();
await closeDb(getDb());
