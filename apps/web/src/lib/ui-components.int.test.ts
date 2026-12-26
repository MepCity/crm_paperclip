import type { OrgContext } from "@crm/core";
import { listProfiles } from "@crm/core/access";
import { build } from "@crm/core/canvas/build";
import type { CustomButtonInput } from "@crm/core/custom-actions";
import { createQuery } from "@crm/core/queries";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import {
  type ComponentDefinition,
  type ComponentPlaceInput,
  emptyComponent,
  UI_COMPONENT_LIMITS,
} from "@crm/core/ui-components";
import { describe, expect, it } from "vitest";
import { customButtons } from "@/server/custom-actions/service";
import { answerComponentQuery, openComponent } from "@/server/ui-components/run";
import { getRecordService } from "./records";
import { getUiComponents } from "./ui-components";
import { getWebTabs } from "./web-tabs";

const components = () => getUiComponents();
const design: ComponentDefinition = {
  ...emptyComponent(),
  design: build({ gap: 8, maxWidth: null }, [
    { type: "text", content: { text: "{{ people.count }} {{ company }}" } },
  ]),
  variables: [
    { name: "company", label: "Company name", type: "text", required: true, sample: "Acme" },
  ],
  queries: [
    {
      ...{ name: "people", query: "By_company", params: { company: "{{ company }}" } },
      ...{ run: "auto", onLoad: true, delay: 0 },
    },
  ],
};
const draft = (definition: ComponentDefinition, name = "People") => ({
  ...{ name, description: "", definition },
});

async function setup() {
  const { ctx } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard")?.id ?? "";
  await createQuery(ctx, {
    ...{ name: "By company", apiName: "By_company", description: "" },
    text: "SELECT Last_Name, Company FROM Leads WHERE Company = {{company}}",
  });
  const made = await components().create(
    ctx,
    { name: "People", apiName: "People", description: "" },
    null,
  );
  return { ctx, member, standard, id: made.id };
}
const publish = (ctx: OrgContext, id: string, revision: number, definition = design, note = "") =>
  components().publish(ctx, id, revision, draft(definition), note);
const onLeads = (profileIds: string[]): ComponentPlaceInput => ({
  ...{ kind: "record", target: "Leads", title: "People there", profileIds },
  arguments: { company: { kind: "field", field: "Company" } },
});

