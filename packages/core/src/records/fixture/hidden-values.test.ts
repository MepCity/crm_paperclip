import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { CustomizationService } from "../../customization/service";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "../../customization/test-fields";
import type { OrgContext } from "../../tenancy/types";
import type { FieldValue } from "../contract";
import { createFixtureRecordHistoryService, createFixtureRecordService } from ".";
import { fixtureCustomizationPort } from "./metadata-projection";

const worked = { ...fieldBase, readOnly: true, massUpdate: false };
const setup = () => {
  const ctx = { orgId: randomUUID(), orgSlug: "h", orgName: "H", userId: "owner", role: "admin" };
  const owner = createFixtureRecordService(ctx as OrgContext);
  /** Somebody who sees every record, but not these fields. */
  const access = (hidden: readonly (readonly [module: string, field: string])[]) => async () =>
    buildAccessSnapshot({
      ...{ orgId: ctx.orgId, userId: "reader", version: 1, roles: [] },
      fieldRows: hidden.map(([module, field]) => ({ module, field, access: "hidden" as const })),
      profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
      ...{ members: [], groupMembers: [], rules: [] },
      defaults: ["Accounts", "Contacts", "Leads", "Deals", "Meetings"].map((module) => ({
        module,
        level: "public_read_write" as const,
      })),
    });
  const who = { ...ctx, userId: "reader", role: "member" } as OrgContext;
  return {
    ctx: ctx as OrgContext,
    owner,
    reader: (...hidden: (readonly [string, string])[]) =>
      createFixtureRecordService(who, { access: access(hidden) }),
    historyFor: (...hidden: (readonly [string, string])[]) =>
      createFixtureRecordHistoryService(who, { access: access(hidden) }),
  };
};

