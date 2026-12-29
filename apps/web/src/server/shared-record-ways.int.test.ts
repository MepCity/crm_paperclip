import path from "node:path";
import type { OrgContext } from "@crm/core";
import { listProfiles } from "@crm/core/access";
import { DEFAULT_PAGE as PAGE } from "@crm/core/inventory-templates/model";
import { PostgresJobQueue } from "@crm/core/jobs";
import { mergeToken } from "@crm/core/mail/merge";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { NO_MASKING } from "@crm/core/masking/model";
import { installSharerAccess } from "@crm/core/records/sharer-access";
import {
  addAccessTestMember,
  createTestOrganization,
  installTestApps,
  runDueJobs,
  setTestMailSending,
} from "@crm/core/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getTransferService } from "@/lib/api/transfer-route";
import { getAutomationRules } from "@/lib/automation";
import { getFunctions } from "@/lib/functions";
import { memberSnapshot } from "@/lib/record-sharing";
import { getRecordService } from "@/lib/records";
import { jobCatalog } from "./automation/queue";
import { jobHandlers } from "./automation/runtime";
import { listMailConversations } from "./mail/service";
import { sortOut } from "./mass-mail/service";
import { getPartnerPortalAdmin } from "./portals";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../app/crm/v2.2");
type Person = Awaited<ReturnType<typeof addAccessTestMember>>;
const FULL = "read_write_delete" as const;

let admin: Awaited<ReturnType<typeof createTestOrganization>>;
let owner: Person;
/** Has nothing but what is shared; `mate` has a full share of the account that links lead to. */
let mate: Person;
let account: string;
let number = 0;

async function request(
  who: { headers: Headers | HeadersInit },
  method: string,
  file: string,
  params: object,
  body?: unknown,
) {
  const route = await import(/* @vite-ignore */ path.join(APP, file, "route.ts"));
  const headers = new Headers(who.headers);
  headers.set("X-CRM-ORG", admin.ctx.orgSlug);
  headers.set("Origin", origin);
  const response: Response = await route[method](
    new Request(`${origin}/crm/v2.2/x`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: response.status, text: await response.text() };
}
const share = async (
  module: string,
  id: string,
  level: "read" | "read_write" | typeof FULL,
  related = false,
) =>
  getRecordService(owner.ctx).sharing.save(module, id, {
    ...{ type: "private", revision: null },
    members: [{ kind: "user", id: mate.ctx.userId, level, related }],
  });
const revoke = (module: string, id: string) =>
  getRecordService(owner.ctx).sharing.revoke(module, id);
const level = ({ ctx }: { ctx: OrgContext }, module: string, id: string) =>
  getRecordService(ctx)
    .get(module, id)
    .then(
      ({ $access }) => $access ?? "own",
      () => "none",
    );
const contact = async (more: object = {}) => {
  const name = `Kaya ${++number}`;
  const email = `kaya${number}@example.test`;
  const { id } = await getRecordService(owner.ctx).create("Contacts", {
    ...{ Last_Name: name, Email: email, Phone: "+905417008919" },
    ...more,
  });
  return { id, name, email };
};
const code = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error) => error.code ?? String(error),
  );

beforeAll(async () => {
  admin = await createTestOrganization();
  await installTestApps(admin.ctx, "prm", "incentives", "abm");
  installSharerAccess(memberSnapshot);
  owner = await addAccessTestMember(admin.ctx);
  mate = await addAccessTestMember(admin.ctx);
  // A request knows the version of the rights it began with; these outlive several.
  for (const { ctx } of [owner, mate]) ctx.accessVersion = undefined;
  account = (await getRecordService(owner.ctx).create("Accounts", { Account_Name: "Port" })).id;
  await share("Accounts", account, FULL, true);
}, 120_000);
afterAll(() => installSharerAccess(undefined));

