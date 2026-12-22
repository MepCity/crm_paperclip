import { describe, expect, it } from "vitest";
import { describeCampaignMembershipContract } from "../../campaign-contract-suite";
import { describeRecordServiceContract } from "../../contract-suite";
import { campaignsRecordServiceContractModule } from "../../contract-suite-module";
import { campaignMemberStatuses } from "../campaign-members/picklists";
import { generateFixtureCampaignMembers } from "../campaign-members/seed";
import { createFixtureRecordService } from "../index";
import { fixtureModules, supportedModules } from "../registry";
import { campaignsMetadata } from "./metadata";
import { campaignsPicklists } from "./picklists";
import { generateFixtureCampaigns } from "./seed";
import source from "./source-table.json";
import { campaignsViews } from "./views";

describeRecordServiceContract(
  "fixture Campaigns",
  createFixtureRecordService,
  campaignsRecordServiceContractModule,
);
describeCampaignMembershipContract("fixture", createFixtureRecordService);
describe("Campaigns source and seed", () => {
  it("matches the sanitized export field/type/flags, layout, picklists and four criteria tables", () => {
    expect(campaignsMetadata.fields).toEqual(
      source.fields.map((field) => ({
        ...field,
        // Mandatory in the create layout, not flagged in the field export.
        ...(field.apiName === "Type" ? { required: true } : {}),
        ...(field.dataType === "picklist" ? { picklist: campaignsPicklists[field.apiName] } : {}),
      })),
    );
    expect(campaignsMetadata.layout).toEqual(source.layout);
    expect(campaignsPicklists).toEqual(source.picklists);
    expect(campaignsViews).toEqual(source.views);
    expect(campaignsMetadata.fields).toHaveLength(21);
    expect(campaignsPicklists.Type).toHaveLength(13);
    expect(campaignsPicklists.Status).toHaveLength(5);
  });
  it("keeps seeds deterministic with date ranges, hierarchy and every member status", () => {
    const rows = generateFixtureCampaigns();
    expect(rows).toEqual(generateFixtureCampaigns());
    expect(rows).toHaveLength(250);
    const dates = rows.map((row) => String(row.fields.Start_Date));
    expect(dates.some((date) => date < "2026-01-15")).toBe(true);
    expect(dates).toContain("2026-01-15");
    expect(dates.some((date) => date > "2026-01-15")).toBe(true);
    expect(rows[2]?.fields.Parent_Campaign).toMatchObject({ id: rows[1]?.id });
    const members = generateFixtureCampaignMembers();
    expect(members).toEqual(generateFixtureCampaignMembers());
    expect(members.map((row) => row.fields.Member_Status)).toEqual(campaignMemberStatuses);
    for (const row of members)
      for (const field of ["Campaign", "Lead", "Contact"]) {
        const ref = row.fields[field];
        if (ref && typeof ref === "object" && "module" in ref && "id" in ref)
          expect(
            fixtureModules[String(ref.module)]
              ?.generateSeed(new Date("2026-01-15T12:00:00Z"))
              .some((target) => target.id === ref.id),
          ).toBe(true);
      }
    expect(supportedModules).not.toContain("Campaign_Members");
  });
});

describe("Campaign dates", () => {
  it("refuses an end date before the start date, on create and on edit (A5-26)", async () => {
    const service = createFixtureRecordService({
      orgId: "00000000-0000-4000-8000-0000000000a5",
      orgSlug: "campaign-dates",
      orgName: "Campaign dates",
      userId: "campaign-user",
      role: "admin",
    });
    await expect(
      service.create("Campaigns", {
        Campaign_Name: "Backwards",
        Type: "Webinar",
        Start_Date: "2027-01-10",
        End_Date: "2027-01-05",
      }),
    ).rejects.toMatchObject({
      code: "validation",
      fieldErrors: { End_Date: ["The end date cannot be before the start date."] },
    });
    const same = await service.create("Campaigns", {
      Campaign_Name: "One day",
      Type: "Webinar",
      Start_Date: "2027-01-10",
      End_Date: "2027-01-10",
    });
    await expect(
      service.update("Campaigns", same.id, { Start_Date: "2027-01-11" }),
    ).rejects.toMatchObject({ code: "validation" });
    const open = await service.create("Campaigns", {
      Campaign_Name: "Open",
      Type: "Webinar",
      Start_Date: "2027-01-10",
    });
    expect(open.fields.End_Date ?? null).toBeNull();
    // A write that leaves the dates alone is not refused.
    const renamed = await service.update("Campaigns", same.id, { Campaign_Name: "Renamed" });
    expect(renamed.fields.Campaign_Name).toBe("Renamed");
  });
});
