import { NotFoundError } from "@crm/core/errors";
import { RECENT_ITEMS_LIMIT } from "@crm/core/records/recent-items";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { listRecentItems, rememberRecentItem } from "./recent-items";

describe("recent items", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let member: Awaited<ReturnType<typeof addAccessTestMember>>;

  beforeAll(async () => {
    org = await createTestOrganization();
    member = await addAccessTestMember(org.ctx, {});
  });

  const lead = async (lastName: string) =>
    (await getRecordService(org.ctx).create("Leads", { Last_Name: lastName, Company: "Recent" }))
      .id;
  const names = async (ctx: typeof org.ctx) =>
    (await listRecentItems(ctx)).map((item) => item.name);

  it("lists what each user opened, newest first, under the current names", async () => {
    const first = await lead("First");
    const second = await lead("Second");
    for (const id of [first, second, first])
      await rememberRecentItem(org.ctx, { module: "Leads", id });
    await getRecordService(org.ctx).update("Leads", second, { Last_Name: "Renamed" });

    expect(await names(org.ctx)).toEqual(["First", "Renamed"]);
    expect(await names(member.ctx)).toEqual([]);
  });

  it("leaves out deleted records and refuses records the user cannot read", async () => {
    const gone = await lead("Gone");
    await rememberRecentItem(org.ctx, { module: "Leads", id: gone });
    await getRecordService(org.ctx).delete("Leads", [gone]);
    expect(await names(org.ctx)).not.toContain("Gone");

    const hidden = await lead("Hidden");
    await expect(
      rememberRecentItem(member.ctx, { module: "Leads", id: hidden }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await names(member.ctx)).toEqual([]);
  });

  it("keeps an opened meeting and refuses a module that has no record page", async () => {
    const { id } = await getRecordService(org.ctx).create("Events", {
      Event_Title: "Opened meeting",
      Meeting_Venue__s: "In-office",
      Start_DateTime: "2026-12-24T07:00:00.000Z",
      End_DateTime: "2026-12-24T08:00:00.000Z",
    });
    await rememberRecentItem(org.ctx, { module: "Events", id });
    expect((await listRecentItems(org.ctx))[0]).toEqual({
      module: "Events",
      id,
      name: "Opened meeting",
    });
    await expect(
      rememberRecentItem(org.ctx, { module: "Campaign_Members", id }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps a bounded list", async () => {
    for (let index = 0; index <= RECENT_ITEMS_LIMIT; index += 1)
      await rememberRecentItem(org.ctx, { module: "Leads", id: await lead(`Bulk ${index}`) });

    const kept = await names(org.ctx);
    expect(kept).toHaveLength(RECENT_ITEMS_LIMIT);
    expect(kept[0]).toBe(`Bulk ${RECENT_ITEMS_LIMIT}`);
  });
});