describe("a link that somebody with an edit share makes", () => {
  const link = () => ({ module: "Accounts", id: account }) as never;
  const ways: Record<string, (id: string, email: string) => Promise<unknown>> = {
    "the API": async (id) => {
      const answer = await request(
        ...([mate, "PUT", "[module]/[recordId]", { module: "Contacts", recordId: id }] as const),
        { data: [{ Account_Name: { id: account } }] },
      );
      expect([answer.status, answer.text]).toEqual([200, expect.any(String)]);
    },
    "an import": async (_id, email) => {
      const transfer = getTransferService();
      const bytes = new TextEncoder().encode(`Email,Account_Name\n${email},Port`);
      const { uploadId } = await transfer.previewImport(mate.ctx, "Contacts", {
        ...{ name: "c.csv", bytes, charset: "UTF-8" },
      });
      const { id } = await transfer.runImport(mate.ctx, "Contacts", uploadId, {
        ...{ mode: "update", matchField: "Email", ignoreEmptyOnUpdate: false, defaults: [] },
        mapping: ["Email", "Account_Name"].map((field, column) => ({ column, field })),
      });
      await vi.waitFor(async () => {
        const job = await transfer.getImport(mate.ctx, id);
        expect(job.status).not.toBe("running");
        expect(job.counts).toMatchObject({ updated: 1, errors: 0 });
      });
    },
    "a function": async (id) => {
      const functions = getFunctions();
      const made = await functions.create(admin.ctx, {
        ...{ name: "Link", apiName: `link_${number}`, description: "", category: "button" },
      });
      const text = `return crm.update("Contacts", "${id}", { Account_Name: { module: "Accounts", id: "${account}" } });`;
      await functions.save(admin.ctx, made.id, { code: text, arguments: [] }, made.revision);
      await functions.runForButton(mate.ctx, { functionId: made.id });
    },
    "the record page": (id) =>
      getRecordService(mate.ctx).update("Contacts", id, { Account_Name: link() }),
  };
  it.each(Object.entries(ways))("gives no more by %s", async (_name, change) => {
    const { id, email } = await contact();
    await share("Contacts", id, "read_write");
    await change(id, email);
    const { fields } = await getRecordService(owner.ctx).get("Contacts", id);
    expect(fields.Account_Name).toMatchObject({ id: account });
    expect(await level(mate, "Contacts", id)).toBe("read_write");
    await revoke("Contacts", id);
    expect(await level(mate, "Contacts", id)).toBe("none");
  });

  it("keeps its limit when a workflow writes the record after it", async () => {
    await getAutomationRules().saveWorkflow(admin.ctx, {
      ...{ module: "Contacts", name: "Tell", description: "", active: true },
      trigger: {
        ...{ kind: "field", match: "any", repeat: true },
        fields: [{ field: "Title", to: "Chief" }],
      },
      branches: [
        {
          ...{ criteria: null, scheduled: [] },
          actions: [{ kind: "field_update", field: "Description", value: "by rule" }],
        },
      ],
    });
    const { id } = await contact();
    await share("Contacts", id, "read_write");
    await getRecordService(mate.ctx).update("Contacts", id, {
      ...{ Account_Name: link(), Title: "Chief" },
    });
    const queue = new PostgresJobQueue(
      jobCatalog,
      () => Date.now() + 3_600_000,
      () => 1,
    );
    const work = { queue, catalog: jobCatalog, handlers: jobHandlers() };
    expect((await runDueJobs({ ...work, organizationId: admin.ctx.orgId })).failures).toEqual([]);
    const { fields } = await getRecordService(owner.ctx).get("Contacts", id);
    expect(fields.Description).toBe("by rule");
    await revoke("Contacts", id);
    expect(await level(mate, "Contacts", id)).toBe("none");
  });
});

