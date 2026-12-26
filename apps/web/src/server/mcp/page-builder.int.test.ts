import { getSession, type OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { widgetKey } from "@crm/core/client-code";
import { defaultMcpServer, MCP_SCOPES, MCP_SERVERS, openConnection } from "@crm/core/mcp";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getWidgets } from "@/lib/client-code";
import { getFunctions } from "@/lib/functions";
import { getHomePages } from "@/lib/home-pages";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";
import { getWebTabs } from "@/lib/web-tabs";
import { customButtons } from "@/server/custom-actions/service";
import { mcpServer } from "./endpoint";
import { TOOL_GROUPS } from "./registry";
import { resolveMcpServer } from "./servers";
import { connectClient } from "./test-client";

const tools = TOOL_GROUPS.flatMap(({ tools }) => tools);
const preset = MCP_SERVERS.find(({ key }) => key === "customization");
const settings = preset && defaultMcpServer(preset.name);
const server = settings && resolveMcpServer(settings);
const scopes = [MCP_SCOPES.read, MCP_SCOPES.execute];

async function connect(ctx: OrgContext) {
  if (!server) throw new Error("The customization server is missing.");
  const token = await connectClient(ctx, server.name, scopes);
  const asked = { orgSlug: ctx.orgSlug, server };
  const connection = await openConnection(new Headers(), token, { ...asked, server: server.name });
  if (!connection) throw new Error("The connection was refused.");
  const handler = createMcpHandler(() => mcpServer(asked, connection, tools));
  const client = new Client({ name: "Page builder test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("https://crm.example/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  return {
    client,
    async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}) {
      const answer = await client.callTool({ name, arguments: args });
      expect(answer.isError, JSON.stringify(answer.content)).not.toBe(true);
      const text = (answer.content as { text: string }[])[0]?.text;
      if (!text) throw new Error(`Missing answer from ${name}`);
      return JSON.parse(text) as T;
    },
    async refused(name: string, args: Record<string, unknown>) {
      const answer = await client.callTool({ name, arguments: args });
      expect(answer.isError, name).toBe(true);
      return (answer.content as { text: string }[])[0]?.text;
    },
  };
}

let ctx: OrgContext;
let stranger: OrgContext;
let member: OrgContext;
let admin: Awaited<ReturnType<typeof connect>>;
let profileId: string;
let workspaceHeaders: Headers;

beforeAll(async () => {
  const org = await createTestOrganization();
  ctx = org.ctx;
  workspaceHeaders = org.admin.headers;
  ({ ctx: stranger } = await createTestOrganization());
  const source = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  if (!source) throw new Error("Expected a standard profile.");
  const profile = await cloneProfile(ctx, { sourceProfileId: source.id, name: "Limited setup" });
  profileId = profile.id;
  await updateProfile(ctx, {
    profileId,
    permissions: {
      ...profile.permissions,
      admin: {
        ...profile.permissions.admin,
        moduleCustomization: false,
        customizeHome: false,
        manageAutomation: false,
      },
      tools: { ...profile.permissions.tools, manageViews: false },
      features: { ...profile.permissions.features, mcp: { getData: true, executeActions: true } },
    },
  });
  ({ ctx: member } = await addAccessTestMember(ctx, { profile: profileId }));
  admin = await connect(ctx);
}, 120_000);

afterAll(async () => {
  await admin?.client.close();
});

