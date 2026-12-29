import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { withOrg } from "@crm/core";
import { cloneProfile, listProfiles, putModuleDefaults, updateProfile } from "@crm/core/access";
import { createCadenceService } from "@crm/core/cadences";
import { setClientCodeEnabled } from "@crm/core/client-code";
import { complianceSettings, saveComplianceSettings } from "@crm/core/compliance";
import { standardDefinition } from "@crm/core/inventory-templates/ready";
import { EmailTemplateStore } from "@crm/core/mail";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { addAccessTestMember, createTestOrganization, installTestApps } from "@crm/core/testing";
import { createWebformService } from "@crm/core/webforms";
import { schema } from "@crm/db";
import { beforeAll, describe, expect, it } from "vitest";
import { getWidgets } from "@/lib/client-code";
import { getFunctions } from "@/lib/functions";
import { customButtons, customLinks } from "@/server/custom-actions/service";

/**
 * Every API route that takes a record id (or the id of a row that belongs to one record) must
 * apply record-level access, not only the module permission. This test enumerates those route
 * files, so a new one fails until it is listed here and survives the same probe: a member who
 * cannot see a record must get the same answer for it as for a record that does not exist.
 */
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Target = {
  record: string;
  quote: string;
  product: string;
  service: string;
  project: string;
  enrollment: string;
  instance: string;
  cadence: string;
  journey: string;
  /** Waits for the member's own decision; only the record it is merged into varies. */
  submission: string;
  template: string;
  /** A link and a button the member may use. */
  link: string;
  button: string;
  /** A button that runs a function. */
  runButton: string;
  widget: string;
  /** Somebody of the organization who could get the record. */
  owner: string;
};
const quoteTemplate = { module: "Quotes", definition: standardDefinition("Quotes") };
type Probe = {
  params?: (t: Target) => Record<string, string>;
  query?: (t: Target) => Record<string, string>;
  body?: (t: Target) => unknown;
  /** A list that drops unreadable rows answers 200; every other probe answers 404. */
  list?: boolean;
};

const crmDir = __dirname;
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

const record = (module: string) => (t: Target) => ({ module, recordId: t.record });
const lead: Probe = { params: record("Leads") };
const service = (t: Target) => ({ module: "Services__s", recordId: t.service });
const instance = (t: Target) => ({ id: t.journey, instanceId: t.instance });

const fileOf = (t: Target) => ({ widget: t.widget, module: "Leads", record: t.record });
const productsOf = (t: Target) => ({ ...record("Leads")(t), related: "Products" });

const transition = { blueprintId: "none", version: 1, transitionId: "none", from: "" };

