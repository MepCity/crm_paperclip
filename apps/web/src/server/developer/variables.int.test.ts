import { listAudit } from "@crm/core/audit-log";
import type { AppError, ValidationError } from "@crm/core/errors";
import { mergeToken } from "@crm/core/mail/merge";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import {
  createVariable,
  createVariableGroup,
  deleteVariable,
  deleteVariableGroup,
  getVariable,
  listVariables,
  setVariableValues,
  templateVariables,
  updateVariable,
  VARIABLE_LIMITS,
  type VariableType,
  variableUses,
} from "@crm/core/variables";
import { expect, it } from "vitest";
import * as groupsRoute from "@/app/crm/v2.2/settings/variable_groups/route";
import * as oneRoute from "@/app/crm/v2.2/settings/variables/[variable]/route";
import * as variablesRoute from "@/app/crm/v2.2/settings/variables/route";
import { getFunctions } from "@/lib/functions";
import { getTemplateStore, listMergeFields, previewTemplate } from "@/server/mail/templates";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const problem = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: AppError) =>
      error.code === "validation" ? (error as ValidationError).fieldErrors : error.code,
  );

async function setup() {
  const { ctx, admin } = await createTestOrganization();
  const [general] = await listVariables(ctx);
  if (!general) throw new Error("No default group");
  const make = (apiName: string, type: VariableType, value: unknown, inTemplates = false) =>
    createVariable(ctx, { name: apiName, apiName, type, value, inTemplates, groupId: general.id });
  const run = async (code: string, by = ctx) => {
    const functions = getFunctions();
    const made = await functions.create(ctx, {
      name: "Test",
      apiName: `f_${crypto.randomUUID().slice(0, 8)}`,
      description: "",
      category: "button",
    });
    const saved = await functions.save(ctx, made.id, { code, arguments: [] }, made.revision);
    const { runId } = await functions.runForButton(by, { functionId: saved.id });
    return functions.getRun(ctx, runId);
  };
  return { ctx, admin, general, make, run };
}

it("keeps variables in groups within the limits of the reference", async () => {
  const { ctx, general, make } = await setup();
  expect(general).toMatchObject({ apiName: "General", isDefault: true, variables: [] });
  await make("Rate", "percent", "18");
  expect(await problem(make("RATE", "text", ""))).toEqual({ apiName: ["taken"] });
  expect(await problem(make("1x", "text", ""))).toEqual({ apiName: ["invalid"] });
  expect(await problem(make("Bad", "integer", "x"))).toEqual({ value: ["type"] });
  await Promise.all(
    Array.from({ length: VARIABLE_LIMITS.perGroup - 1 }, (_, i) => make(`V${i}`, "text", "")),
  );
  expect(await problem(make("One_more", "text", ""))).toBe("conflict");

  const groups = await Promise.all(
    Array.from({ length: VARIABLE_LIMITS.groups }, (_, i) =>
      createVariableGroup(ctx, { name: `Group ${i}`, apiName: `G${i}` }),
    ),
  );
  expect(await problem(createVariableGroup(ctx, { name: "x", apiName: "x" }))).toBe("conflict");
  expect(await problem(deleteVariableGroup(ctx, general.id))).toBe("conflict");
  await deleteVariableGroup(ctx, String(groups[0]?.id));
  expect(await listVariables(ctx)).toHaveLength(VARIABLE_LIMITS.groups);
});

it("changes values of a group together or not at all, and notices another editor", async () => {
  const { ctx, make } = await setup();
  const [a, b] = [await make("A", "integer", 1), await make("B", "text", "x")];
  expect(
    await problem(
      setVariableValues(ctx, [
        { key: b.id, value: "y" },
        { key: a.id, value: "none" },
      ]),
    ),
  ).toEqual({ A: ["type"] });
  expect((await getVariable(ctx, "b")).value).toBe("x");
  expect(await setVariableValues(ctx, [{ key: a.id, value: 1, revision: 1 }])).toEqual([]);
  await setVariableValues(ctx, [{ key: a.id, value: 2, revision: 1 }]);
  expect(await problem(setVariableValues(ctx, [{ key: a.id, value: 3, revision: 1 }]))).toBe(
    "conflict",
  );
  expect(await problem(updateVariable(ctx, a.id, { name: "A", apiName: "A" }, 1))).toBe("conflict");
});

it("shows them to administrators of the organization only", async () => {
  const { ctx, make } = await setup();
  const { id } = await make("Token", "text", "s3cret-value");
  const { ctx: member } = await addTestMember(ctx, "member");
  const { ctx: stranger } = await createTestOrganization();
  expect(await problem(listVariables(member))).toBe("forbidden");
  expect(await problem(setVariableValues(member, [{ key: id, value: "x" }]))).toBe("forbidden");
  expect(await problem(deleteVariable(member, id))).toBe("forbidden");
  expect(await problem(getVariable(stranger, id))).toBe("not_found");
  expect((await listVariables(stranger)).flatMap(({ variables }) => variables)).toEqual([]);
});