describe("building interface components", () => {
  it("belongs to administrators, and to one organization", async () => {
    const { member, id } = await setup();
    const stranger = (await createTestOrganization()).ctx;
    for (const work of [
      () => components().list(member),
      () => components().get(member, id),
      () => components().create(member, { name: "X", apiName: "X", description: "" }, null),
      () => publish(member, id, 1),
      () => components().place(member, id, onLeads([])),
      () => components().remove(member, id),
    ])
      await expect(work()).rejects.toMatchObject({ code: "forbidden" });
    expect(await components().list(stranger)).toEqual([]);
    await expect(components().get(stranger, id)).rejects.toMatchObject({ code: "not_found" });
    await expect(publish(stranger, id, 1)).rejects.toMatchObject({ code: "not_found" });
    await expect(components().remove(stranger, id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps a draft beside what is published, and thirty versions", async () => {
    const { ctx, id } = await setup();
    let at = await publish(ctx, id, 1, design, "First");
    expect(at).toMatchObject({ version: 1, draft: null, published: design });
    const other = { ...design, variables: [] };
    at = await components().saveDraft(ctx, id, at.revision, draft(other));
    expect(at).toMatchObject({ version: 1, draft: other, published: design });
    // The one who opened it earlier does not write over it.
    await expect(
      components().saveDraft(ctx, id, at.revision - 1, draft(design)),
    ).rejects.toMatchObject({ code: "conflict" });
    for (let count = 0; count < UI_COMPONENT_LIMITS.versions; count += 1)
      at = await publish(ctx, id, at.revision);
    const versions = await components().versions(ctx, id);
    expect(versions).toHaveLength(UI_COMPONENT_LIMITS.versions);
    expect(versions[0]?.version).toBe(UI_COMPONENT_LIMITS.versions + 1);
    expect(await components().version(ctx, id, 2)).toEqual(design);
    await expect(components().version(ctx, id, 1)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses what is not ready, unknown queries and names that are taken", async () => {
    const { ctx, id } = await setup();
    await expect(publish(ctx, id, 1, emptyComponent())).rejects.toMatchObject({
      fieldErrors: { definition: ["The component is empty."] },
    });
    const [query] = design.queries;
    if (!query) throw new Error("No query");
    const gone = { ...design, queries: [{ ...query, query: "Gone" }] };
    await expect(publish(ctx, id, 1, gone)).rejects.toMatchObject({ code: "not_found" });
    for (const [head, field] of [
      [{ name: "PEOPLE", apiName: "Other" }, "name"],
      [{ name: "Other", apiName: "people" }, "apiName"],
    ] as const)
      await expect(
        components().create(ctx, { ...head, description: "" }, null),
      ).rejects.toMatchObject({ fieldErrors: { [field]: expect.anything() } });
  });
});

describe("opening interface components", () => {
  async function placed() {
    const all = await setup();
    const { ctx, id, standard } = all;
    const { revision } = await publish(ctx, id, 1);
    const records = getRecordService(ctx);
    const lead = async (Last_Name: string, Company: string) =>
      (await records.create("Leads", { Last_Name, Company })).id;
    const [ada] = [await lead("Ada", "Acme"), await lead("Ali", "Acme"), await lead("Can", "Bay")];
    await components().place(ctx, id, onLeads([standard]));
    const [place] = await components().places(ctx, id);
    if (!place || !ada) throw new Error("Nothing placed");
    return { ...all, revision, ada, place: { kind: "place", id: place.id } as const };
  }

  it("shows a record's component to its profiles, with their own rights", async () => {
    const { ctx, member, ada, place } = await placed();
    const stranger = (await createTestOrganization()).ctx;
    expect(await components().onRecords(ctx, "Leads")).toEqual([
      { id: place.id, title: "People there" },
    ]);
    expect(await components().onRecords(ctx, "Deals")).toEqual([]);
    const opened = await openComponent(ctx, { from: place, record_id: ada });
    expect(opened).toEqual({
      name: "People there",
      definition: design,
      arguments: { company: "Acme" },
    });
    const ask = { from: place, query: "people", params: { company: "Acme" } };
    expect((await answerComponentQuery(ctx, ask)).rows).toHaveLength(2);

    expect(await components().onRecords(member, "Leads")).toHaveLength(1);
    // Another person's lead stays closed to a member, in the component as everywhere else.
    await expect(openComponent(member, { from: place, record_id: ada })).rejects.toThrow();
    expect((await answerComponentQuery(member, ask)).rows).toEqual([]);

    await expect(openComponent(ctx, { from: place })).rejects.toMatchObject({ code: "not_found" });
    await expect(openComponent(stranger, { from: place, record_id: ada })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(answerComponentQuery(stranger, ask)).rejects.toMatchObject({ code: "not_found" });
    // Only what the component asks for can be asked.
    await expect(answerComponentQuery(ctx, { ...ask, query: "By_company" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("does not exist for other profiles, and a trial is for administrators", async () => {
    const { ctx, member, id, place, ada } = await placed();
    await components().removePlace(ctx, id, place.id);
    await expect(openComponent(ctx, { from: place, record_id: ada })).rejects.toThrow();
    await components().place(ctx, id, onLeads([]));
    expect(await components().onRecords(member, "Leads")).toEqual([]);
    const [mine] = await components().places(ctx, id);
    const from = { kind: "place", id: mine?.id };
    await expect(openComponent(member, { from, record_id: ada })).rejects.toMatchObject({
      code: "not_found",
    });
    const trial = { from: { kind: "trial", id }, query: "By_company", params: { company: "Bay" } };
    expect((await answerComponentQuery(ctx, trial)).rows).toHaveLength(1);
    await expect(answerComponentQuery(member, trial)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("stands in the menu and behind a button, and cannot be deleted from under them", async () => {
    const { ctx, member, id, standard, revision, ada, place } = await placed();
    const tab = (title: string): ComponentPlaceInput => ({
      ...{ kind: "tab", target: "sales", title, profileIds: [standard] },
      arguments: { company: { kind: "text", text: "Acme" } },
    });
    await expect(components().place(ctx, id, { ...tab("X"), arguments: {} })).rejects.toThrow(
      /Check/,
    );
    await expect(components().place(ctx, id, tab("Leads"))).rejects.toThrow(/Check/);
    await components().place(ctx, id, tab("People"));
    const [link] = await components().tabs(member);
    expect(link).toMatchObject({ name: "People", folder: "sales" });
    const opened = await openComponent(member, { from: { kind: "place", id: link?.id } });
    expect(opened.arguments).toEqual({ company: "Acme" });

    const button: CustomButtonInput = {
      ...{ name: "Open people", description: "", action: "component", url: "", webTabId: null },
      ...{ functionId: null, functionArguments: [], kioskId: null },
      ...{ componentId: id, componentArguments: { company: { kind: "field", field: "Company" } } },
      ...{ encoding: "UTF-8", place: "row", layoutIds: [], relatedList: null },
      profileIds: (await listProfiles(ctx)).map((profile) => profile.id),
    };
    const buttonId = await customButtons().create(ctx, "Leads", button);
    const from = { kind: "button", module: "Leads", id: buttonId };
    expect(await openComponent(ctx, { from, record_ids: [ada] })).toMatchObject({
      ...{ name: "People", arguments: { company: "Acme" } },
    });
    const ask = { from, query: "people", params: { company: "Acme" } };
    expect((await answerComponentQuery(ctx, ask)).rows).toHaveLength(2);

    expect((await components().list(ctx))[0]?.uses).toEqual([
      { kind: "record", title: "People there" },
      { kind: "tab", title: "People" },
      { kind: "button", title: "Open people" },
    ]);
    await expect(components().remove(ctx, id)).rejects.toMatchObject({ code: "conflict" });
    // A new mandatory variable would leave the places without its value.
    const wanted = {
      name: "city",
      label: "City",
      type: "text",
      required: true,
      sample: "",
    } as const;
    await expect(
      publish(ctx, id, revision, { ...design, variables: [...design.variables, wanted] }),
    ).rejects.toMatchObject({ code: "conflict" });
    await customButtons().remove(ctx, "Leads", buttonId);
    for (const { id: placeId } of await components().places(ctx, id))
      await components().removePlace(ctx, id, placeId);
    await components().remove(ctx, id);
    expect(await components().list(ctx)).toEqual([]);
    await expect(openComponent(ctx, { from: place, record_id: ada })).rejects.toThrow();
  });
});

it("opens the published component through a web tab with the tab's permissions", async () => {
  const { ctx, member, id, standard } = await setup();
  const input = {
    name: "Component page",
    url: "",
    widgetId: null,
    parameters: [],
    profileIds: [standard],
    folder: "root",
    componentId: id,
    componentArguments: { company: { kind: "text", text: "West" } },
  };
  await expect(getWebTabs().create(ctx, input)).rejects.toMatchObject({
    fieldErrors: { componentId: expect.anything() },
  });
  const publication = await publish(ctx, id, 1);
  const tab = await getWebTabs().create(ctx, input);
  const from = { kind: "web_tab", id: tab.id };
  await components().saveDraft(ctx, id, publication.revision, draft({ ...design, queries: [] }));
  await expect(openComponent(member, { from })).resolves.toMatchObject({
    definition: design,
    arguments: { company: "West" },
  });
  await expect(
    answerComponentQuery(member, {
      from,
      query: "people",
      params: { company: "West" },
    }),
  ).resolves.toMatchObject({ rows: [] });
  const stranger = (await createTestOrganization()).ctx;
  await expect(openComponent(stranger, { from })).rejects.toMatchObject({ code: "not_found" });
  await expect(components().list(ctx)).resolves.toContainEqual(
    expect.objectContaining({ id, uses: [{ kind: "web_tab", title: tab.name }] }),
  );
  await expect(components().remove(ctx, id)).rejects.toThrow(tab.name);
});