const PROBES: Record<string, Partial<Record<Method, Probe>>> = {
  "v2.1/[module]/[recordId]/Entity_Scores__s": { GET: lead },
  "v2.1/[module]/[recordId]/ABM__s": { GET: lead },
  "v2.1/[module]/[recordId]/Segment__s": { GET: lead },
  "v2.1/[module]/[recordId]/Deal_Team": {
    GET: lead,
    POST: { ...lead, body: () => ({ preferred: true }) },
    PUT: { ...lead, body: () => ({ user: "none", role: "none", access: "read" }) },
    DELETE: { ...lead, query: () => ({ user: "none" }) },
  },
  "v2.1/[module]/[recordId]/Territories": { GET: lead },
  "v2.1/[module]/[recordId]/actions/permit_threshold": {
    GET: { ...lead, query: (t) => ({ owner_id: t.owner }) },
  },
  "v2.1/[module]/[recordId]/ad_attribution": {
    GET: lead,
    PUT: { ...lead, body: () => ({ utmSource: "probe" }) },
  },
  "v2.1/[module]/[recordId]/approval": {
    GET: lead,
    POST: { ...lead, body: () => ({ requestId: "00000000-0000-4000-8000-000000000001" }) },
  },
  "v2.1/[module]/[recordId]/attributions": { GET: lead },
  "v2.1/[module]/[recordId]/cadences": { GET: lead },
  "v2.1/[module]/[recordId]/journeys": { GET: lead },
  "v2.1/[module]/[recordId]/connected_records": {
    GET: lead,
    POST: { ...lead, body: () => ({ records: [{ module: "Contacts", id: "none" }] }) },
    DELETE: { ...lead, body: () => ({ record: { module: "Contacts", id: "none" } }) },
  },
  "v2.1/[module]/[recordId]/review_history": { GET: lead },
  "v2.1/[module]/[recordId]/upcoming_actions": { GET: lead },
  "v2.1/[module]/[recordId]/webform_usage": { GET: lead },
  "v2.1/webform_submissions/[id]/actions/[action]": {
    POST: {
      params: (t) => ({ id: t.submission, action: "merge" }),
      body: (t) => ({ recordId: t.record, fields: ["Company"] }),
    },
  },
  "v2.2/[module]/[recordId]/files/[fileId]": {
    GET: { params: (t) => ({ ...record("Leads")(t), fileId: "none" }) },
  },
  "v2.2/[module]/[recordId]/links/[related]": {
    GET: { params: productsOf },
    POST: { params: productsOf, body: () => ({ ids: ["none"] }) },
    DELETE: { params: productsOf, body: () => ({ ids: ["none"] }) },
  },
  "v2.2/[module]/[recordId]": {
    GET: lead,
    PUT: { ...lead, body: () => ({ data: [{ Last_Name: "Probe" }] }) },
    DELETE: lead,
  },
  "v2.2/[module]/[recordId]/Attachments": { GET: lead, POST: lead },
  "v2.2/[module]/[recordId]/Attachments/[attachmentId]": {
    GET: { params: (t) => ({ ...record("Leads")(t), attachmentId: "none" }) },
    DELETE: { params: (t) => ({ ...record("Leads")(t), attachmentId: "none" }) },
  },
  "v2.2/[module]/[recordId]/actions/add_tags": {
    POST: { ...lead, body: () => ({ ids: ["none"] }) },
  },
  "v2.2/[module]/[recordId]/actions/remove_tags": {
    POST: { ...lead, body: () => ({ ids: ["none"] }) },
  },
  "v2.2/[module]/[recordId]/actions/convert": {
    GET: { params: (t) => ({ module: "Quotes", recordId: t.quote }) },
    POST: { ...lead, body: () => ({}) },
  },
  "v2.2/[module]/[recordId]/blueprint": {
    GET: lead,
    POST: { ...lead, body: () => transition },
    PUT: { ...lead, body: () => transition },
  },
  "v2.2/[module]/[recordId]/locking_information": { GET: lead },
  "v2.2/[module]/[recordId]/sharing": {
    GET: lead,
    PUT: {
      ...lead,
      body: () => ({ share: { type: "public", revision: null, level: "read" }, notify: false }),
    },
    DELETE: lead,
  },
  "v2.2/[module]/[recordId]/actions/lock": {
    POST: { ...lead, body: () => ({ reason: "Probe" }) },
  },
  "v2.2/[module]/[recordId]/actions/unlock": { POST: lead },
  "v2.2/[module]/[recordId]/price_books": {
    GET: { params: (t) => ({ module: "Products", recordId: t.product }) },
  },
  "v2.2/[module]/[recordId]/actions/retire": {
    POST: {
      params: service,
      body: () => ({ from: "2030-01-01T00:00:00Z", pending: "keep" }),
    },
  },
  "v2.2/[module]/[recordId]/actions/save_as_template": {
    POST: {
      params: (t) => ({ module: "Projects", recordId: t.project }),
      body: () => ({ name: "Probe" }),
    },
  },
  "v2.2/[module]/[recordId]/booking_times": {
    GET: {
      params: service,
      query: () => ({ from: "2030-01-01T00:00:00Z", to: "2030-01-03T00:00:00Z" }),
    },
  },
  "v2.2/[module]/[recordId]/pending_appointments": {
    GET: { params: service, query: () => ({ from: "2030-01-01T00:00:00Z" }) },
  },
  "v2.2/[module]/[recordId]/signals": { GET: lead },
  "v2.2/client_code/files": {
    GET: { query: (t) => ({ ...fileOf(t), file: "none" }) },
    POST: { query: (t) => fileOf(t) },
  },
  "v2.2/data_privacy/[module]/[recordId]": { GET: lead },
  "v2.2/feeds/follows/record/[module]/[recordId]": { GET: lead, PUT: lead, DELETE: lead },
  "v2.2/feeds/records/[module]/[recordId]": { GET: lead },
  "v9/[module]/[recordId]/timelines": { GET: lead },
  "v2.2/mail/conversations": {
    GET: { query: (t) => ({ module: "Leads", recordId: t.record }) },
  },
  "v2.2/settings/custom_links/[linkId]/open": {
    POST: {
      params: (t) => ({ linkId: t.link }),
      query: () => ({ module: "Leads" }),
      body: (t) => ({ record_id: t.record }),
    },
  },
  "v2.2/settings/custom_buttons/[buttonId]/open": {
    POST: {
      params: (t) => ({ buttonId: t.button }),
      query: () => ({ module: "Leads" }),
      body: (t) => ({ record_ids: [t.record] }),
    },
  },
  "v2.2/settings/custom_buttons/[buttonId]/start": {
    POST: {
      params: (t) => ({ buttonId: t.runButton }),
      query: () => ({ module: "Leads" }),
      body: (t) => ({ record_ids: [t.record] }),
    },
  },
  "v2.2/settings/email_templates/[templateId]/render": {
    POST: {
      params: (t) => ({ templateId: t.template }),
      body: (t) => ({ record: { module: "Leads", recordId: t.record } }),
    },
  },
  "v2.2/settings/email_templates/preview": {
    POST: { body: (t) => ({ module: "Leads", subject: "", bodyHtml: "", recordId: t.record }) },
  },
  "v2.2/settings/inventory_templates/preview": {
    POST: { body: (t) => ({ ...quoteTemplate, recordId: t.quote }) },
  },
  "v2.2/settings/inventory_templates/preview/pdf": {
    POST: { body: (t) => ({ ...quoteTemplate, recordId: t.quote }) },
  },
  "v2.2/settings/inventory_templates/print": {
    GET: { query: (t) => ({ module: "Quotes", record: t.quote }) },
  },
  "v2.2/settings/inventory_templates/print/pdf": {
    POST: { body: (t) => ({ module: "Quotes", recordId: t.quote }) },
  },
  "v2.1/[module]/[recordId]/series": {
    GET: lead,
    POST: { ...lead, body: () => ({ fields: ["Description"] }) },
    DELETE: lead,
  },
  "v2.1/settings/automation_jobs": { GET: { list: true } },
  "v2.1/settings/cadences/[id]/enroll": {
    POST: {
      params: (t) => ({ id: t.cadence }),
      body: (t) => ({ recordModule: "Leads", recordId: t.record }),
    },
  },
  "v2.1/settings/cadences/[id]/enrollments": {
    GET: { params: (t) => ({ id: t.cadence }), list: true },
  },
  "v2.1/settings/cadences/enrollments/[enrollmentId]": {
    GET: { params: (t) => ({ enrollmentId: t.enrollment }) },
    POST: {
      params: (t) => ({ enrollmentId: t.enrollment }),
      body: () => ({ action: "unenroll" }),
    },
  },
  "v2.1/settings/journeys/[id]/instances": {
    GET: { params: (t) => ({ id: t.journey }), list: true },
  },
  "v2.1/settings/journeys/[id]/instances/[instanceId]": {
    GET: { params: instance },
    DELETE: { params: instance },
  },
  "v2.1/settings/journeys/[id]/instances/[instanceId]/log": { GET: { params: instance } },
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

const keyOf = (file: string) => relative(crmDir, file).replace(/\/route\.ts$/, "");

const recordRoutes = routeFiles(crmDir).filter(
  (file) =>
    /\[(recordId|enrollmentId|instanceId)\]/.test(keyOf(file)) ||
    /recordId/.test(readFileSync(file, "utf8")),
);

function exportedMethods(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)]
    .map((match) => match[1] as string)
    .sort();
}