it("builds a module, view, function, button, widget, tab and home page through tools", async () => {
  const { module } = await admin.call<{ module: string }>("createModules", {
    singular: "Workshop",
    plural: "Workshops",
    profiles: [profileId],
  });
  const { revision } = await admin.call("getModuleByApiName", { module });
  await admin.call("updateModules", { module, revision, singular: "Studio", plural: "Studios" });

  const invalid = await admin.refused("createFields", {
    module,
    fields: [
      { label: "Uncommitted", type: "text", new_section: "Uncommitted" },
      { label: "Bad", type: "lookup" },
    ],
  });
  expect(invalid).toContain("lookup_module");
  expect(JSON.stringify(await admin.call("getLayoutById", { module }))).not.toContain(
    "Uncommitted",
  );
  expect(
    (await getRecordService(ctx).getModule(module)).fields.map(({ apiName }) => apiName),
  ).not.toContain("Uncommitted");

  const { fields } = await admin.call<{ fields: { id: string; field: string }[] }>("createFields", {
    module,
    fields: [
      { label: "Budget", type: "currency", new_section: "Planning" },
      { label: "Phase", type: "picklist", new_section: "Planning", options: [{ label: "Draft" }] },
      {
        label: "Lines",
        type: "subform",
        new_section: "Planning",
        subform: {
          columns: [{ label: "Amount", type: "currency" }],
        },
      },
      {
        label: "Total",
        type: "rollup",
        rollup: { module, field: "Lines", function: "sum", aggregate: "Amount", subform: true },
      },
    ],
  });
  expect(fields.map(({ field }) => field)).toEqual(["Budget", "Phase", "Lines", "Total"]);
  const view = await admin.call<{ id: string }>("createCustomView", {
    module,
    name: "Planning",
    columns: ["Budget", "Phase"],
  });
  const head = {
    name: "Summarize",
    apiName: "summarize_studio",
    description: "",
    category: "button",
  };
  const code = "return { title: 'Studio' };";
  const syntax = await admin.refused("createFunctions", {
    ...head,
    source: { code: "const a = 1;\nconst b = ;", arguments: [] },
  });
  expect(syntax).toMatch(/Line 2/i);
  expect(await getFunctions().list(ctx)).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ apiName: head.apiName })]),
  );
  const fn = await admin.call<{ id: string }>("createFunctions", {
    ...head,
    source: { code, arguments: [] },
  });
  const button = await admin.call<{ id: string }>("createCustomButton", {
    module,
    button: {
      name: "Summarize",
      description: "",
      action: "function",
      functionId: fn.id,
      functionArguments: [],
      place: "list",
      layoutIds: [],
      relatedList: null,
      profileIds: [profileId],
    },
  });
  const widgetInput = {
    name: "Planning panel",
    description: "",
    type: "web_tab",
    module: null,
    hosting: "internal",
    page: "index.html",
  };
  const badArchive = await admin.refused("postWidgets", {
    widget: widgetInput,
    files: [{ path: "../index.html", content: "<p>Plan</p>" }],
  });
  expect(badArchive).toContain("../index.html");
  const widget = await admin.call<{ id: string }>("postWidgets", {
    widget: widgetInput,
    files: [
      { path: "index.html", content: "<p>Plan</p><script src='panel.js'></script>" },
      { path: "panel.js", content: "document.title = 'Planning';" },
    ],
  });
  const tab = await admin.call<{ id: string }>("postWebTabs", {
    tab: {
      name: "Planning panel",
      url: "",
      widgetId: widget.id,
      parameters: [],
      profileIds: [profileId],
      folder: "root",
    },
  });
  const home = await admin.call<{ id: string }>("postHomePages", {
    page: {
      name: "Planning home",
      description: "",
      subjects: [{ kind: "user", id: member.userId }],
      components: [{ id: "plan", kind: "view", module, viewId: view.id, width: 6, height: 2 }],
    },
  });

  expect(await getMadeModules(ctx).list()).toContainEqual(
    expect.objectContaining({ apiName: module, plural: "Studios" }),
  );
  const records = getRecordService(ctx);
  expect((await records.getModule(module)).fields).toContainEqual(
    expect.objectContaining({
      apiName: "Total",
      rollup: expect.objectContaining({ field: "Lines" }),
    }),
  );
  expect(await records.getView(module, view.id)).toMatchObject({ columns: ["Budget", "Phase"] });
  expect(await getFunctions().get(ctx, fn.id)).toMatchObject({ code });
  expect(await customButtons().list(ctx, module)).toContainEqual(
    expect.objectContaining({ id: button.id, functionId: fn.id }),
  );
  const opened = await getWidgets().open(ctx, widget.id);
  expect(opened).toMatchObject({ page: "index.html", hosting: "internal" });
  const session = await getSession(workspaceHeaders);
  if (!session) throw new Error("Expected a signed-in browser session.");
  const key = widgetKey({
    session: session.sessionId,
    org: ctx.orgId,
    widget: widget.id,
    version: opened.version,
  });
  const html = await getWidgets().file(workspaceHeaders, key, "index.html");
  expect(Buffer.from(html?.bytes ?? []).toString()).toContain("<p>Plan</p>");
  expect(await getWebTabs().get(ctx, tab.id)).toMatchObject({ widgetId: widget.id });
  expect(await getHomePages().get(ctx, home.id)).toMatchObject({
    components: [{ viewId: view.id }],
  });
  expect(await admin.refused("deleteFunction", { id: fn.id })).toContain(
    "a button or a kiosk runs this function. Remove it there first.",
  );
  expect(await getFunctions().get(ctx, fn.id)).toMatchObject({ code });
  expect(await admin.refused("deleteWidgets", { id: widget.id })).toMatch(/used|use/i);
  expect(await getWidgets().open(ctx, widget.id)).toMatchObject({ page: "index.html" });
  expect(await admin.refused("deleteCustomView", { module, id: view.id })).toMatch(/home pages/i);
  const tabButton = await admin.call<{ id: string }>("createCustomButton", {
    module,
    button: {
      name: "Open planning",
      description: "",
      action: "webTab",
      webTabId: tab.id,
      place: "list",
      layoutIds: [],
      relatedList: null,
      profileIds: [profileId],
    },
  });
  expect(await admin.refused("deleteWebTabs", { id: tab.id })).toMatch(/buttons/i);
  await admin.call("deleteCustomButton", { module, id: tabButton.id });

  const limited = await connect(member);
  try {
    for (const [name, args] of [
      ["createModules", { singular: "Test", plural: "Tests", profiles: [] }],
      ["createCustomView", { module, name: "Private", columns: ["Budget"] }],
      ["getFunctions", {}],
      ["getCustomButtons", { module }],
      ["getWidgets", {}],
      ["getWebTabs", {}],
      ["getHomePages", {}],
      ["getClientScripts", {}],
      ["getAllKiosks", {}],
      ["getAllWizards", {}],
      ["getComponents", {}],
    ] as const)
      expect(await limited.refused(name, args), name).toMatch(/permission|allowed|right/i);
  } finally {
    await limited.client.close();
  }
  const other = await connect(stranger);
  try {
    for (const [name, args] of [
      ["getCustomViewById", { module, id: view.id }],
      ["getFunctionCode", { id: fn.id }],
      ["getHomePageById", { id: home.id }],
      ["deleteWidgets", { id: widget.id }],
      ["deleteWebTabs", { id: tab.id }],
    ] as const)
      expect(await other.refused(name, args), name).toMatch(/not found|no module/i);
  } finally {
    await other.client.close();
  }
  const audit = await listAudit(ctx, { limit: 100 });
  for (const area of [
    "modules_fields",
    "functions",
    "custom_buttons",
    "widgets",
    "web_tabs",
    "home_pages",
  ])
    expect(
      audit.entries.some((row) => row.area === area),
      area,
    ).toBe(true);
}, 120_000);

