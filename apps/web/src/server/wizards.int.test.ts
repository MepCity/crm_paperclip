import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import type { ValidationError } from "@crm/core/errors";
import { createQuery } from "@crm/core/queries";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import {
  newButton,
  newId,
  newScreen,
  newSection,
  type Wizard,
  type WizardDefinition,
  type WizardInput,
  type WizardRule,
} from "@crm/core/wizards";
import { beforeAll, describe, expect, it } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { answerCall, getWidgets } from "@/lib/client-code";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { loadWizardUse } from "./wizard-use";
import { getWizards, runWizardTool, saveWizardDraft, submitWizard } from "./wizards";

const web = {
  rows: [{ field: "Lead_Source", comparator: "equal", value: "Advertisement" }],
  pattern: "1",
};
const rule = (rest: Partial<WizardRule>): WizardRule => ({
  id: newId(),
  on: "create_or_edit",
  criteria: web as WizardRule["criteria"],
  showFields: [],
  showSections: [],
  showTexts: [],
  requireFields: [],
  setValues: [],
  lockFields: [],
  lockExcept: [],
  ...rest,
});

/** Name -> Work, saved on the second screen. */
function definition(change: (screens: WizardDefinition["screens"]) => void = () => {}) {
  const first = newScreen("Name", { x: 0, y: 0 }, [newSection("Person", ["Last_Name", "Email"])]);
  const second = newScreen("Work", { x: 300, y: 0 }, [
    newSection("Work", ["Company", "Lead_Source", "Description"]),
  ]);
  first.buttons.push(newButton("Next", { link: second.id }));
  second.buttons.push(newButton("Save", { save: true }));
  const screens = [first, second];
  change(screens);
  return { home: first.id, screens };
}
const input = (rest: Partial<WizardInput> = {}): WizardInput => ({
  name: `Wizard ${randomUUID()}`,
  module: "Leads",
  layoutId: "Leads:layout:default",
  profiles: [],
  definition: definition(),
  ...rest,
});
const saveButton = (wizard: Wizard) =>
  wizard.definition.screens.flatMap(({ buttons }) => buttons).find(({ save }) => save)?.id;
const values = { Last_Name: "Kaya", Company: "Kaya Ltd" };
const send = (
  ctx: OrgContext,
  wizard: Wizard,
  body: Record<string, unknown> = {},
  rest: Record<string, unknown> = {},
) =>
  submitWizard(ctx, wizard.id, {
    token: randomUUID(),
    button: saveButton(wizard),
    values: { ...values, ...body },
    ...rest,
  });
const refused = (work: Promise<unknown>) =>
  work.then(
    () => expect.unreachable("was accepted"),
    (error: ValidationError) => error.fieldErrors,
  );