it("gives functions the values and hides those with a secret name", async () => {
  const { ctx, make, run } = await setup();
  await make("Rate", "percent", "18");
  await make("Api_Token", "text", "s3cret-value");
  const { ctx: member } = await addTestMember(ctx, "member");
  // Whoever presses the button needs no right to the page: an administrator wrote the code.
  const read = await run(
    `log(crm.getVariable("Api_Token")); return [crm.getVariable("rate") * 2, crm.getVariable("Api_Token")]`,
    member,
  );
  expect(read).toMatchObject({ status: "done", result: [36, "•••"], log: ["•••"] });
  // The key a run replaces is as secret as the new one.
  const renewed = await run(
    `const old = crm.getVariable("Api_Token"); crm.setVariable("Api_Token", "n3w-value"); log(old); return old`,
  );
  expect(renewed).toMatchObject({ status: "done", result: "•••", log: ["•••"] });
  expect(await run(`crm.setVariable("Rate", 20)`, member)).toMatchObject({ status: "failed" });
  expect((await getVariable(ctx, "Rate")).value).toBe("18");

  const written = await run(`return crm.setVariable("Rate", 20.5)`);
  expect(written).toMatchObject({ status: "done", result: 20.5, writes: 1 });
  expect(await run(`crm.setVariable("Rate", "x")`)).toMatchObject({
    message: expect.stringContaining("does not fit the type"),
  });
  expect(await run(`crm.getVariable("Nope")`)).toMatchObject({
    message: expect.stringContaining("Variable not found."),
  });
  const { entries } = await listAudit(ctx, { entity: "setting:variables" });
  expect(entries.map(({ action, targetName }) => [action, targetName])).toEqual([
    ["updated", "Rate"],
    ["updated", "Api_Token"],
  ]);
  expect((await variableUses(ctx, "Rate")).map(({ kind }) => kind)).toEqual(
    Array(4).fill("function"),
  );
});

it("fills e-mail templates with the variables an administrator opened to them", async () => {
  const { ctx, make } = await setup();
  await make("Limit", "decimal", "1234.5", true);
  await make("Due", "date", "2026-03-01", true);
  await make("Slogan", "text", `<b>Hız & Güven</b>`, true);
  await make("Token", "text", "s3cret-value");
  const token = (name: string) => mergeToken("Variables", name);
  const fields = await listMergeFields(ctx, "Leads");
  expect(fields.filter(({ module }) => module === "Variables").map(({ name }) => name)).toEqual([
    "Due",
    "Limit",
    "Slogan",
  ]);
  const { ctx: member } = await addTestMember(ctx, "member");
  const text = {
    module: "Leads",
    subject: `${token("Limit")} ${token("Due")}`,
    bodyHtml: `<p>${token("Slogan")}|${token("Token")}|${token("Nope")}|</p>`,
  };
  for (const person of [ctx, member]) {
    const shown = await previewTemplate(person, text);
    expect(shown.subject).toBe("1234,5 01.03.2026");
    expect(shown.bodyHtml).toBe("<p>&lt;b&gt;Hız &amp; Güven&lt;/b&gt;|||</p>");
  }
  expect((await templateVariables(ctx)).every(({ value }) => value === null)).toBe(true);
  await getTemplateStore(ctx).create({ ...text, name: "Offer" });
  expect(await variableUses(ctx, "Slogan")).toMatchObject([{ kind: "template", name: "Offer" }]);
});

it("offers them in the REST API as the reference writes them", async () => {
  const { ctx, admin } = await setup();
  const call = async (
    work: (request: Request, context: never) => Promise<Response>,
    {
      method = "GET",
      body,
      params = {},
      query = "",
      headers = admin.headers,
    }: {
      method?: string;
      body?: unknown;
      params?: Record<string, string>;
      query?: string;
      headers?: Headers;
    } = {},
  ) => {
    const sent = new Headers(headers);
    sent.set("X-CRM-ORG", ctx.orgSlug);
    sent.set("Origin", origin);
    const response = await work(
      new Request(
        `${origin}/crm/v2.2/settings/variables${params.variable ? `/${params.variable}` : ""}${query}`,
        { method, headers: sent, body: body === undefined ? undefined : JSON.stringify(body) },
      ),
      { params: Promise.resolve(params) } as never,
    );
    return { status: response.status, body: await response.json() };
  };
  const added = await call(variablesRoute.POST, {
    method: "POST",
    body: {
      variables: [
        {
          name: "Rate",
          api_name: "Rate",
          type: "percent",
          variable_group: { name: "General" },
          value: 18,
        },
      ],
    },
  });
  expect(added.body.variables[0]).toMatchObject({ code: "SUCCESS", message: "variable added" });
  const { id } = added.body.variables[0].details;
  const changed = await call(oneRoute.PUT, {
    method: "PUT",
    params: { variable: "Rate" },
    body: { variables: [{ value: "20" }] },
  });
  expect(changed.status).toBe(200);
  expect((await call(variablesRoute.GET, { query: "?group=General" })).body.variables).toEqual([
    {
      id,
      name: "Rate",
      api_name: "Rate",
      description: null,
      type: "percent",
      value: "20",
      variable_group: { id: expect.any(String), api_name: "General" },
    },
  ]);
  expect((await call(variablesRoute.GET, { query: "?group=Other" })).body.variables).toEqual([]);
  expect((await call(groupsRoute.GET)).body.variable_groups).toHaveLength(1);
  const refused = await call(variablesRoute.PUT, {
    method: "PUT",
    body: { variables: [{ id, type: "text" }] },
  });
  expect(refused).toMatchObject({ status: 400 });
  const taken = await call(variablesRoute.POST, {
    method: "POST",
    body: { variables: [{ name: "x", api_name: "rate", variable_group: { name: "General" } }] },
  });
  expect(JSON.stringify(taken.body)).toContain("This name is already used.");
  expect(JSON.stringify(taken.body)).toContain("api_name");
  const { headers } = await addTestMember(ctx, "member");
  expect((await call(variablesRoute.GET, { headers })).status).toBe(403);
  expect((await call(oneRoute.DELETE, { method: "DELETE", params: { variable: id } })).status).toBe(
    200,
  );
  const { entries } = await listAudit(ctx, { entity: "setting:variables" });
  expect(entries.map(({ action, targetName }) => [action, targetName])).toEqual([
    ["deleted", "Rate"],
    ["updated", null],
    ["created", "Rate"],
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/"20\\?"/);
});