describe.each(["read", "read_write"] as const)("a share at %s", (given) => {
  const edits = given === "read_write";

  it("opens mail and mass mail for as long as it lasts", async () => {
    const { id } = await contact();
    await setTestMailSending(mate.ctx);
    const mails = () =>
      code(listMailConversations(mate.ctx, { module: "Contacts", recordId: id } as never));
    const verdict = async () => [...(await sortOut(mate.ctx, "Contacts", [id])).values()];
    expect([await mails(), await verdict()]).toEqual(["not_found", [{ skip: "not_visible" }]]);
    await share("Contacts", id, given);
    // Development writes to one test address alone, which is asked only for a visible record.
    expect([await mails(), await verdict()]).toEqual(["done", [{ skip: "test_only" }]]);
    await revoke("Contacts", id);
    expect([await mails(), await verdict()]).toEqual(["not_found", [{ skip: "not_visible" }]]);
  });

  it("prints a letter for as long as it lasts, and attaches it like every reader of a record", async () => {
    const { id, name } = await contact();
    const html = `<p>${mergeToken("Contacts", "Last_Name")}</p>`;
    const templates = "settings/inventory_templates";
    const made = await request(
      admin.admin,
      "POST",
      templates,
      {},
      {
        ...{ use: "merge", module: "Contacts", name: `Davet ${number}` },
        definition: { kind: "html", page: PAGE, numbers: false, html },
      },
    );
    const templateId = JSON.parse(made.text).data.id as string;
    await request(
      admin.admin,
      "PUT",
      `${templates}/[templateId]/sharing`,
      { templateId },
      {
        visibility: "public",
      },
    );
    const preview = () =>
      request(
        mate,
        "POST",
        "document_merges/preview",
        {},
        {
          ...{ module: "Contacts", templateId, recordId: id },
        },
      );
    expect((await preview()).status).toBe(404);
    await share("Contacts", id, given);
    expect((await preview()).text).toContain(name);
    const files = () =>
      getRecordService(owner.ctx).count("Attachments", {
        viewId: "all-attachments",
        filters: {
          ...{ field: "Parent_Id", comparator: "equal" },
          value: { module: "Contacts", id },
        } as never,
      });
    await request(
      mate,
      "POST",
      "document_merges",
      {},
      {
        ...{ module: "Contacts", templateId, recordIds: [id], attach: true },
      },
    );
    expect(await files()).toBe(1);
    await revoke("Contacts", id);
    expect((await preview()).status).toBe(404);
  });

  it("merges into the record with the right to edit, and never the record into one's own", async () => {
    const { id } = await contact();
    await share("Contacts", id, given);
    const service = getRecordService(mate.ctx);
    const own = async () => (await service.create("Contacts", { Last_Name: "Own" })).id;
    const mine = await own();
    const into = { masterId: mine, duplicateIds: [id], values: {} };
    expect(await code(service.merge("Contacts", into))).toBe("permission_denied");
    const taken = { masterId: id, duplicateIds: [mine], values: { Owner: mate.ctx.userId } };
    expect(await code(service.merge("Contacts", taken as never))).toBe("permission_denied");
    const merge = { masterId: id, duplicateIds: [mine], values: {} };
    expect(await code(service.merge("Contacts", merge))).toBe(edits ? "done" : "permission_denied");
    await revoke("Contacts", id);
    expect(await level(mate, "Contacts", id)).toBe("none");
  });

  it("converts a lead with the right to edit, and only for its owner", async () => {
    const { id } = await getRecordService(owner.ctx).create("Leads", {
      ...{ Last_Name: "Aday", Company: "Port" },
    });
    await share("Leads", id, given);
    const service = getRecordService(mate.ctx);
    const own = (await service.create("Contacts", { Last_Name: "Own" })).id;
    const convert = (target: object) => code(service.convertLead(id, { contact: target } as never));
    const mine = { create: { Last_Name: "Aday", Owner: mate.ctx.userId } };
    expect(await convert(mine)).toBe("permission_denied");
    expect(await convert({ reuseId: own })).toBe("permission_denied");
    expect(await convert({ create: { Last_Name: "Aday" } })).toBe(
      edits ? "done" : "permission_denied",
    );
    if (!edits) return;
    const { fields } = await getRecordService(owner.ctx).get("Leads", id);
    const made = (fields.Converted_Contact as { id: string }).id;
    expect(await level(owner, "Contacts", made)).toBe("own");
    expect(await level(mate, "Contacts", made)).toBe("none");
  });

  it("lifts no mask", async () => {
    const { id } = await contact();
    await share("Contacts", id, given);
    const lift = () =>
      request(
        mate,
        "POST",
        "[module]/actions/unmask",
        { module: "Contacts" },
        {
          ...{ ids: [id], fields: ["Phone"] },
        },
      );
    const mask = async (enabled: boolean) => {
      const { revision: _, ...off } = NO_MASKING;
      const allowed = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "administrator");
      const rule = { style: "full" as const, count: null, profiles: [allowed?.id ?? ""] };
      const { revision } = await maskingSettings(admin.ctx);
      const fields = { Contacts: { Phone: rule } };
      await saveMaskingSettings(admin.ctx, { ...off, enabled, fields }, revision);
    };
    await mask(true);
    expect(JSON.stringify(await getRecordService(mate.ctx).get("Contacts", id))).not.toContain(
      "7008919",
    );
    const lifted = await lift();
    expect(lifted.status).toBe(403);
    if (edits) await getRecordService(mate.ctx).update("Contacts", id, { Title: "Chief" });
    await mask(false);
    expect((await getRecordService(owner.ctx).get("Contacts", id)).fields.Phone).toContain(
      "7008919",
    );
  });

  it("invites nobody to the partner portal", async () => {
    const records = getRecordService(admin.ctx);
    const company = await records.create("Partner_Companies", {
      Partner_Company_Name: `Liman ${number}`,
      Email: `liman${number}@example.test`,
    });
    const partner = await records.create("Partner_Contacts", {
      ...{ Last_Name: "Ortak", Email: `ortak${++number}@example.test` },
      Partner_Company: { module: "Partner_Companies", id: company.id },
      Owner: owner.ctx.userId,
    } as never);
    await share("Partner_Contacts", partner.id, given);
    expect(await level(mate, "Partner_Contacts", partner.id)).toBe(given);
    expect(await code(getPartnerPortalAdmin().invite(mate.ctx, { contactId: partner.id }))).toBe(
      "permission_denied",
    );
  });
});