describe("wizards", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let member: OrgContext;
  /** A profile that sees no lead email. */
  let limited: OrgContext;
  let standard: string;
  let hidden: string;
  const make = (rest?: Partial<WizardInput>) => getWizards().save(org.ctx, input(rest));
  const lead = (id: string, ctx = org.ctx) => getRecordService(ctx).get("Leads", id);
  const leads = async (name: string) => {
    const records = getRecordService(org.ctx);
    const view = (await records.listViews("Leads")).find((one) => one.name === "All Leads");
    const page = await records.list("Leads", { viewId: view?.id ?? "", page: 1, perPage: 100 });
    return page.records.filter(({ fields }) => fields.Last_Name === name).length;
  };

  beforeAll(async () => {
    org = await createTestOrganization();
    standard = (await listProfiles(org.ctx)).find(({ kind }) => kind === "standard")?.id ?? "";
    hidden = (await cloneProfile(org.ctx, { sourceProfileId: standard, name: "No email" })).id;
    await putFieldPermissions(org.ctx, {
      profileId: hidden,
      module: "Leads",
      fields: [{ field: "Email", access: "hidden" }],
    });
    member = (await addAccessTestMember(org.ctx, { profile: standard })).ctx;
    limited = (await addAccessTestMember(org.ctx, { profile: hidden })).ctx;
  });

  describe("setup", () => {
    it("is for those who may customize modules, in their own organization", async () => {
      const wizard = await make();
      await expect(getWizards().list(member)).rejects.toMatchObject({ code: "permission_denied" });
      await expect(getWizards().save(member, input())).rejects.toMatchObject({
        code: "permission_denied",
      });
      const other = await createTestOrganization();
      expect(await getWizards().list(other.ctx)).toEqual([]);
      await expect(getWizards().get(other.ctx, wizard.id)).rejects.toMatchObject({
        code: "not_found",
      });
      await expect(getWizards().remove(other.ctx, wizard.id)).rejects.toMatchObject({
        code: "not_found",
      });
      expect((await getWizards().list(org.ctx)).map(({ id }) => id)).toContain(wizard.id);
    });
    it("refuses a taken name, an unusable wizard and a stale change", async () => {
      const wizard = await make({ name: "Twice" });
      expect(await refused(make({ name: "twice" }))).toEqual({ name: ["name_taken"] });
      const broken = definition(([first]) => {
        if (first) first.buttons = [];
      });
      expect(await refused(make({ definition: broken }))).toMatchObject({
        "screens.1": ["orphan"],
        save: ["no_save"],
      });
      const { revision } = await getWizards().save(
        org.ctx,
        { ...input(), name: "Renamed" },
        wizard,
      );
      expect(revision).toBe(2);
      await expect(getWizards().save(org.ctx, input(), wizard)).rejects.toMatchObject({
        code: "conflict",
      });
      expect(await refused(make({ profiles: [randomUUID()] }))).toEqual({
        profiles: ["profile_gone"],
      });
    });
    it("copies a wizard switched off, under a free name", async () => {
      const wizard = await make({ name: "Original" });
      const first = await getWizards().copy(org.ctx, wizard.id, "Copy of Original");
      const second = await getWizards().copy(org.ctx, wizard.id, "Copy of Original");
      expect([first.name, second.name]).toEqual(["Copy of Original", "Copy of Original 2"]);
      expect(first).toMatchObject({ enabled: false, definition: wizard.definition });
    });
    it("starts a profile with its wizard, as long as the profile may use it", async () => {
      const wizard = await make();
      const boss = await make({ profiles: [hidden] });
      expect(await refused(getWizards().setDefault(org.ctx, "Leads", standard, boss.id))).toEqual({
        profiles: ["no_access"],
      });
      await getWizards().setDefault(org.ctx, "Leads", standard, wizard.id);
      expect((await loadWizardUse(member, "Leads", undefined, {}))?.wizard?.id).toBe(wizard.id);
      expect(
        (await loadWizardUse(member, "Leads", undefined, { wizard: "standard" }))?.wizard,
      ).toBeNull();
      expect((await loadWizardUse(limited, "Leads", undefined, {}))?.wizard).toBeNull();
      // Taking the profile off the wizard takes the default with it.
      await getWizards().save(
        org.ctx,
        { ...input({ profiles: [hidden] }), name: wizard.name },
        wizard,
      );
      expect(await getWizards().defaults(org.ctx)).toEqual({});
      expect((await loadWizardUse(member, "Leads", undefined, {}))?.wizard).toBeNull();
    });
  });

  describe("embedded placements", () => {
    it("runs only the placed query and applies field permissions to its answer and bindings", async () => {
      const query = await createQuery(org.ctx, {
        name: "Email search",
        apiName: "Email_search",
        text: "SELECT Email FROM Leads WHERE Email = {{email}}",
      });
      const email = "match@example.test";
      await getRecordService(member).create("Leads", { ...values, Email: email });
      const item = {
        id: newId(),
        kind: "query" as const,
        queryId: query.id,
        parameters: { email: { kind: "field" as const, field: "Email" } },
      };
      const definitionWithQuery = definition(([first]) => first?.sections[0]?.items.push(item));
      const wizard = await make({ definition: definitionWithQuery });
      const request = {
        kind: "element",
        screen: wizard.definition.home,
        item: item.id,
        record: null,
        values: { Email: email },
      };
      await expect(runWizardTool(member, wizard.id, request)).resolves.toMatchObject({
        rows: [[email]],
      });
      await expect(
        runWizardTool(member, wizard.id, { ...request, item: query.id }),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(
        runWizardTool(limited, wizard.id, { ...request, values: {} }),
      ).rejects.toMatchObject({ code: "not_found" });

      const unrestrictedInput = definition(([first]) =>
        first?.sections[0]?.items.push({
          ...item,
          parameters: { email: { kind: "text", text: email } },
        }),
      );
      const other = await make({ definition: unrestrictedInput });
      await expect(
        runWizardTool(limited, other.id, {
          ...request,
          screen: other.definition.home,
          values: {},
        }),
      ).rejects.toMatchObject({ code: "validation", messageKey: "queryField" });
    });

    it("runs the selected function after the record is stored, once for the same save", async () => {
      const functions = getFunctions();
      const made = await functions.create(org.ctx, {
        name: "Read saved company",
        apiName: "Read_saved_company",
        description: "",
        category: "button",
      });
      await functions.save(
        org.ctx,
        made.id,
        {
          arguments: [{ name: "lead", type: "record", value: null }],
          code: 'return crm.get("Leads", lead.id).Company;',
        },
        made.revision,
      );
      const wizard = await make({
        definition: definition(([, last]) => {
          const button = last?.buttons[0];
          if (button)
            button.customActions = [
              {
                functionId: made.id,
                functionArguments: [{ name: "lead", from: { kind: "record" } }],
              },
            ];
        }),
      });
      const token = randomUUID();
      const saved = await send(member, wizard, { Company: "Saved company" }, { token });
      expect(saved.functionResults).toMatchObject([{ ok: true, result: "Saved company" }]);
      expect(await send(member, wizard, {}, { token })).toEqual({ id: saved.id });
    });

    it("shares only readable screen values with the frame and protects the widget while used", async () => {
      const settings = {
        name: "Lead preview",
        type: "wizard",
        description: "",
        module: null,
        hosting: "external",
        page: "https://widget.example.test/",
        hosts: [],
      };
      const widget = await getWidgets().create(org.ctx, settings);
      const item = { id: newId(), kind: "widget" as const, widgetId: widget.id };
      const definitionWithWidget = definition(([first]) => {
        first?.sections[0]?.items.push(item);
        first?.rules.push(
          rule({
            criteria: {
              rows: [{ field: "Last_Name", comparator: "equal", value: "Visible" }],
              pattern: "1",
            },
            showWidgets: [item.id],
          }),
        );
      });
      const wizard = await make({ definition: definitionWithWidget });
      const request = {
        kind: "element",
        screen: wizard.definition.home,
        item: item.id,
        record: null,
        values: {
          Last_Name: "Visible",
          Email: "match@example.test",
          Company: "On the next screen",
        },
      };
      await expect(runWizardTool(member, wizard.id, request)).resolves.toEqual({
        values: { Last_Name: "Visible", Email: "match@example.test" },
      });
      await expect(
        runWizardTool(limited, wizard.id, {
          ...request,
          values: { Last_Name: "Visible" },
        }),
      ).resolves.toEqual({ values: { Last_Name: "Visible" } });
      await expect(
        runWizardTool(member, wizard.id, {
          ...request,
          values: { Last_Name: "Hidden" },
        }),
      ).rejects.toMatchObject({ code: "not_found" });

      const record = await getRecordService(limited).create("Leads", values);
      const response = await answerCall(limited, {
        source: { kind: "widget", id: widget.id },
        request: ["get", "Leads", record.id],
      });
      expect(response).toMatchObject({ value: { id: record.id, Company: values.Company } });
      expect(response).not.toHaveProperty(["value", "Email"]);
      await expect(getWidgets().list(org.ctx)).resolves.toContainEqual(
        expect.objectContaining({ id: widget.id, usedBy: [wizard.name] }),
      );
      await expect(getWidgets().remove(org.ctx, widget.id)).rejects.toMatchObject({
        code: "conflict",
      });
      await expect(
        getWidgets().save(org.ctx, widget.id, { ...settings, type: "blueprint" }, widget.revision),
      ).rejects.toMatchObject({ code: "conflict" });
    });
  });

  describe("saving", () => {
    it("writes a record owned by the person, and edits it with the same wizard", async () => {
      const wizard = await make();
      const { id } = await send(member, wizard);
      expect((await lead(id)).fields).toMatchObject({ ...values, Owner: member.userId });
      expect((await loadWizardUse(member, "Leads", id, {}))?.wizard?.id).toBe(wizard.id);
      expect((await loadWizardUse(member, "Leads", id, { intent: "x" }))?.wizard).toBeNull();
      await submitWizard(member, wizard.id, {
        token: randomUUID(),
        button: saveButton(wizard),
        record: id,
        values: { Company: "Other" },
      });
      expect((await lead(id)).fields).toMatchObject({ Last_Name: "Kaya", Company: "Other" });
    });
    it("makes one record of a double click", async () => {
      const wizard = await make();
      const token = randomUUID();
      const Last_Name = `Once ${token}`;
      const answers = await Promise.all(
        [1, 2, 3].map(() => send(member, wizard, { Last_Name }, { token })),
      );
      expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
      expect(await leads(Last_Name)).toBe(1);
      // Somebody else's token is their own.
      const other = await send(org.ctx, wizard, { Last_Name }, { token });
      expect(other.id).not.toBe(answers[0]?.id);
    });
    it("lets a refused form try again with the same token", async () => {
      const wizard = await make();
      const token = randomUUID();
      expect(await refused(send(member, wizard, { Company: null }, { token }))).toHaveProperty(
        "Company",
      );
      await expect(send(member, wizard, {}, { token })).resolves.toHaveProperty("id");
    });
    it("does not believe the browser about the way, the buttons or the rules", async () => {
      const wizard = await make({
        definition: definition(([first, second]) => {
          second?.rules.push(
            rule({ requireFields: ["Description"] }),
            rule({ setValues: [{ field: "Company", value: "Set" }] }),
          );
          const next = first?.buttons[0];
          if (next)
            next.visibility = {
              profiles: [],
              mode: "disable",
              criteria: {
                pattern: "1",
                rows: [{ field: "Last_Name", comparator: "equal", value: "Nobody" }],
              },
            };
        }),
      });
      expect(await refused(send(member, wizard, { Lead_Source: "Advertisement" }))).toHaveProperty(
        "Description",
      );
      expect(await refused(send(member, wizard, { Last_Name: "Nobody" }))).toHaveProperty("wizard");
      expect(await refused(send(member, wizard, {}, { button: randomUUID() }))).toHaveProperty(
        "wizard",
      );
      const next = wizard.definition.screens[0]?.buttons[0]?.id;
      expect(await refused(send(member, wizard, {}, { button: next }))).toHaveProperty("wizard");
      const { id } = await send(member, wizard, {
        Lead_Source: "Advertisement",
        Description: "x",
      });
      expect((await lead(id)).fields.Company).toBe("Set");
    });
    it("drops what a rule hides and keeps what it locks", async () => {
      const wizard = await make({
        definition: definition(([, second]) => {
          second?.rules.push(
            rule({ showFields: ["Description"] }),
            rule({ on: "edit", lockFields: ["Company"], lockExcept: [hidden] }),
          );
        }),
      });
      const { id } = await send(member, wizard, { Description: "secret" });
      expect((await lead(id)).fields.Description ?? null).toBeNull();
      await getRecordService(org.ctx).update("Leads", id, { Lead_Source: "Advertisement" });
      const edit = (body: Record<string, unknown>) =>
        submitWizard(member, wizard.id, {
          token: randomUUID(),
          button: saveButton(wizard),
          record: id,
          values: body,
        });
      expect(await refused(edit({ Company: "New" }))).toHaveProperty("Company");
      await edit({ Description: "shown" });
      expect((await lead(id)).fields).toMatchObject({ Company: "Kaya Ltd", Description: "shown" });
    });
    it("does not take empty rows for a list that a rule asks for", async () => {
      const own = await createTestOrganization();
      await addTestFields(own.ctx, "Leads", [
        {
          ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
          ...{ apiName: "Visits", label: "Visits", dataType: "subform" },
          subform: {
            ...{ type: "standard", maxRows: 5, reorder: true },
            columns: [{ apiName: "Topic", label: "Topic", dataType: "text" }],
          },
        } as NewField,
      ]);
      const wizard = await getWizards().save(
        own.ctx,
        input({
          definition: definition((screens) => {
            screens[1]?.sections.push(newSection("Rows", ["Visits"]));
            screens[1]?.rules.push(rule({ requireFields: ["Visits"] }));
          }),
        }),
      );
      const web = { Lead_Source: "Advertisement" };
      for (const Visits of [undefined, [], [{ id: "a" }], [{ Topic: " " }]])
        expect(
          await refused(send(own.ctx, wizard, { ...web, ...(Visits ? { Visits } : {}) })),
        ).toHaveProperty("Visits");
      await send(own.ctx, wizard, { ...web, Visits: [{ Topic: "Kick-off" }] });
    });
    it("keeps the checks of the normal form", async () => {
      const wizard = await make();
      expect(await refused(send(member, wizard, { Email: "no mail" }))).toHaveProperty("Email");
      // A profile without the field cannot write it through the wizard either.
      await expect(send(limited, wizard, { Email: "a@example.test" })).rejects.toThrow();
      await expect(send(limited, wizard)).resolves.toHaveProperty("id");
      const { id } = await send(org.ctx, wizard);
      await expect(
        submitWizard(member, wizard.id, {
          token: randomUUID(),
          button: saveButton(wizard),
          record: id,
          values: { Company: "Mine now" },
        }),
      ).rejects.toThrow();
      expect((await lead(id)).fields.Company).toBe("Kaya Ltd");
    });
    it("refuses a field that only another screen asks, and one that no form has", async () => {
      const wizard = await make({
        definition: definition((screens) => {
          const third = newScreen("Place", { x: 600, y: 0 }, [newSection("Place", ["Phone"])]);
          third.buttons.push(newButton("Save", { save: true }));
          screens[1]?.buttons.push(newButton("More", { link: third.id }));
          screens.push(third);
        }),
      });
      expect(await refused(send(member, wizard, { Phone: "0212 000 00 00" }))).toHaveProperty(
        "Phone",
      );
      expect(await refused(send(member, wizard, { Created_By: member.userId }))).toBeDefined();
      // What the page was opened with is written although no screen asks for it.
      const { id } = await send(member, wizard, { Mobile: "+90 532 000 00 00" });
      expect((await lead(id)).fields.Mobile).toBe("+90 532 000 00 00");
    });
    it("is closed to other profiles and once it is switched off", async () => {
      const wizard = await make({ profiles: [hidden] });
      await expect(send(member, wizard)).rejects.toMatchObject({ code: "not_found" });
      expect(
        (await loadWizardUse(member, "Leads", undefined, { wizard: wizard.id }))?.trouble,
      ).toBe("gone");
      await expect(send(limited, wizard)).resolves.toHaveProperty("id");
      await getWizards().setEnabled(org.ctx, wizard.id, false);
      await expect(send(limited, wizard)).rejects.toMatchObject({ code: "conflict" });
    });
    it("starts the button's actions once", async () => {
      const wizard = await make({
        definition: definition(([, second]) => {
          second?.buttons[0]?.actions.push({
            kind: "email",
            recipients: [{ kind: "record_owner" }],
            subject: "Hello",
            body: "New lead",
          } as never);
        }),
      });
      const token = randomUUID();
      const { id } = await send(member, wizard, {}, { token });
      await send(member, wizard, {}, { token });
      const runs = (await getAutomationRules().wizardRuns(org.ctx)).filter(
        ({ ruleName }) => ruleName === wizard.name,
      );
      expect(runs).toMatchObject([{ trigger: "wizard", recordId: id }]);
    });
  });

  describe("drafts", () => {
    const keep = async (ctx: OrgContext, wizard: Wizard, id = randomUUID()) => {
      await saveWizardDraft(ctx, {
        id,
        wizard: wizard.id,
        screen: wizard.definition.screens[1]?.id,
        values: { Last_Name: "Half" },
      });
      return id;
    };
    it("belong to one person, the administrator included", async () => {
      const wizard = await make();
      const id = await keep(member, wizard);
      expect(await getWizards().drafts(member, "Leads")).toMatchObject([
        { id, wizardName: wizard.name, screenName: "Work", available: true },
      ]);
      expect(await getWizards().drafts(org.ctx, "Leads")).toEqual([]);
      await expect(getWizards().draft(org.ctx, id)).rejects.toMatchObject({ code: "not_found" });
      await expect(getWizards().removeDraft(org.ctx, id)).rejects.toMatchObject({
        code: "not_found",
      });
      // Nor can somebody else's draft be written over by its id.
      await expect(keep(org.ctx, wizard, id)).rejects.toMatchObject({ code: "not_found" });
      const use = await loadWizardUse(member, "Leads", undefined, { draft: id });
      expect(use).toMatchObject({
        wizard: { id: wizard.id },
        draft: { values: { Last_Name: "Half" } },
      });
      expect((await loadWizardUse(org.ctx, "Leads", undefined, { draft: id }))?.trouble).toBe(
        "draft_gone",
      );
      expect((await loadWizardUse(member, "Leads", "7", { draft: id }))?.trouble).toBe(
        "draft_record",
      );
    });
    it("end with the save, with switching off and with the wizard", async () => {
      const wizard = await make();
      const id = await keep(limited, wizard);
      await send(limited, wizard, {}, { token: id });
      expect(await getWizards().drafts(limited, "Leads")).toEqual([]);
      await keep(limited, wizard);
      await getWizards().setEnabled(org.ctx, wizard.id, false);
      expect(await getWizards().drafts(limited, "Leads")).toEqual([]);
      await expect(keep(limited, wizard)).rejects.toMatchObject({ code: "conflict" });
      await getWizards().setEnabled(org.ctx, wizard.id, true);
      await keep(limited, wizard);
      await getWizards().remove(org.ctx, wizard.id);
      expect(await getWizards().drafts(limited, "Leads")).toEqual([]);
    });
  });
});
