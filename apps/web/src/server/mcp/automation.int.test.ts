import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { MCP_SCOPES } from "@crm/core/mcp";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { changeMailSending, mailSendingSettings } from "@/server/mail/sending";
import { mailState } from "@/server/mail/state";
import { instructionsOf, toolsOf } from "./servers";
import { askServer, connectClient } from "./test-client";

const SERVER = "crm-automation";
const BOTH = [MCP_SCOPES.read, MCP_SCOPES.execute];
const SECRET = "k3y-that-nobody-reads";

let ctx: OrgContext;
let admin: string;
let reader: string;
/** May use the server, but neither manage rules nor users. */
let ordinary: string;

// biome-ignore lint/suspicious/noExplicitAny: every tool answers with another shape
type Answer = any;
const ask = (token: string, method: string, params: object = {}) =>
  askServer({ orgSlug: ctx.orgSlug, server: SERVER, token }, method, params);

/** What a tool answers, or `{ refused }` with the words of its refusal. */
async function call(name: string, input: object = {}, token = admin): Promise<Answer> {
  const { status, message } = await ask(token, "tools/call", { name, arguments: input });
  expect(status).toBe(200);
  if (message.error) throw new Error(message.error.message);
  const { text } = message.result.content[0];
  return message.result.isError ? { refused: text } : JSON.parse(text);
}
const update = { kind: "field_update", field: "Description", value: "by rule" };
const rule = (changes: object = {}) => ({
  ...{ module: "Leads", name: "Rule", trigger: { kind: "record", on: "create" } },
  branches: [{ actions: [update] }],
  ...changes,
});

/** The example a description gives, as a model would copy it. */
const exampleOf = (description: string): object | undefined => {
  const text = /\{"(?:module|name|id)".*\}/.exec(description)?.[0];
  return text && JSON.parse(text);
};

beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "O" });
  const { permissions } = profile;
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: {
      ...permissions,
      admin: { ...permissions.admin, manageAutomation: false, userManagement: false },
      features: { ...permissions.features, mcp: { getData: true, executeActions: true } },
    },
  });
  const added = await addAccessTestMember(ctx, { profile: profile.id });
  ordinary = await connectClient(added.ctx, SERVER, BOTH);
  admin = await connectClient(ctx, SERVER, BOTH);
  reader = await connectClient(ctx, SERVER, [MCP_SCOPES.read]);
}, 180_000);