it("writes and reads revisioned rules, links, scripts, kiosks, wizards and UI components", async () => {
  const module = "Leads";
  const { id: layoutId } = await admin.call<{ id: string }>("getLayoutById", { module });
  const records = getRecordService(ctx);
  const fields = (await records.getModuleProjection(module)).fields;
  const idOf = (field: string) => {
    const found = fields.find(({ apiName }) => apiName === field);
    if (!found) throw new Error(`Missing field ${field}`);
    return found.id;
  };
  const { revision } = await admin.call("getLayoutRules", { module });
  const rule = {
    name: "Show planning notes",
    description: "",
    primaryField: idOf("Company"),
    active: true,
    conditions: [
      {
        criteria: { field: idOf("Company"), comparator: "equal", value: "Studio" },
        showFields: [idOf("Description")],
        showSections: [],
        requireFields: [],
      },
    ],
  };
  const rules = await admin.call<{ revision: string; rules: { id: string; name: string }[] }>(
    "createLayoutRules",
    { module, revision, rule },
  );
  const stored = rules.rules.find(({ name }) => name === rule.name);
  if (!stored) throw new Error("Expected the saved layout rule.");
  expect(
    await admin.refused("updateLayoutRuleById", { module, revision, id: stored.id, active: false }),
  ).toContain("nothing of this call was saved");
  const updated = await admin.call("updateLayoutRuleById", {
    module,
    revision: rules.revision,
    id: stored.id,
    active: false,
  });
  await admin.call("deleteLayoutRuleById", { module, revision: updated.revision, id: stored.id });

  const link = {
    name: "Directory",
    description: "",
    url: "https://directory.example",
    encoding: "UTF-8",
    profileIds: [profileId],
  };
  const linked = await admin.call("createCustomLink", { module, link });
  const listedLinks = await admin.call<{ id: string; revision: number }[]>("getCustomLinks", {
    module,
  });
  const currentLink = listedLinks.find(({ id }) => id === linked.id);
  if (!currentLink) throw new Error("Expected the saved custom link.");
  await admin.call("updateCustomLink", {
    module,
    id: currentLink.id,
    revision: currentLink.revision,
    link: { ...link, description: "Internal directory" },
  });
  await admin.call("deleteCustomLinkWithParameterId", { module, id: linked.id });

  const script = {
    name: "Planning script",
    description: "",
    module,
    page: "create",
    event: "load",
    field: null,
    code: "log('Ready');",
  };
  const createdScript = await admin.call("postClientScripts", { script });
  const scriptResult = await admin.call("putClientScripts", {
    id: createdScript.id,
    revision: createdScript.revision,
    script: { ...script, code: "log('Loaded');" },
  });
  expect(await admin.call("getClientScriptCode", { id: scriptResult.id })).toMatchObject({
    code: "log('Loaded');",
  });
  await admin.call("deleteClientScripts", { id: scriptResult.id });

  const { tools: advertised } = await admin.client.listTools();
  const example = (toolName: string, prefix: string) => {
    const description = advertised.find(({ name }) => name === toolName)?.description;
    const json = description?.split(prefix)[1];
    if (!json) throw new Error(`Missing definition example for ${toolName}`);
    return JSON.parse(json);
  };
  const kioskHead = { name: "Planning kiosk", description: "" };
  const kiosk = await admin.call("createKiosk", {
    ...kioskHead,
    apiName: "planning_kiosk",
    module: null,
    definition: example("createKiosk", "Example: "),
  });
  const kioskUpdate = await admin.call("updateKiosk", {
    id: kiosk.id,
    revision: kiosk.revision,
    head: kioskHead,
    definition: kiosk.draft,
  });
  const active = await admin.call("activateKiosk", {
    id: kiosk.id,
    revision: kioskUpdate.revision,
  });
  expect(await admin.call("getKiosk", { id: kiosk.id })).toMatchObject({ enabled: true });
  await admin.call("deactivateKiosk", { id: kiosk.id, revision: active.revision });
  await admin.call("deleteKiosk", { id: kiosk.id });

  const wizard = {
    name: "Planning wizard",
    module,
    layoutId,
    profiles: [],
    definition: example("createWizard", "Example for Leads: "),
  };
  const made = await admin.call("createWizard", wizard);
  await admin.call("updateWizard", {
    ...wizard,
    name: "Studio wizard",
    id: made.id,
    revision: made.revision,
  });
  expect(await admin.call("getWizardDetails", { id: made.id })).toMatchObject({
    name: "Studio wizard",
  });
  await admin.call("deleteWizards", { id: made.id });

  const head = { name: "Planning component", description: "" };
  const definition = {
    version: 1,
    variables: [],
    queries: [],
    design: {
      version: 1,
      page: { gap: 8, maxWidth: null },
      rules: [],
      root: ["pmessage"],
      nodes: {
        pmessage: {
          type: "text",
          id: "pmessage",
          content: { text: "Planning", tr: "Planlama", en: "Planning" },
        },
      },
    },
  };
  const component = await admin.call("createComponent", { ...head, apiName: "planning_component" });
  const draft = await admin.call("updateComponent", {
    ...head,
    id: component.id,
    revision: component.revision,
    definition,
  });
  await admin.call("publishComponent", {
    ...head,
    id: component.id,
    revision: draft.revision,
    definition,
  });
  expect(await admin.call("getComponents", { id: component.id })).toMatchObject({
    published: definition,
  });
  const tab = await admin.call("postWebTabs", {
    tab: {
      name: "Component preview",
      url: "",
      componentId: component.id,
      parameters: [],
      profileIds: [profileId],
      folder: "root",
    },
  });
  expect(await admin.refused("deleteComponent", { id: component.id })).toMatch(/in use/i);
  await admin.call("deleteWebTabs", { id: tab.id });
  await admin.call("deleteComponent", { id: component.id });
}, 120_000);