describe("values that would tell a hidden one", () => {
  it("shows the participants of a meeting by the name their reader may see", async () => {
    const { owner, reader, historyFor } = setup();
    const contact = await owner.create("Contacts", {
      First_Name: "Secretfirst",
      Last_Name: "Kaya",
    });
    const lead = await owner.create("Leads", {
      ...{ First_Name: "Secretlead", Last_Name: "Demir", Company: "Example" },
    });
    const person = (type: string, { id }: { id: string }, name: string) => ({
      ...{ type, id, name, email: null },
    });
    const participants = [
      person("contact", contact, "Secretfirst Kaya"),
      person("lead", lead, "Secretlead Demir"),
    ] as unknown as FieldValue;
    const event = await owner.create("Events", {
      ...{ Event_Title: "Visit", Meeting_Venue__s: "In-office", Participants: participants },
      ...{ Start_DateTime: "2027-01-10T09:00:00.000Z", End_DateTime: "2027-01-10T10:00:00.000Z" },
      Who_Id: { module: "Contacts", id: contact.id },
    });
    await owner.update("Events", event.id, { Participants: null });
    await owner.update("Events", event.id, { Participants: participants });
    const hidden = [
      ["Contacts", "First_Name"],
      ["Leads", "First_Name"],
    ] as const;
    const limited = reader(...hidden);
    const shown = await limited.get("Events", event.id);
    expect(
      (shown.fields.Participants as unknown as { name: string }[]).map((one) => one.name),
    ).toEqual(["Kaya", "Demir"]);
    const query = { viewId: "all-meetings", page: 1, perPage: 100 };
    expect(JSON.stringify(await limited.list("Events", query))).not.toContain("Secret");
    const past = await historyFor(...hidden).list("Events", event.id, { perPage: 100 });
    expect(JSON.stringify(past)).not.toContain("Secret");
    // Saving what they were shown keeps the whole names for the others.
    const saved = await limited.update("Events", event.id, {
      Participants: shown.fields.Participants as FieldValue,
    });
    expect(JSON.stringify(saved)).not.toContain("Secret");
    expect((await owner.get("Events", event.id)).fields.Participants).toEqual(participants);
  });

  it("follows a kept value through the modules it was worked out in", async () => {
    const { ctx, owner, reader } = setup();
    await addTestFields(ctx, "Deals", [
      {
        ...worked,
        ...{ apiName: "Is_Secret", label: "Is Secret", dataType: "double" },
        formula: {
          // biome-ignore lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
          expression: "If(Contains(${Contact_Name}, 'Secretfirst'), 1, 0)",
          blank: "empty",
        },
      },
    ] as NewField[]);
    await addTestFields(ctx, "Accounts", [
      {
        ...fieldBase,
        ...{ apiName: "Resolution", label: "Resolution", dataType: "picklist" },
        picklist: fieldOptions("open", "closed"),
      },
      {
        ...worked,
        ...{ apiName: "Secrets", label: "Secrets", dataType: "double" },
        rollup: { module: "Deals", field: "Account_Name", function: "sum", aggregate: "Is_Secret" },
      },
    ] as NewField[]);
    const { fields, revision } = await owner.getModuleProjection("Accounts");
    const idOf = (apiName: string) => fields.find((field) => field.apiName === apiName)?.id ?? "";
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Accounts",
      {
        expectedRevision: revision,
        command: {
          type: "field.patch",
          fieldId: idOf("Resolution"),
          properties: {
            historyTracking: {
              enabled: true,
              label: "Resolution History",
              fields: [idOf("Secrets")],
            },
          },
        },
      },
      ["field.patch"],
    );
    const account = await owner.create("Accounts", { Account_Name: "Example" });
    const contact = await owner.create("Contacts", {
      First_Name: "Secretfirst",
      Last_Name: "Kaya",
    });
    await owner.create("Deals", {
      ...{ Deal_Name: "One", Stage: "Qualification", Closing_Date: "2027-01-31" },
      Account_Name: { module: "Accounts", id: account.id },
      Contact_Name: { module: "Contacts", id: contact.id },
    });
    await owner.update("Accounts", account.id, { Resolution: "open" });
    const past = { viewId: "all-picklist-history", page: 1, perPage: 10 };
    const history = "Resolution_History__History";
    expect((await owner.list(history, past)).records[0]?.fields.Secrets).toBe(1);
    expect((await reader().list(history, past)).records[0]?.fields.Secrets).toBe(1);
    const limited = reader(["Contacts", "First_Name"]);
    expect((await limited.get("Accounts", account.id)).fields.Secrets).toBe(0);
    expect((await limited.list(history, past)).records[0]?.fields).not.toHaveProperty("Secrets");
    await expect(
      limited.list(history, {
        ...past,
        filters: { field: "Secrets", comparator: "equal", value: 1 },
      }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
  });

  it.each(["Amount", "Probability"])(
    "hides the expected revenue of a deal and of its past with %s",
    async (hidden) => {
      const { ctx, owner, reader } = setup();
      await addTestFields(ctx, "Deals", [
        {
          ...worked,
          ...{ apiName: "Half", label: "Half", dataType: "double" },
          // biome-ignore lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
          formula: { expression: "${Expected_Revenue} / 2", blank: "empty" },
        },
      ] as NewField[]);
      const account = await owner.create("Accounts", { Account_Name: "Example" });
      const deal = await owner.create("Deals", {
        ...{ Deal_Name: "One", Stage: "Qualification", Closing_Date: "2027-01-31", Amount: 5000 },
        Account_Name: { module: "Accounts", id: account.id },
      });
      await owner.update("Deals", deal.id, { Stage: "Needs Analysis" });
      expect((await reader().get("Deals", deal.id)).fields).toMatchObject({ Amount: 5000 });
      const limited = reader(["Deals", hidden]);
      const [view] = await owner.listViews("DealHistory");
      const stages = { viewId: view?.id ?? "", page: 1, perPage: 100 };
      const { records } = await limited.list("DealHistory", stages);
      expect(records.length).toBeGreaterThan(1);
      const seen = [...records, await limited.get("Deals", deal.id)];
      for (const { fields } of seen)
        for (const name of [hidden, "Expected_Revenue", "Half"])
          expect(fields).not.toHaveProperty(name);
      const other = hidden === "Amount" ? "Probability" : "Amount";
      for (const { fields } of seen) expect(fields).toHaveProperty(other);
      for (const module of ["Deals", "DealHistory"]) {
        const names = (await limited.getModule(module)).fields.map(({ apiName }) => apiName);
        expect(names).not.toContain("Expected_Revenue");
        expect(names).toContain(other);
      }
    },
  );
});