describe("the automation server", () => {
  it("says of every tool whether it changes something, and how", async () => {
    const { message } = await ask(admin, "tools/list");
    const tools: Answer[] = message.result.tools;
    expect(tools.map(({ name }) => name)).toEqual(toolsOf(SERVER).map(({ name }) => name));
    for (const { name, annotations, inputSchema } of tools) {
      const changes = !name.startsWith("get");
      expect(annotations.readOnlyHint, name).toBe(!changes);
      expect(typeof annotations.destructiveHint, name).toBe(changes ? "boolean" : "undefined");
      expect(inputSchema.additionalProperties, name).toBe(false);
    }
    expect(tools.find(({ name }) => name === "deleteWorkflowRuleById").annotations).toMatchObject({
      ...{ destructiveHint: true, idempotentHint: true },
    });
  });

  it("points a model only to tools the server has", () => {
    expect(instructionsOf(SERVER)).not.toContain("executeCOQLQuery");
    expect(instructionsOf("crm-data-insights")).toContain("prefer executeCOQLQuery");
  });

  it("asks a new client for everything it can do, or it would never see what changes", async () => {
    const { headers } = await ask("wrong", "tools/list");
    expect(headers.get("WWW-Authenticate")).toContain('scope="mcp:read mcp:execute"');
  });

  it("changes nothing for a client that was only allowed to read", async () => {
    const refused = await ask(reader, "tools/call", {
      ...{ name: "postWorkflowRule", arguments: rule() },
    });
    expect(refused.status).toBe(403);
    expect(refused.headers.get("WWW-Authenticate")).toContain('scope="mcp:execute"');
    expect((await call("getWorkflowRules", { module: "Leads" }, reader)).rules).toEqual([]);
  });

  it("refuses whoever has no right to the settings, in every tool of its own", async () => {
    const inputs: Record<string, object> = {
      getWorkflowConfigurations: { module: "Leads" },
      getWorkflowRuleById: { id: "x" },
      postWorkflowRule: rule(),
      updateWorkflowRuleById: { id: "x", revision: 1, active: true },
      reorderWorkflowRules: { module: "Leads", ids: ["x"] },
      deleteWorkflowRuleById: { id: "x" },
      createFieldUpdates: { module: "Leads", name: "x", field: "Description", value: "x" },
      updateFieldUpdateById: { id: "x", revision: 1, value: "x" },
      postEmailNotifications: { module: "Leads", name: "x", to: [{ kind: "record_owner" }] },
      updateEmailNotification: { id: "x", revision: 1, subject: "x" },
      createWorkflowTasks: { module: "Leads", name: "x", subject: "x" },
      createWebhooks: { module: "Leads", name: "x", url: "https://hooks.example.com" },
    };
    for (const { name } of toolsOf(SERVER).slice(2)) {
      const right = /Sharing/.test(name) ? "User Management" : "Manage Automation";
      const { refused } = await call(name, inputs[name], ordinary);
      expect(refused, name).toContain(`the right "${right}"`);
    }
  });

  it("makes a rule that is active at once and fires", async () => {
    const made = await call("postWorkflowRule", {
      ...rule({ name: "Rich" }),
      branches: [
        {
          when: {
            conditions: [{ field: "Annual_Revenue", operator: "greater_than", value: 100 }],
          },
          actions: [update, { kind: "create_task", subject: `Call \${Last_Name}`, due_in_days: 1 }],
        },
      ],
    });
    expect(made).toMatchObject({ added: true, active: true, module: "Leads" });
    expect(made.notes[0]).toContain("is active");
    const records = getRecordService(ctx);
    const lead = async (Annual_Revenue: number) => {
      const { id } = await records.create("Leads", {
        ...{ Last_Name: "Ada", Company: "X", Annual_Revenue },
      });
      await getAutomation().idle();
      return (await records.get("Leads", id)).fields.Description;
    };
    expect(await lead(500)).toBe("by rule");
    expect(await lead(5)).not.toBe("by rule");
    const usage = await call("getWorkflowRuleUsage", { id: made.id });
    expect(usage).toMatchObject({ runs: 1, failed: 0 });
    expect(usage.last_runs[0].actions.map(({ kind }: Answer) => kind)).toEqual([
      ...["field_update", "create_task"],
    ]);
    const off = await call("updateWorkflowRuleById", {
      ...{ id: made.id, revision: made.revision, active: false },
    });
    expect(off).toMatchObject({ changed: true, active: false });
    expect(off.notes[0]).toContain("not active");
    expect(await lead(500)).not.toBe("by rule");
  });

  it("takes back what it gave: a rule read and sent again stays the same", async () => {
    const made = await call("postWorkflowRule", {
      ...rule({ name: "Full", active: false, description: "All of it" }),
      trigger: { kind: "field", fields: [{ field: "Lead_Status", to: "Contacted" }] },
      branches: [
        {
          when: {
            conditions: [
              { field: "City", operator: "is_empty" },
              { field: "Company", operator: "contains", value: "x" },
            ],
            pattern: "1 or 2",
          },
          actions: [
            { kind: "add_tags", tags: ["hot"] },
            {
              ...{ kind: "create_task", subject: "Call", due_in_days: 1 },
              ...{ due_unit: "business_days", notify_assignee: true },
            },
            { kind: "assign_owner", to: { kind: "user", id: ctx.userId } },
          ],
          scheduled: [
            {
              ...{ amount: 2, unit: "days" },
              actions: [
                { kind: "notification", to: [{ kind: "record_owner" }], message: "Look" },
                { kind: "email", to: [{ kind: "trigger_user" }], subject: "S", body: "B" },
              ],
            },
          ],
        },
        { actions: [update] },
      ],
    });
    expect(made.active).toBe(false);
    expect(made.notes.join()).toContain("switched off");
    const read = async () => call("getWorkflowRuleById", { id: made.id });
    const { id, revision, trigger, branches } = await read();
    const again = await call("updateWorkflowRuleById", { id, revision, trigger, branches });
    expect(again.branches).toEqual(branches);
    expect(branches[0].actions[1]).toMatchObject({
      ...{ due_in_days: 1, due_unit: "business_days", notify_assignee: true },
    });
    expect(again.trigger).toEqual(trigger);
    const late = await call("updateWorkflowRuleById", { id, revision, name: "Late" });
    expect(again.revision === revision || late.refused.includes("Read it again")).toBe(true);
  });

  it("says what keeps the e-mails of rules from leaving as it is now, and nothing else", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MAIL_TEST_RECIPIENT", "");
    const mail = { to: [{ kind: "record_owner" }], subject: "S", body: "B" };
    let saved = await call("postEmailNotifications", {
      module: "Contacts",
      name: "Limits",
      ...mail,
    });
    let inRule = await call("postWorkflowRule", {
      ...rule({ name: "Mails", active: false }),
      branches: [{ actions: [{ kind: "email", ...mail }] }],
    });
    /** The notes of both tools; a rule says first whether it is active. */
    const notes = async () => {
      const { id, revision } = saved;
      saved = await call("updateEmailNotification", { id, revision, subject: "S" });
      inRule = await call("updateWorkflowRuleById", {
        ...{ id: inRule.id, revision: inRule.revision, name: "Mails" },
      });
      const { notes: ofAction = [] } = saved;
      expect(inRule.notes.slice(1)).toEqual(ofAction);
      return ofAction.join("\n");
    };
    const choose = async (setting: object) =>
      changeMailSending(ctx, {
        ...{ action: "sending", ...setting },
        revision: (await mailSendingSettings(ctx)).revision,
      });
    expect(await notes()).toMatch(/^E-mail is switched off[^\n]*$/);
    await choose({ mode: "test", testAddress: "trial@example.test" });
    expect(await notes()).toMatch(/^Only the allowed test address[^\n]*\n[^\n]*no mailbox/);
    expect(await notes()).not.toContain("trial@");
    await choose({ mode: "open" });
    expect(await notes()).toMatch(/^[^\n]*no mailbox[^\n]*$/);
    await mailState.repository.createMailbox({
      ...{ organizationId: ctx.orgId, id: `box-${ctx.userId}`, ownerUserId: ctx.userId },
      ...{ provider: "google", status: "connected", credentialRef: null },
      ...{ address: "me@example.test", lastSyncAt: null, lastError: null },
    });
    expect(await notes()).toBe("");
    vi.unstubAllEnvs();
  });

  it("says when the person may not send e-mail from the module of the rule", async () => {
    const administrator = (await listProfiles(ctx)).find((row) => row.kind === "administrator");
    const sourceProfileId = administrator?.id as string;
    const { id, permissions } = await cloneProfile(ctx, { sourceProfileId, name: "No e-mail" });
    await updateProfile(ctx, {
      profileId: id,
      permissions: {
        ...permissions,
        email: {
          ...permissions.email,
          send: permissions.email.send.filter((name) => name !== "Accounts"),
        },
      },
    });
    const member = (await addAccessTestMember(ctx, { profile: id })).ctx;
    const token = await connectClient(member, SERVER, BOTH);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MAIL_TEST_RECIPIENT", "");
    await changeMailSending(ctx, {
      ...{ action: "sending", mode: "open" },
      revision: (await mailSendingSettings(ctx)).revision,
    });
    await mailState.repository.createMailbox({
      ...{ organizationId: ctx.orgId, id: `box-${member.userId}`, ownerUserId: member.userId },
      ...{ provider: "google", status: "connected", credentialRef: null },
      ...{ address: "other@example.test", lastSyncAt: null, lastError: null },
    });
    const mail = { to: [{ kind: "record_owner" }], subject: "S", body: "B" };
    const branches = [{ actions: [{ kind: "email", ...mail }] }];
    for (const [module, expected] of [
      ["Accounts", [expect.stringContaining("may not send e-mail from this module")]],
      ["Deals", []],
    ] as const) {
      const input = { module, name: `From ${module}`, ...mail };
      const saved = await call("postEmailNotifications", input, token);
      expect(saved.notes ?? []).toEqual(expected);
      const changes = { module, name: `From ${module}`, active: false, branches };
      const inRule = await call("postWorkflowRule", rule(changes), token);
      expect(inRule.notes.slice(1)).toEqual(expected);
    }
    vi.unstubAllEnvs();
  });

  it("explains in words what a rule is refused for", async () => {
    const refused = async (changes: object) =>
      (await call("postWorkflowRule", rule({ name: "Wrong", ...changes }))).refused as string;
    const act = (...actions: object[]) => ({ branches: [{ actions }] });
    expect(await refused(act({ ...update, field: "Nope" }))).toMatch(
      /branches\.0\.actions\.0: Leads has no field "Nope"/,
    );
    expect(await refused(act({ ...update, field: "Rating", value: "Nope" }))).toMatch(
      /branches\.0\.actions\.0: "Nope" is no stored value of Rating: .*Active/,
    );
    expect(await refused(act({ ...update, field: "Annual_Revenue", value: "5" }))).toContain(
      "takes a number",
    );
    expect(await refused(act({ ...update, field: "Created_Time", value: "x" }))).toContain(
      "fields_to_set",
    );
    expect(
      await refused(act({ kind: "create_task", subject: `Call \${Surname}`, due_in_days: 1 })),
    ).toContain('no field "Surname"');
    expect(await refused(act({ kind: "create_task", subject: "x", priority: "Nope" }))).toContain(
      "is no priority",
    );
    expect(
      await refused(act({ kind: "assign_owner", to: { kind: "user", id: "nobody" } })),
    ).toContain("getWorkflowConfigurations");
    expect(await refused(act({ kind: "webhook", url: "https://a.example" }))).toBeTruthy();
    expect(await refused({ module: "Nothing" })).toContain("getModules");
    expect(JSON.stringify(await call("getWorkflowRules"))).not.toContain("Wrong");
  });

  it("names the condition that cannot be met instead of storing a rule that never fires", async () => {
    const refused = async (...conditions: object[]) =>
      (
        await call("postWorkflowRule", {
          ...rule({ name: "Never" }),
          branches: [{ when: { conditions }, actions: [update] }],
        })
      ).refused as string;
    const fine = { field: "City", operator: "equal", value: "Bursa" };
    const second = "branches.0.when.conditions.1: ";
    expect(await refused(fine, { ...fine, field: "Town" })).toContain(
      `${second}Leads has no field "Town"`,
    );
    expect(await refused(fine, { field: "Rating", operator: "equal", value: "Hot" })).toContain(
      `${second}"Hot" is no stored value of Rating`,
    );
    expect(await refused(fine, { field: "Owner", operator: "equal", value: "Ada" })).toContain(
      `${second}There is no user "Ada"`,
    );
    expect(
      await refused(fine, { field: "Annual_Revenue", operator: "greater_than", value: "9" }),
    ).toContain("It takes equal, not_equal, less_than");
    expect(
      await refused(fine, { field: "Created_Time", operator: "less_equal", value: "2026-01-01" }),
    ).toContain("less_than or greater_than with a day");
    const watching = await call("postWorkflowRule", {
      ...rule({ name: "Never" }),
      trigger: { kind: "field", fields: [{ field: "Rating", to: "Hot" }] },
    });
    expect(watching.refused).toContain("trigger.fields.0: ");
  });

  it("leaves what a rule holds already, even when it is no longer offered", async () => {
    const criteria = (value: string) => ({
      rows: [{ field: "Rating", comparator: "equal" as const, value }],
      pattern: "1",
    });
    const page = await getAutomationRules().saveWorkflow(ctx, {
      ...{ module: "Leads", name: "Old choice", description: "", active: false },
      trigger: { kind: "record", on: "edit", repeat: true },
      branches: [{ criteria: criteria("Gone"), actions: [update as never], scheduled: [] }],
    });
    const { id, revision, branches } = await call("getWorkflowRuleById", { id: page.id });
    branches[0].actions.push({ kind: "add_tags", tags: ["kept"] });
    const saved = await call("updateWorkflowRuleById", { id, revision, branches });
    expect(saved.branches).toEqual(branches);
    branches[0].when.conditions[0].value = "Never there";
    expect(
      (await call("updateWorkflowRuleById", { id, revision: saved.revision, branches })).refused,
    ).toContain("is no stored value of Rating");
  });

  it("sets a lookup, and takes one back that the settings page made", async () => {
    const { id: account } = await getRecordService(ctx).create("Accounts", { Account_Name: "A" });
    const customize = await connectClient(ctx, "crm-module-customization", BOTH);
    const added = await askServer(
      { orgSlug: ctx.orgSlug, server: "crm-module-customization", token: customize },
      "tools/call",
      {
        name: "createFields",
        arguments: { module: "Leads", label: "Firm", type: "lookup", lookup_module: "Accounts" },
      },
    );
    expect(added.message.result.isError).toBeUndefined();
    const { fields_to_set } = await call("getWorkflowConfigurations", { module: "Leads" });
    expect(fields_to_set).toContain("Firm");
    const link = (value: unknown) =>
      call("postWorkflowRule", {
        ...rule({ name: "Linked", active: false }),
        branches: [{ actions: [{ kind: "field_update", field: "Firm", value }] }],
      });
    expect((await link(account)).refused).toContain('{"id":"…","module":"Accounts"}');
    const made = await link({ id: account, module: "Accounts" });
    const { id, revision, branches } = await call("getWorkflowRuleById", { id: made.id });
    const again = await call("updateWorkflowRuleById", { id, revision, branches });
    expect(again.branches[0].actions[0].value).toEqual({ id: account, module: "Accounts" });
  });

  it("gives examples that work", async () => {
    let made = 0;
    for (const { name, description, input } of toolsOf(SERVER)) {
      const example = exampleOf(description);
      if (!example) continue;
      expect(input.safeParse(example).error, name).toBeUndefined();
      if (!/^(post|create)/.test(name)) continue;
      expect(await call(name, example), name).toMatchObject({ added: true });
      made++;
    }
    expect(made).toBe(5);
  });

  it("hides addresses and values of webhooks and refuses internal ones", async () => {
    const webhook = (url: string, name = "Hook") =>
      call("createWebhooks", {
        ...{ module: "Leads", name, url, fields: ["Company"] },
        parameters: [{ name: "token", value: SECRET }],
      });
    for (const host of ["127.0.0.1", "10.1.2.3", "[::1]", "169.254.169.254", "localhost:3000"])
      expect((await webhook(`http://${host}/x`)).refused, host).toContain("internal network");
    for (const url of ["http://2130706433/x", "http://0x7f.1/x", "http://crm.internal/x"])
      expect((await webhook(url)).refused, url).toContain("internal network");
    expect((await webhook(`https://a:${SECRET}@hooks.example.com`)).refused).toContain("password");
    const known = { module: "Leads" };
    expect(await call("getWebhooks", known)).toEqual({ actions: [] });
    const made = await webhook(`https://hooks.example.com/${SECRET}?key=${SECRET}`);
    expect(made).toMatchObject({
      ...{ added: true, server: "hooks.example.com", address: "set" },
      parameters: [{ name: "token", value: "set" }],
    });
    expect(made.notes[0]).toContain("switched off");
    const used = await call("postWorkflowRule", {
      ...rule({ name: "Hooked" }),
      branches: [{ actions: [{ kind: "saved", action_id: made.id }] }],
    });
    expect(used.notes[1]).toContain("switched off");
    // A webhook written into a rule on the settings page: seen as kept, and kept when sent back.
    const inline = {
      ...{ kind: "webhook" as const, method: "POST" as const, fields: [] },
      ...{ url: `https://in.example.com/${SECRET}`, parameters: [{ name: "a", value: SECRET }] },
    };
    const page = await getAutomationRules().saveWorkflow(ctx, {
      ...{ module: "Leads", name: "Page", description: "", active: false },
      trigger: { kind: "record", on: "edit", repeat: true },
      branches: [{ criteria: null, actions: [inline], scheduled: [] }],
    });
    const read = await call("getWorkflowRuleById", { id: page.id });
    expect(read.branches[0].actions).toEqual([{ kind: "kept", place: "0.0", is: "webhook" }]);
    await call("updateWorkflowRuleById", {
      ...{ id: page.id, revision: read.revision },
      branches: [{ actions: [{ ...update }, read.branches[0].actions[0]] }],
    });
    const stored = await getAutomationRules().getWorkflow(ctx, page.id);
    expect(stored.branches[0]?.actions).toMatchObject([{ kind: "field_update" }, inline]);
    await getRecordService(ctx).create("Leads", { Last_Name: "Hook", Company: "X" });
    await getAutomation().idle();
    const answers = await Promise.all([
      call("getWebhooks", known),
      call("getWorkflowRuleById", { id: page.id }),
      call("getWorkflowRuleUsage", { id: used.id }),
      call("getWorkflowRules"),
      call("getWorkflowConfigurations", { module: "Leads" }),
      listAudit(ctx, { limit: 100 }),
    ]);
    expect(JSON.stringify([made, used, read, answers])).not.toContain(SECRET);
    expect(answers[0].actions[0].used_by).toEqual([
      expect.objectContaining({ id: used.id, name: "Hooked" }),
    ]);
  });

  it("keeps field updates, emails and tasks for several rules", async () => {
    const head = { module: "Leads" };
    const field = await call("createFieldUpdates", {
      ...{ ...head, name: "Contacted", field: "Lead_Status", value: "Contacted" },
    });
    expect(field).toMatchObject({ added: true, field: "Lead_Status", value: "Contacted" });
    const { id, revision } = field;
    expect(
      await call("updateFieldUpdateById", { id, revision, field: "City", value: "Bursa" }),
    ).toMatchObject({ name: "Contacted", field: "City", value: "Bursa" });
    expect((await call("updateFieldUpdateById", { id, revision, value: "x" })).refused).toContain(
      "Read it again",
    );
    const mail = await call("postEmailNotifications", {
      ...{ ...head, name: "Mail", to: [{ kind: "record_owner" }], subject: "S", body: "B" },
    });
    expect(
      await call("updateEmailNotification", {
        ...{ id: mail.id, revision: mail.revision, subject: "New" },
      }),
    ).toMatchObject({ subject: "New", body: "B" });
    expect(
      await call("createWorkflowTasks", {
        ...head,
        name: "Call",
        ...{ subject: "Call", description: "For everybody", task_description: "Ask" },
        priority: "High",
      }),
    ).toMatchObject({
      ...{ added: true, priority: "High" },
      ...{ description: "For everybody", task_description: "Ask" },
    });
    for (const [name, count] of [
      ["getFieldUpdates", 2],
      ["getEmailNotifications", 1],
      ["getWorkflowTasks", 2],
    ] as const)
      expect((await call(name, head)).actions, name).toHaveLength(count);
    expect((await call("getFieldUpdates", { module: "Contacts" })).actions).toEqual([]);
  });

  it("orders and deletes rules, and leaves the audit entries of the settings pages", async () => {
    const own = async () =>
      (await call("getWorkflowRules", { module: "Leads" })).rules.map(({ id }: Answer) => id);
    const ids = await own();
    const turned = [...ids].reverse();
    expect(
      (await call("reorderWorkflowRules", { module: "Leads", ids: [ids[0]] })).refused,
    ).toMatch(/each of the \d+ rules/);
    await call("reorderWorkflowRules", { module: "Leads", ids: turned });
    expect(await own()).toEqual(turned);
    expect(await call("deleteWorkflowRuleById", { id: turned[0] })).toMatchObject({
      deleted: true,
    });
    expect(await own()).toEqual(turned.slice(1));
    const text = JSON.stringify(await listAudit(ctx, { limit: 100 }));
    for (const word of ["workflow_rules", "reordered", "deactivated", "deleted", '"actions"'])
      expect(text).toContain(word);
  });

  it("shows how modules are shared", async () => {
    const { modules } = await call("getDataSharing");
    expect(modules).toContainEqual({ module: "Leads", default_access: expect.any(String) });
    expect((await call("getDataSharing", { module: "Leads" })).modules).toHaveLength(1);
    expect(await call("getSharingRules")).toEqual({ rules: [] });
    // Meetings have the name that getModules gives them.
    expect(modules.map(({ module }: Answer) => module)).not.toContain("Meetings");
    expect((await call("getDataSharing", { module: "Events" })).modules).toHaveLength(1);
    expect(await call("getSharingRules", { module: "Events" })).toEqual({ rules: [] });
    expect((await call("getDataSharing", { module: "Nope" })).refused).toContain("getModules");
  });
});
