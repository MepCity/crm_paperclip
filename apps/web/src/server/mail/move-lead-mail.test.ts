import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMailSeed } from "./seed";
import { mailReadSource, moveLeadMailToContact } from "./service";

const ctx = {
  orgId: "mail-move",
  orgSlug: "mail-move",
  orgName: "Mail move",
  userId: "u",
  role: "admin" as const,
};
afterEach(() => vi.restoreAllMocks());

it("moves a converted lead's email links to its contact once and leaves others alone", async () => {
  const { repository } = await createMailSeed(ctx, { includeMessages: true });
  vi.spyOn(mailReadSource, "create").mockResolvedValue({ repository } as never);
  const [first, second] = (await repository.read(ctx.orgId)).messages;
  const link = { organizationId: ctx.orgId, source: "manual" as const, ambiguous: false };
  await repository.putLink({
    ...link,
    messageId: first?.id as string,
    module: "leads",
    recordId: "7",
  });
  await repository.putLink({
    ...link,
    messageId: second?.id as string,
    module: "leads",
    recordId: "8",
  });
  const links = async () =>
    (await repository.read(ctx.orgId)).links
      .filter((row) => ["7", "8", "c1"].includes(row.recordId))
      .map((row) => [row.messageId, row.module, row.recordId]);
  await moveLeadMailToContact(ctx, "7", "c1");
  await moveLeadMailToContact(ctx, "7", "c1");
  expect((await links()).sort()).toEqual(
    [
      [first?.id, "contacts", "c1"],
      [second?.id, "leads", "8"],
    ].sort(),
  );
});
