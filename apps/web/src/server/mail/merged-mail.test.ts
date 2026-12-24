import type { RecordData } from "@crm/core/records";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { mergedMailObserver } from "./merged-mail";
import { createMailSeed } from "./seed";
import { mailStates } from "./state";

const ctx = {
  ...{ orgId: "merged-mail", orgSlug: "merged-mail", orgName: "Merged mail", userId: "u" },
  role: "admin" as const,
};
afterEach(() => vi.restoreAllMocks());

it("gives the e-mails of merged deals to the one that stays, once", async () => {
  const { repository } = await createMailSeed(ctx, { includeMessages: true });
  vi.spyOn(mailStates, "open").mockResolvedValue({ repository } as never);
  const [first, second] = (await repository.read(ctx.orgId)).messages.map(({ id }) => id);
  const put = (messageId: string | undefined, module: "deals" | "contacts", recordId: string) =>
    repository.putLink({
      ...{ organizationId: ctx.orgId, messageId: messageId as string, module, recordId },
      ...{ source: "manual" as const, ambiguous: false },
    });
  await put(first, "deals", "master");
  await put(first, "deals", "one");
  await put(second, "deals", "two");
  await put(second, "deals", "other");
  await put(second, "contacts", "two");
  const record: RecordData = { id: "master", fields: {} };
  const event = { module: "Deals", kind: "edit" as const, record, previous: record, label: "" };
  const observer = mergedMailObserver(ctx);
  await observer.afterWrite(event);
  for (let told = 0; told < 2; told++)
    await observer.afterWrite({ ...event, merged: ["one", "two"] });
  const links = (await repository.read(ctx.orgId)).links
    .filter(({ recordId }) => ["master", "one", "two", "other"].includes(recordId))
    .map(({ messageId, module, recordId }) => [messageId, module, recordId].join(" "));
  expect(links.sort()).toEqual(
    [
      `${first} deals master`,
      `${second} deals master`,
      `${second} deals other`,
      `${second} contacts two`,
    ].sort(),
  );
});