describe("record routes apply record-level access", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let restricted: Headers;
  const hidden: Target = {
    record: "",
    quote: "",
    product: "",
    service: "",
    project: "",
    enrollment: "",
    instance: "",
    cadence: "",
    journey: "",
    submission: "",
    template: "",
    link: "",
    button: "",
    runButton: "",
    widget: "",
    owner: "",
  };
  const missing: Target = {
    record: "999999999999999999",
    quote: "999999999999999999",
    product: "999999999999999999",
    service: "999999999999999999",
    project: "999999999999999999",
    enrollment: "",
    instance: "",
    cadence: "",
    journey: "",
    submission: "",
    template: "",
    link: "",
    button: "",
    runButton: "",
    widget: "",
    owner: "",
  };

  beforeAll(async () => {
    org = await createTestOrganization();
    await installTestApps(org.ctx, "projects");
    hidden.owner = org.ctx.userId;
    missing.owner = org.ctx.userId;
    const profileId = await powerfulProfile();
    const member = await addAccessTestMember(org.ctx, { profile: profileId });
    restricted = member.headers;
    // Products and services are readable for everyone by default.
    await putModuleDefaults(org.ctx, {
      defaults: [
        { module: "Products", level: "private" },
        { module: "Services__s", level: "private" },
      ],
    });
    // Switched off, the section answers nothing for every record alike.
    const { revision, ...compliance } = await complianceSettings(org.ctx);
    await saveComplianceSettings(
      org.ctx,
      { ...compliance, enabled: true, modules: ["Leads"] },
      revision,
    );
    const records = createFixtureRecordService(org.ctx);
    const product = await records.create("Products", { Product_Name: "Hidden" });
    const account = await records.create("Accounts", { Account_Name: "Hidden" });
    const quote = await records.create("Quotes", {
      Subject: "Hidden",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 1 },
      ],
    });
    hidden.product = product.id;
    hidden.service = (
      await records.create("Services__s", {
        Service_Name: "Hidden",
        Members: [org.ctx.userId],
        Price: 1,
      })
    ).id;
    hidden.quote = quote.id;
    hidden.project = (await records.create("Projects", { Project_Name: "Hidden" })).id;
    const lead = await records.create("Leads", {
      Last_Name: "Hidden",
      Company: "Probe",
    });
    hidden.record = lead.id;
    Object.assign(hidden, await seedAutomation(lead.id));
    hidden.submission = await seedSubmission(member.ctx.userId);
    const templates = new EmailTemplateStore(org.ctx);
    const template = await templates.create({ module: "Leads", name: "Probe" });
    await templates.setSharing(template.id, { visibility: "public" });
    hidden.template = template.id;
    const opened = {
      name: "Probe",
      description: "",
      url: "https://example.com",
      encoding: "UTF-8" as const,
      profileIds: [profileId],
    };
    hidden.link = await customLinks().create(org.ctx, "Leads", opened);
    hidden.button = await customButtons().create(org.ctx, "Leads", {
      ...opened,
      action: "url",
      webTabId: null,
      functionId: null,
      functionArguments: [],
      kioskId: null,
      place: "mass",
      layoutIds: [],
      relatedList: null,
    });
    const run = await getFunctions().create(org.ctx, {
      name: "Probe",
      apiName: "probe",
      description: "",
      category: "button",
    });
    hidden.runButton = await customButtons().create(org.ctx, "Leads", {
      ...opened,
      name: "Run",
      action: "function",
      webTabId: null,
      functionId: run.id,
      functionArguments: [],
      kioskId: null,
      place: "mass",
      layoutIds: [],
      relatedList: null,
    });
    await setClientCodeEnabled(org.ctx, true);
    ({ id: hidden.widget } = await getWidgets().create(org.ctx, {
      ...{ name: "Files", description: "", type: "web_tab", module: null },
      ...{ hosting: "external", page: "https://example.com/files", hosts: [] },
    }));
    Object.assign(missing, {
      submission: hidden.submission,
      cadence: hidden.cadence,
      journey: hidden.journey,
      template: hidden.template,
      link: hidden.link,
      button: hidden.button,
      runButton: hidden.runButton,
      widget: hidden.widget,
      enrollment: "00000000-0000-4000-8000-000000000000",
      instance: "00000000-0000-4000-8000-000000000000",
    });
  });

  /**
   * Grants every feature these routes are gated on, but no "view all records", so that only the
   * record-level rule can stop the member.
   */
  async function powerfulProfile(): Promise<string> {
    const standard = (await listProfiles(org.ctx)).find((p) => p.kind === "standard");
    if (!standard) throw new Error("Standard profile missing");
    const clone = await cloneProfile(org.ctx, { sourceProfileId: standard.id, name: "Probe" });
    const { permissions } = clone;
    await updateProfile(org.ctx, {
      profileId: clone.id,
      permissions: {
        ...permissions,
        features: {
          ...permissions.features,
          cadences: { view: true, manage: true },
          journeys: { view: true },
          forecasts: { view: true },
        },
        admin: {
          ...permissions.admin,
          manageJourneys: true,
          manageAutomation: true,
          manageTemplates: true,
        },
      },
    });
    return clone.id;
  }

  /** A submission the member may decide, because its record would be theirs. */
  async function seedSubmission(ownerId: string) {
    const forms = createWebformService();
    const form = await forms.createForm(org.ctx, { name: "Probe", module: "Leads" });
    await forms.updateDraft(org.ctx, form.id, {
      fields: ["Last_Name", "Company"].map((name) => ({
        fieldApiName: name,
        label: name,
        required: true,
        hidden: false,
      })),
      settings: {
        buttonLabel: "Send",
        ownerKind: "user",
        ownerRef: ownerId,
        notifyOwner: false,
        challenge: false,
        restrictLocations: false,
        captureAttribution: false,
        approval: "all",
        doubleOptIn: false,
        acknowledgement: { kind: "message", text: "Thanks" },
      },
    });
    const version = (await forms.publish(org.ctx, form.id)).publishedVersion;
    if (!version) throw new Error("No published form version");
    return withOrg(org.ctx, async (tx) => {
      const [submission] = await tx
        .insert(schema.webformSubmissions)
        .values({
          organizationId: org.ctx.orgId,
          formId: form.id,
          versionId: version.id,
          location: "hosted",
          outcome: "pending_approval",
          recordModule: "Leads",
          payload: { Last_Name: "Probe", Company: "Probe" },
          clientHash: "probe",
        })
        .returning();
      if (!submission) throw new Error("Seeding failed");
      return submission.id;
    });
  }

  it("lets the member open the submission whose merge is probed", async () => {
    const key = "v2.1/webform_submissions/[id]";
    const probe: Probe = { params: (t) => ({ id: t.submission }) };
    expect((await call(key, "GET", probe, hidden, restricted)).status).toBe(200);
  });

  /** A published cadence and journey, each holding the hidden record. */
  async function seedAutomation(recordId: string) {
    const cadences = createCadenceService();
    const cadence = await cadences.createCadence(org.ctx, { name: "Probe", module: "Leads" });
    await cadences.updateCadenceDraft(org.ctx, cadence.id, {
      steps: [{ id: "step", kind: "call", delay: { amount: 1, unit: "days" }, subject: "Probe" }],
    });
    const published = (await cadences.publish(org.ctx, cadence.id)).publishedVersion;
    if (!published) throw new Error("No published cadence version");

    return withOrg(org.ctx, async (tx) => {
      const owner = { organizationId: org.ctx.orgId };
      const actor = { createdBy: org.ctx.userId, updatedBy: org.ctx.userId };
      const base = { ...owner, ...actor, name: "Probe", module: "Leads", status: "active" };
      const row = { ...owner, recordModule: "Leads", recordId };

      const [enrollment] = await tx
        .insert(schema.cadenceEnrollments)
        .values({
          ...row,
          cadenceId: cadence.id,
          versionId: published.id,
          enrolledBy: org.ctx.userId,
        })
        .returning();

      const [journey] = await tx.insert(schema.journeys).values(base).returning();
      if (!journey) throw new Error("No journey");
      const [journeyVersion] = await tx
        .insert(schema.journeyVersions)
        .values({ ...owner, journeyId: journey.id, number: 1, state: "active" })
        .returning();
      if (!journeyVersion) throw new Error("No journey version");
      const [started] = await tx
        .insert(schema.journeyInstances)
        .values({
          ...row,
          journeyId: journey.id,
          versionId: journeyVersion.id,
          currentStateId: "start",
        })
        .returning();
      await tx.insert(schema.jobs).values({
        ...owner,
        kind: "activity_reminder",
        payloadVersion: 1,
        payload: { moduleRef: "Leads", recordId },
        idempotencyKey: "probe",
        status: "failed",
        attempts: 5,
        maxAttempts: 5,
        retrySafe: true,
        finishedAt: new Date(),
        lastErrorCode: "transient",
        lastErrorAt: new Date(),
      });
      if (!enrollment || !started) throw new Error("Seeding failed");
      return {
        cadence: cadence.id,
        journey: journey.id,
        enrollment: enrollment.id,
        instance: started.id,
      };
    });
  }

  async function call(key: string, method: Method, probe: Probe, target: Target, as: Headers) {
    const file = join(crmDir, key, "route.ts");
    const route = (await import(/* @vite-ignore */ file)) as Record<Method, Handler>;
    const url = new URL(`/crm/${key}`, origin);
    for (const [name, value] of Object.entries(probe.query?.(target) ?? {}))
      url.searchParams.set(name, value);
    const headers = new Headers(as);
    headers.set("Origin", origin);
    headers.set("X-CRM-ORG", org.org.slug);
    headers.set("Content-Type", "application/json");
    const body = probe.body?.(target);
    const response = await route[method](
      new Request(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      { params: Promise.resolve(probe.params?.(target) ?? {}) },
    );
    return { status: response.status, text: await response.text() };
  }

  it("lists every route that takes a record id, with a probe for each method", () => {
    expect(recordRoutes.map(keyOf).sort()).toEqual(Object.keys(PROBES).sort());
    for (const file of recordRoutes) {
      expect(Object.keys(PROBES[keyOf(file)] ?? {}).sort(), keyOf(file)).toEqual(
        exportedMethods(file),
      );
    }
  });

  const cases = Object.entries(PROBES).flatMap(([key, methods]) =>
    Object.entries(methods).map(([method, probe]) => ({ key, method: method as Method, probe })),
  );

  it.each(cases)("$method $key hides a forbidden record", async ({ key, method, probe }) => {
    const forbidden = await call(key, method, probe, hidden, restricted);
    if (probe.list) {
      expect(forbidden.status).toBe(200);
      expect(forbidden.text).not.toContain(hidden.record);
      // Not vacuous: the administrator sees the row.
      const seen = await call(key, method, probe, hidden, org.admin.headers);
      expect(seen.text).toContain(hidden.record);
      return;
    }
    // Not vacuous: the administrator can read what the member cannot.
    if (method === "GET" && !/(\[(attachmentId|fileId)\]|client_code\/files)$/.test(key)) {
      const seen = await call(key, method, probe, hidden, org.admin.headers);
      expect(seen.status).toBeLessThan(300);
    }
    const absent = await call(key, method, probe, missing, restricted);
    expect(forbidden).toEqual(absent);
    expect(forbidden.status).toBe(404);
  });
});
