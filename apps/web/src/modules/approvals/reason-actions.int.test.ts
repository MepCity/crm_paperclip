import type { OrgContext } from "@crm/core";
import { getRejectReasons } from "@crm/core/approvals";
import { listAudit } from "@crm/core/audit-log";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { storeRejectReasons } from "./reason-actions";

const session = vi.hoisted(() => ({ ctx: undefined as unknown }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<object>()),
  requireOrgContext: async () => session.ctx,
}));
vi.mock("@/i18n/request", () => ({ getUiTranslations: async () => translator("tr") }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

it("notes every change of the reasons in the audit log, and refuses members", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: member } = await addTestMember(ctx, "member");
  const as = (who: OrgContext) => {
    session.ctx = who;
  };
  as(ctx);
  const { revision, reasons } = await getRejectReasons(ctx);
  const [invalid, ...rest] = reasons;
  if (!invalid) throw new Error("The ready reasons are missing.");
  const input = {
    revision,
    reasons: [{ ...invalid, active: false }, ...rest, { id: null, name: "Kaşe yok", active: true }],
  };
  as(member);
  expect(await storeRejectReasons("x", input)).toEqual(expect.any(String));
  as(ctx);
  expect(await storeRejectReasons("x", input)).toBeNull();
  const { entries } = await listAudit(ctx, { entity: "setting:review_processes" });
  expect(entries.map(({ action, targetName }) => `${action} ${targetName}`).sort()).toEqual([
    "created Kaşe yok",
    "deactivated Geçersiz giriş",
  ]);
  // Saved from an old page.
  expect(await storeRejectReasons("x", input)).toEqual(expect.any(String));
});
