import { audienceChoices } from "@crm/core/audience";
import { foldCase } from "@crm/core/text";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { operations } from "@/lib/api/wire/operations";
import { defineTool, fittingRows } from "../tool";
import { pageInput } from "./records";
import { runOperation } from "./writing";

interface Listed {
  users?: readonly { id: string; full_name: string; email: string }[];
}

export const getUsers = defineTool({
  name: "getUsers",
  title: "List users",
  description:
    "The people whom this person may choose as the owner of a record, with the ids for Owner and other user fields.",
  access: "read",
  input: z.strictObject({
    search: z.string().trim().min(1).max(100).optional().describe("Part of a name or an address."),
    page: pageInput,
    per_page: z.number().int().min(1).max(200).default(50),
  }),
  async run(tools, { search, page, per_page }) {
    const { ctx } = tools;
    const { users = [] } = ((await runOperation(tools, operations.users, {
      params: { module: "" },
      query: { per_page: "1000000" },
    })) ?? {}) as Listed;
    const wanted = foldCase(search ?? "");
    const found = users.filter((user) =>
      [user.full_name, user.email].some((text) => foldCase(text).includes(wanted)),
    );
    const { rows, cut } = fittingRows(
      found.slice((page - 1) * per_page, page * per_page).map(({ id, full_name, email }) => ({
        ...{ id, name: full_name, email },
        ...(id === ctx.userId ? { you: true } : {}),
      })),
    );
    return {
      ...{ users: rows, found: found.length, page },
      ...(page * per_page < found.length ? { next_page: page + 1 } : {}),
      ...(cut ? { note: "Not all users of this page fit. Ask for a smaller per_page." } : {}),
    };
  },
});

export const getProfiles = defineTool({
  name: "getProfiles",
  title: "List profiles",
  description:
    "The profiles of the organization with the ids that modules, buttons, links, pages and wizards ask for.",
  access: "read",
  input: z.strictObject({}),
  async run({ ctx }) {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return { profiles: named((await audienceChoices(ctx)).profile) };
  },
});

export const getRoles = defineTool({
  name: "getRoles",
  title: "List roles",
  description:
    "The roles of the organization with the ids that views and pages can be shared with.",
  access: "read",
  input: z.strictObject({}),
  async run({ ctx }) {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return { roles: named((await audienceChoices(ctx)).role) };
  },
});

const named = (choices: readonly { id: string; name: string }[]) =>
  choices.map(({ id, name }) => ({ id, name }));

export const getOrganization = defineTool({
  name: "getOrganization",
  title: "Describe the organization",
  description: "Home currency, time zone of the organization and of the person, and the time now.",
  access: "read",
  input: z.strictObject({}),
  async run({ ctx, records }) {
    const { isoCode, name, symbol } = await records.getHomeCurrency();
    const timeZone = ctx.timeZone ?? "UTC";
    return {
      name: ctx.orgName,
      home_currency: { code: isoCode, name, symbol },
      time_zone: ctx.orgTimeZone ?? timeZone,
      person: { id: ctx.userId, time_zone: timeZone, now: localTime(new Date(), timeZone) },
    };
  },
});

/** `2026-12-24T14:30:00+03:00`, the way the tools that write want it. */
function localTime(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      ...{ timeZone, hourCycle: "h23", timeZoneName: "longOffset" },
      ...{ year: "numeric", month: "2-digit", day: "2-digit" },
      ...{ hour: "2-digit", minute: "2-digit", second: "2-digit" },
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  const offset = (parts.timeZoneName ?? "").replace("GMT", "") || "Z";
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}
