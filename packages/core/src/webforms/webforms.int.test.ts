import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createAdsService } from "../ads/service";
import {
  addTestFields,
  everyField,
  fieldBase,
  mapTestFields,
  retireTestField,
} from "../customization/test-fields";
import { getDb } from "../database";
import { ForbiddenError, NotFoundError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { MadeModuleService, madeStepsInDatabase } from "../records/fixture/made";
import { setOrganizationTimeZone } from "../tenancy";
import { createTestOrganization } from "../testing";
import {
  createRenderToken,
  generateChallenge,
  recordOwner,
  resolvePublicForm,
  submitWebform,
} from "./index";
import { createWebformService } from "./service";
import { isWebformModule, type WebformField } from "./types";
import { webformSettingsSchema } from "./validation";

describe("webforms backend integration", () => {
  it("manages lifecycle, publish/supersede immutability, and public key regeneration", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();
    const db = getDb();

    // 1. Create a Lead form
    const form = await service.createForm(ctx, {
      name: "Contact Us",
      module: "Leads",
    });

    expect(form.name).toBe("Contact Us");
    expect(form.module).toBe("Leads");
    expect(form.status).toBe("draft");
    expect(form.draftVersion).not.toBeNull();
    expect(form.draftVersion?.number).toBe(1);
    expect(form.draftVersion?.state).toBe("draft");
    expect(form.publishedVersion).toBeNull();
    expect(form.hasActivePublicKey).toBe(true);

    // Initial public key was inserted into public_endpoint_keys with revoked_at is null
    const initialKeyRows = await db
      .select()
      .from(schema.publicEndpointKeys)
      .where(
        and(
          eq(schema.publicEndpointKeys.organizationId, ctx.orgId),
          eq(schema.publicEndpointKeys.kind, "webform"),
          eq(schema.publicEndpointKeys.targetId, form.id),
        ),
      );
    expect(initialKeyRows).toHaveLength(1);
    const initialKey = initialKeyRows[0];
    if (!initialKey) throw new Error("Expected initialKey");
    const initialKeyHash = initialKey.keyHash;
    expect(initialKey.revokedAt).toBeNull();

    // 2. Add an allowed location
    const location = await service.addLocation(ctx, form.id, {
      origin: "https://LandingPage.example.COM:8443/form",
      label: "Main Landing Page",
    });
    expect(location.origin).toBe("https://landingpage.example.com:8443");

    // 3. Update draft version fields
    const customFields: WebformField[] = [
      { fieldApiName: "Last_Name", label: "Surname", required: true, hidden: false },
      { fieldApiName: "Company", label: "Organisation", required: true, hidden: false },
      { fieldApiName: "Email", label: "Email Address", required: true, hidden: false },
    ];
    await service.updateDraft(ctx, form.id, {
      fields: customFields,
      settings: {
        buttonLabel: "Send Inquiry",
        ownerKind: "user",
        ownerRef: ctx.userId,
        notifyOwner: true,
        acknowledgement: {
          kind: "redirect",
          url: "https://landingpage.example.com:8443/thank-you",
        },
        challenge: false,
        restrictLocations: true,
        captureAttribution: true,
        approval: "none",
        doubleOptIn: false,
      },
    });

    // 4. Publish the form
    const publishedForm = await service.publish(ctx, form.id);
    expect(publishedForm.status).toBe("active");
    expect(publishedForm.draftVersion).toBeNull();
    expect(publishedForm.publishedVersion).not.toBeNull();
    expect(publishedForm.publishedVersion?.number).toBe(1);
    expect(publishedForm.publishedVersion?.state).toBe("published");
    expect(publishedForm.publishedVersion?.publishedBy).toBe(ctx.userId);

    const v1 = publishedForm.publishedVersion;
    expect(v1).not.toBeNull();
    if (!v1) throw new Error("Expected publishedVersion");
    const v1Id = v1.id;

    // Verify in database: v1 is published
    const [v1Row] = await db
      .select()
      .from(schema.webformVersions)
      .where(
        and(
          eq(schema.webformVersions.organizationId, ctx.orgId),
          eq(schema.webformVersions.id, v1Id),
        ),
      );
    expect(v1Row).toBeDefined();
    if (!v1Row) throw new Error("Expected v1Row");
    expect(v1Row.state).toBe("published");
    const v1OriginalFields = v1Row.fields;

    // 5. Immutability: Editing after publish opens a NEW draft (version 2)
    // The published version row (v1) is NEVER updated
    const draft2Form = await service.updateDraft(ctx, form.id, {
      fields: [
        ...customFields,
        { fieldApiName: "Phone", label: "Phone Number", required: false, hidden: false },
      ],
    });

    expect(draft2Form.draftVersion).not.toBeNull();
    expect(draft2Form.draftVersion?.number).toBe(2);
    expect(draft2Form.draftVersion?.state).toBe("draft");
    expect(draft2Form.publishedVersion?.id).toBe(v1Id);

    // Assert v1 row in DB was NOT changed
    const [v1RowAfterDraft2] = await db
      .select()
      .from(schema.webformVersions)
      .where(
        and(
          eq(schema.webformVersions.organizationId, ctx.orgId),
          eq(schema.webformVersions.id, v1Id),
        ),
      );
    expect(v1RowAfterDraft2).toBeDefined();
    if (!v1RowAfterDraft2) throw new Error("Expected v1RowAfterDraft2");
    expect(v1RowAfterDraft2.state).toBe("published");
    expect(v1RowAfterDraft2.fields).toEqual(v1OriginalFields);

    // 6. Publish version 2:
    // v1 is atomically marked superseded; v2 becomes published; neither is updated afterwards.
    const republishedForm = await service.publish(ctx, form.id);
    expect(republishedForm.draftVersion).toBeNull();
    expect(republishedForm.publishedVersion?.number).toBe(2);
    expect(republishedForm.publishedVersion?.state).toBe("published");

    const [v1RowAfterPublish2] = await db
      .select()
      .from(schema.webformVersions)
      .where(
        and(
          eq(schema.webformVersions.organizationId, ctx.orgId),
          eq(schema.webformVersions.id, v1Id),
        ),
      );
    expect(v1RowAfterPublish2).toBeDefined();
    if (!v1RowAfterPublish2) throw new Error("Expected v1RowAfterPublish2");
    expect(v1RowAfterPublish2.state).toBe("superseded");
    expect(v1RowAfterPublish2.fields).toEqual(v1OriginalFields);

    // 7. Key regeneration: old hash revoked, new active key created
    const { publicKey: newKey, keyHash: newHash } = await service.regeneratePublicKey(ctx, form.id);
    expect(newKey).toBeDefined();
    expect(newHash).not.toBe(initialKeyHash);

    // Assert in public_endpoint_keys:
    // Old key row has revoked_at IS NOT NULL
    const [oldKeyRecord] = await db
      .select()
      .from(schema.publicEndpointKeys)
      .where(
        and(
          eq(schema.publicEndpointKeys.organizationId, ctx.orgId),
          eq(schema.publicEndpointKeys.keyHash, initialKeyHash),
        ),
      );
    expect(oldKeyRecord).toBeDefined();
    if (!oldKeyRecord) throw new Error("Expected oldKeyRecord");
    expect(oldKeyRecord.revokedAt).not.toBeNull();

    // New key row has revoked_at IS NULL
    const [newKeyRecord] = await db
      .select()
      .from(schema.publicEndpointKeys)
      .where(
        and(
          eq(schema.publicEndpointKeys.organizationId, ctx.orgId),
          eq(schema.publicEndpointKeys.keyHash, newHash),
        ),
      );
    expect(newKeyRecord).toBeDefined();
    if (!newKeyRecord) throw new Error("Expected newKeyRecord");
    expect(newKeyRecord.revokedAt).toBeNull();
  });

  it("handles auto-response rules ordering and CRUD", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();

    const rule1 = await service.createAutoResponseRule(ctx, {
      module: "Leads",
      name: "Default Welcome",
      criteria: { kind: "all_records" },
    });
    expect(rule1.position).toBe(0);

    const rule2 = await service.createAutoResponseRule(ctx, {
      module: "Leads",
      name: "VIP Welcome",
      criteria: {
        kind: "criteria",
        criteria: {
          field: "Annual_Revenue",
          comparator: "greater_than",
          value: 100000,
        },
      },
    });
    expect(rule2.position).toBe(1);

    // Reorder: put VIP first
    const reordered = await service.reorderAutoResponseRules(ctx, "Leads", [rule2.id, rule1.id]);
    expect(reordered[0]?.id).toBe(rule2.id);
    expect(reordered[0]?.position).toBe(0);
    expect(reordered[1]?.id).toBe(rule1.id);
    expect(reordered[1]?.position).toBe(1);

    // Delete rule
    await service.deleteAutoResponseRule(ctx, rule1.id);
    const list = await service.listAutoResponseRules(ctx, "Leads");
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(rule2.id);
  });

  it("enforces bounded principal ActorRef { kind: 'webform', formId, versionId } (§3.1)", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();

    const form = await service.createForm(ctx, { name: "Lead Capture", module: "Leads" });
    const fields: WebformField[] = [
      { fieldApiName: "Last_Name", label: "Last Name", required: true, hidden: false },
      { fieldApiName: "Company", label: "Company", required: true, hidden: false },
      { fieldApiName: "Email", label: "Email", required: false, hidden: false },
    ];
    await service.updateDraft(ctx, form.id, { fields });
    const published = await service.publish(ctx, form.id);
    const versionId = published.publishedVersion?.id ?? "";

    // Create record service with webform actor
    const actor = {
      kind: "webform" as const,
      createdBy: form.createdBy,
      formId: form.id,
      versionId,
      module: "Leads",
      allowedFields: new Set(["Last_Name", "Company", "Email", "Owner"]),
      formName: "Lead Capture",
    };
    const recordService = createFixtureRecordService(ctx, { actor });

    // 1. Reads/updates/deletes are strictly forbidden
    await expect(recordService.get("Leads", "non-existent")).rejects.toThrow(ForbiddenError);
    await expect(recordService.list("Leads", { viewId: "", page: 1, perPage: 20 })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(recordService.update("Leads", "any-id", { Last_Name: "Hacked" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(recordService.delete("Leads", ["any-id"])).rejects.toThrow(ForbiddenError);
    await expect(
      recordService.convertLead("any-id", {
        account: { create: { Account_Name: "Acme" } },
      }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      recordService.merge("Leads", { masterId: "id1", duplicateIds: ["id2"], values: {} }),
    ).rejects.toThrow(ForbiddenError);

    // 2. Creating in a different module is forbidden
    await expect(recordService.create("Contacts", { Last_Name: "Doe" })).rejects.toThrow(
      ForbiddenError,
    );

    // 3. Creating with extra unallowed fields is forbidden
    await expect(
      recordService.create("Leads", {
        Last_Name: "Doe",
        Company: "Acme",
        Annual_Revenue: 500000,
      }),
    ).rejects.toThrow(ForbiddenError);

    // 4. Creating with only version's allowed fields succeeds
    const created = await recordService.create("Leads", {
      Last_Name: "Doe",
      Company: "Acme",
      Email: "doe@example.com",
    });
    expect(created.id).toBeDefined();

    // Verify history commit shows form name as creator and source as webform
    const normalRecordService = createFixtureRecordService(ctx);
    const history = await normalRecordService.history.list("Leads", created.id, {
      perPage: 10,
    });
    expect(history.events.length).toBeGreaterThan(0);
    const creationEntry = history.events[history.events.length - 1];
    expect(creationEntry?.source).toBe("webform");
    expect(creationEntry?.actor.name).toBe("Lead Capture");
  });

  it("enforces tenant isolation for public keys and ingestion", async () => {
    const org1 = await createTestOrganization();
    const org2 = await createTestOrganization();
    const service = createWebformService();

    const form1 = await service.createForm(org1.ctx, { name: "Org 1 Form", module: "Leads" });
    const fields: WebformField[] = [
      { fieldApiName: "Last_Name", label: "Last Name", required: true, hidden: false },
      { fieldApiName: "Company", label: "Company", required: true, hidden: false },
    ];
    await service.updateDraft(org1.ctx, form1.id, { fields });
    const pub1 = await service.publish(org1.ctx, form1.id);
    const { publicKey: key1 } = await service.regeneratePublicKey(org1.ctx, form1.id);

    // Resolving org1 key returns org1 details
    const resolved = await resolvePublicForm(key1);
    expect(resolved).not.toBeNull();
    expect(resolved?.orgId).toBe(org1.ctx.orgId);
    expect(resolved?.form.name).toBe("Org 1 Form");

    // Submitting with org1 key creates a record ONLY in org1, not in org2
    const versionId1 = pub1.publishedVersion?.id ?? "";
    const token = createRenderToken({
      orgId: org1.ctx.orgId,
      formId: form1.id,
      versionId: versionId1,
      issuedAt: Date.now() - 5000,
    });

    const subResult = await submitWebform({
      publicKey: key1,
      data: {
        _token: token,
        _hp: "",
        Last_Name: "TenantTest",
        Company: "Org1Company",
      },
      isHostedRoute: true,
      ip: "10.0.0.1",
    });

    expect(subResult.outcome).toBe("accepted");
    expect(subResult.recordId).toBeDefined();

    // Verify record exists in org1
    const subRecordId = subResult.recordId ?? "";
    const records1 = createFixtureRecordService(org1.ctx);
    const recordInOrg1 = await records1.get("Leads", subRecordId);
    expect(recordInOrg1.fields.Last_Name).toBe("TenantTest");
    // A visitor is nobody here: the record names the maker of the form.
    expect(recordInOrg1.fields).toMatchObject({
      Created_By: org1.ctx.userId,
      Modified_By: org1.ctx.userId,
    });

    // Verify record does NOT exist in org2
    const records2 = createFixtureRecordService(org2.ctx);
    await expect(records2.get("Leads", subRecordId)).rejects.toThrow();
  });

  it("processes all submission outcomes and rules (§3.4–§3.7)", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();

    const form = await service.createForm(ctx, { name: "Pipeline Form", module: "Leads" });
    const fields: WebformField[] = [
      { fieldApiName: "Last_Name", label: "Last Name", required: true, hidden: false },
      { fieldApiName: "Company", label: "Company", required: true, hidden: false },
      { fieldApiName: "Email", label: "Email", required: false, hidden: false },
      {
        fieldApiName: "Description",
        label: "Description",
        required: false,
        hidden: true,
        defaultValue: "Web Ingestion",
      },
    ];
    await service.updateDraft(ctx, form.id, {
      fields,
      settings: {
        buttonLabel: "Submit Now",
        ownerKind: "user",
        ownerRef: "",
        notifyOwner: false,
        challenge: true,
        restrictLocations: true,
        captureAttribution: true,
        approval: "none",
        doubleOptIn: false,
        acknowledgement: { kind: "message", text: "We will contact you shortly." },
      },
    });
    await service.addLocation(ctx, form.id, {
      origin: "https://trusted-site.com",
      label: "Trusted site",
    });

    const pub = await service.publish(ctx, form.id);
    const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
    const versionId = pub.publishedVersion?.id ?? "";

    // Helper to generate a valid token
    const makeToken = (issuedAt = Date.now() - 5000, challengeHash?: string) =>
      createRenderToken({
        orgId: ctx.orgId,
        formId: form.id,
        versionId,
        issuedAt,
        challengeHash,
      });

    // 1. Rejected location: foreign origin with restrictLocations: true
    const locResult = await submitWebform({
      publicKey,
      data: { _token: makeToken(), Last_Name: "Smith", Company: "Acme" },
      origin: "https://evil-site.com",
      ip: "10.0.0.2",
    });
    expect(locResult.outcome).toBe("rejected_location");

    // 1b. Rejected location: foreign origin with fake hosted referer
    const fakeHostedResult = await submitWebform({
      publicKey,
      data: { _token: makeToken(), Last_Name: "Smith", Company: "Acme" },
      origin: "https://evil-site.com",
      referer: "http://127.0.0.1:3000/f/testkey",
      isHostedRoute: true,
      appOrigin: "http://127.0.0.1:3000",
      ip: "10.0.0.2",
    });
    expect(fakeHostedResult.outcome).toBe("rejected_location");

    // 1c. Rejected location: fake hosted referer on evil domain without origin
    const evilRefererResult = await submitWebform({
      publicKey,
      data: { _token: makeToken(), Last_Name: "Smith", Company: "Acme" },
      referer: "https://evil-site.com/f/testkey",
      isHostedRoute: true,
      appOrigin: "http://127.0.0.1:3000",
      ip: "10.0.0.2",
    });
    expect(evilRefererResult.outcome).toBe("rejected_location");

    // 2. Spam: Honeypot filled -> returns normal success acknowledgement, no record created
    const hpResult = await submitWebform({
      publicKey,
      data: { _token: makeToken(), _hp: "bot-payload", Last_Name: "Bot", Company: "BotInc" },
      origin: "https://trusted-site.com",
      ip: "10.0.0.3",
    });
    expect(hpResult.outcome).toBe("spam");
    expect(
      hpResult.acknowledgement?.kind === "message" ? hpResult.acknowledgement.text : null,
    ).toBe("We will contact you shortly.");
    expect(hpResult.recordId).toBeUndefined();

    // 3. Spam: Token too young (< 2 seconds) -> returns normal success acknowledgement
    const youngToken = makeToken(Date.now() - 500); // 500ms old
    const youngResult = await submitWebform({
      publicKey,
      data: { _token: youngToken, _hp: "", Last_Name: "TooFast", Company: "SpeedInc" },
      origin: "https://trusted-site.com",
      ip: "10.0.0.4",
    });
    expect(youngResult.outcome).toBe("spam");
    expect(
      youngResult.acknowledgement?.kind === "message" ? youngResult.acknowledgement.text : null,
    ).toBe("We will contact you shortly.");

    // 4. Spam: Token too old (> 2 hours) -> returns normal success acknowledgement
    const oldToken = makeToken(Date.now() - 3 * 3600 * 1000); // 3 hours old
    const oldResult = await submitWebform({
      publicKey,
      data: { _token: oldToken, _hp: "", Last_Name: "TooOld", Company: "AncientInc" },
      origin: "https://trusted-site.com",
      ip: "10.0.0.5",
    });
    expect(oldResult.outcome).toBe("spam");

    // 5. Spam: Wrong challenge answer when challenge is enabled
    const ch = generateChallenge();
    const chToken = makeToken(Date.now() - 5000, ch.challengeHash);
    const wrongChResult = await submitWebform({
      publicKey,
      data: {
        _token: chToken,
        _challenge: "WRONG",
        _hp: "",
        Last_Name: "WrongCode",
        Company: "CodeInc",
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.6",
    });
    expect(wrongChResult.outcome).toBe("spam");

    // 6. Invalid: Missing required field
    const invalidResult = await submitWebform({
      publicKey,
      data: {
        _token: chToken,
        _challenge: ch.code,
        _hp: "",
        Company: "Acme", // missing Last_Name
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.7",
    });
    expect(invalidResult.outcome).toBe("invalid");
    expect(invalidResult.errors?.Last_Name).toBeDefined();

    // 7. Invalid: Unexpected extra key not in version or attribution
    const extraKeyResult = await submitWebform({
      publicKey,
      data: {
        _token: chToken,
        _challenge: ch.code,
        _hp: "",
        Last_Name: "Valid",
        Company: "Acme",
        maliciousField: "injection",
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.8",
    });
    expect(extraKeyResult.outcome).toBe("invalid");
    expect(extraKeyResult.errors?.maliciousField).toBeDefined();

    // 8. Accepted submission with correct challenge, attribution, and server default for hidden field
    const acceptedResult = await submitWebform({
      publicKey,
      data: {
        _token: chToken,
        _challenge: ch.code,
        _hp: "",
        Last_Name: "Taylor",
        Company: "Taylor Co",
        Email: "taylor@example.com",
        utm_source: "google",
        utm_medium: "cpc",
        Description: "TamperedValue", // Hidden field: client value should be ignored
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.9",
    });
    expect(acceptedResult.outcome).toBe("accepted");
    expect(acceptedResult.recordId).toBeDefined();

    // Verify record has server-default for hidden field and correct values
    const records = createFixtureRecordService(ctx);
    const rec = await records.get("Leads", acceptedResult.recordId ?? "");
    expect(rec.fields.Last_Name).toBe("Taylor");
    expect(rec.fields.Company).toBe("Taylor Co");
    expect(rec.fields.Email).toBe("taylor@example.com");
    expect(rec.fields.Description).toBe("Web Ingestion"); // server default!

    // 9. Duplicate: submitting same unique Email results in duplicate_pending_approval
    const ch2 = generateChallenge();
    const chToken2 = makeToken(Date.now() - 5000, ch2.challengeHash);
    const dupResult = await submitWebform({
      publicKey,
      data: {
        _token: chToken2,
        _challenge: ch2.code,
        _hp: "",
        Last_Name: "Taylor Again",
        Company: "Taylor Co 2",
        Email: "taylor@example.com", // existing email!
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.10",
    });
    expect(dupResult.outcome).toBe("duplicate_pending_approval");
    // Normal acknowledgement returned — duplicate presence never disclosed (§3.7)
    expect(
      dupResult.acknowledgement?.kind === "message" ? dupResult.acknowledgement.text : null,
    ).toBe("We will contact you shortly.");
    expect(dupResult.recordId).toBeUndefined();

    // 9b. A solved challenge token is single-use: replaying it is spam
    const replay = await submitWebform({
      publicKey,
      data: {
        _token: chToken2,
        _challenge: ch2.code,
        _hp: "",
        Last_Name: "Replay",
        Company: "Replay Co",
      },
      origin: "https://trusted-site.com",
      ip: "10.0.0.11",
    });
    expect(replay.outcome).toBe("spam");

    // 10. Rate limiting: exceeding 5 submissions per minute from same client
    const ipForRateLimit = "10.0.0.99";
    for (let i = 0; i < 5; i++) {
      const chN = generateChallenge();
      const tokN = makeToken(Date.now() - 5000, chN.challengeHash);
      await submitWebform({
        publicKey,
        data: {
          _token: tokN,
          _challenge: chN.code,
          _hp: "",
          Last_Name: `Rate${i}`,
          Company: "Acme",
        },
        origin: "https://trusted-site.com",
        ip: ipForRateLimit,
      });
    }

    // 6th submission hits rate limit!
    const ch6 = generateChallenge();
    const tok6 = makeToken(Date.now() - 5000, ch6.challengeHash);
    const rlResult = await submitWebform({
      publicKey,
      data: {
        _token: tok6,
        _challenge: ch6.code,
        _hp: "",
        Last_Name: "Rate6",
        Company: "Acme",
      },
      origin: "https://trusted-site.com",
      ip: ipForRateLimit,
    });
    expect(rlResult.outcome).toBe("rate_limited");
  });

  it("handles typed field validation on public submission, recording invalid outcome and stats", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();
    const db = getDb();

    // 1. Create a Cases webform with custom layout
    const form = await service.createForm(ctx, {
      name: "Support Request",
      module: "Cases",
      layout: "Support Layout",
    });

    expect(form.draftVersion?.settings.layout).toBe("Support Layout");

    // 2. Add fields: Case_Origin (picklist), Priority (picklist), Status (picklist), Subject (text)
    const customFields: WebformField[] = [
      { fieldApiName: "Subject", label: "Subject", required: true, hidden: false },
      {
        fieldApiName: "Case_Origin",
        label: "Origin",
        required: true,
        hidden: true,
        defaultValue: "Web",
      },
      { fieldApiName: "Status", label: "Status", required: true, hidden: false },
    ];

    await service.updateDraft(ctx, form.id, {
      fields: customFields,
      settings: {
        buttonLabel: "Submit Case",
        ownerKind: "user",
        ownerRef: ctx.userId,
        notifyOwner: false,
        acknowledgement: { kind: "message", text: "Ticket opened." },
        challenge: false,
        restrictLocations: false,
        captureAttribution: false,
        approval: "none",
        doubleOptIn: false,
        layout: "Support Layout",
      },
    });

    // 3. Publishing should work because hidden required field Case_Origin has default value
    const published = await service.publish(ctx, form.id);
    expect(published.publishedVersion?.settings.layout).toBe("Support Layout");

    // Get public key
    const [keyRow] = await db
      .select()
      .from(schema.publicEndpointKeys)
      .where(
        and(
          eq(schema.publicEndpointKeys.organizationId, ctx.orgId),
          eq(schema.publicEndpointKeys.kind, "webform"),
          eq(schema.publicEndpointKeys.targetId, form.id),
        ),
      );
    expect(keyRow).toBeDefined();

    const versionId = published.publishedVersion?.id;
    expect(versionId).toBeDefined();
    if (!versionId) throw new Error("Expected versionId");

    // 4. Submit invalid picklist value for Status (Status only allows "New", "Closed", "On Hold", "Escalated")
    // Use submitWebform with public key:
    // To get the actual raw key, let's regenerate a key to get raw publicKey
    const regenerated = await service.regeneratePublicKey(ctx, form.id);
    const publicKey = regenerated.publicKey;

    const tokenForSubmission = createRenderToken({
      orgId: ctx.orgId,
      formId: form.id,
      versionId,
      issuedAt: Date.now() - 5000,
    });

    const invalidResult = await submitWebform({
      publicKey,
      data: {
        _token: tokenForSubmission,
        _hp: "",
        Subject: "Need help",
        Status: "InvalidStatusChoice123",
      },
      origin: "https://example.com",
      ip: "192.168.1.1",
    });

    expect(invalidResult.outcome).toBe("invalid");
    expect(invalidResult.errors).toBeDefined();
    expect(invalidResult.errors?.Status).toBeDefined();

    // 5. Verify stats updated for invalid
    const [stats] = await db
      .select()
      .from(schema.webformDailyStats)
      .where(
        and(
          eq(schema.webformDailyStats.organizationId, ctx.orgId),
          eq(schema.webformDailyStats.formId, form.id),
        ),
      );
    expect(stats?.invalid).toBeGreaterThanOrEqual(1);

    // 6. Submitting valid picklist value succeeds
    const validToken = createRenderToken({
      orgId: ctx.orgId,
      formId: form.id,
      versionId,
      issuedAt: Date.now() - 5000,
    });

    const validResult = await submitWebform({
      publicKey,
      data: {
        _token: validToken,
        _hp: "",
        Subject: "Valid help request",
        Status: "New",
      },
      origin: "https://example.com",
      ip: "192.168.1.1",
    });

    expect(validResult.outcome).toBe("accepted");
    expect(validResult.recordId).toBeDefined();
  });

  it("rejects hidden required fields missing default value in draft update", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();

    const form = await service.createForm(ctx, {
      name: "Lead Form",
      module: "Leads",
    });

    // Try to update draft with hidden required field without default
    await expect(
      service.updateDraft(ctx, form.id, {
        fields: [
          {
            fieldApiName: "Last_Name",
            label: "Last Name",
            required: true,
            hidden: true,
            defaultValue: "",
          },
        ],
      }),
    ).rejects.toThrow(/Hidden required field .* must have a default value/);
  });

  it("reads visitor numbers in the organization notation and clocks in its zone", async () => {
    const { ctx } = await createTestOrganization();
    await setOrganizationTimeZone(ctx, { timeZone: "America/New_York" });
    const service = createWebformService();
    const form = await service.createForm(ctx, { name: "Budget", module: "Leads" });
    const fields: WebformField[] = [
      { fieldApiName: "Last_Name", label: "Surname", required: true, hidden: false },
      { fieldApiName: "Company", label: "Company", required: true, hidden: false },
      { fieldApiName: "Annual_Revenue", label: "Revenue", required: false, hidden: false },
    ];
    await service.updateDraft(ctx, form.id, { fields });
    const published = await service.publish(ctx, form.id);
    const versionId = published.publishedVersion?.id;
    if (!versionId) throw new Error("Expected versionId");
    const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
    const submit = (Annual_Revenue: string, now?: Date) =>
      submitWebform({
        publicKey,
        data: {
          _token: createRenderToken({
            orgId: ctx.orgId,
            formId: form.id,
            versionId,
            issuedAt: (now?.getTime() ?? Date.now()) - 5000,
          }),
          _hp: "",
          Last_Name: `Visitor ${Annual_Revenue}`,
          Company: "Example",
          Annual_Revenue,
        },
        origin: "https://example.com",
        ip: "192.168.1.9",
        ...(now ? { now } : {}),
      });
    for (const malformed of ["1.23.4", "abc"]) {
      const result = await submit(malformed);
      expect(result.outcome).toBe("invalid");
      expect(result.errors?.Annual_Revenue).toBeDefined();
    }
    for (const [typed, stored] of [
      ["2.500", 2500],
      ["2.500,50", 2500.5],
      ["12.5", 12.5],
    ] as const) {
      const result = await submit(typed);
      expect(result.outcome).toBe("accepted");
      const record = await createFixtureRecordService(ctx).get("Leads", result.recordId ?? "");
      expect(record.fields.Annual_Revenue).toBe(stored);
    }
    // 03:30 UTC is still the evening before in New York.
    await submit("5", new Date("2026-06-02T03:30:00Z"));
    const days = await getDb()
      .select({ day: schema.webformDailyStats.day })
      .from(schema.webformDailyStats)
      .where(eq(schema.webformDailyStats.formId, form.id));
    expect(days.map((row) => row.day)).toContain("2026-06-01");
    expect(days.map((row) => row.day)).not.toContain("2026-06-02");
  });

  it("chooses the automatic answer by the day in the zone of the organization", async () => {
    // [zone, moment, the day there]: half past midnight in Istanbul, and an evening further west.
    for (const [timeZone, now, today, other] of [
      ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11", "2026-11-10"],
      ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10", "2026-11-11"],
    ] as const) {
      const { ctx } = await createTestOrganization();
      await setOrganizationTimeZone(ctx, { timeZone });
      const service = createWebformService();
      const form = await service.createForm(ctx, { name: "Day", module: "Leads" });
      await service.updateDraft(ctx, form.id, {
        fields: (["Last_Name", "Company", "Email"] as const).map((fieldApiName) => ({
          ...{ fieldApiName, label: fieldApiName, required: true, hidden: false },
        })),
      });
      const versionId = (await service.publish(ctx, form.id)).publishedVersion?.id ?? "";
      const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
      const rules: string[] = [];
      for (const value of [other, today])
        rules.push(
          (
            await service.createAutoResponseRule(ctx, {
              ...{ module: "Leads", name: value },
              criteria: {
                kind: "criteria",
                criteria: { field: "Created_Time", comparator: "equal", value },
              },
            })
          ).id,
        );
      const queued: unknown[] = [];
      const queue = {
        enqueue: async (_scope: unknown, job: { payload: { ruleId?: string } }) =>
          void queued.push(job.payload.ruleId),
      } as never;
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
      try {
        const issuedAt = Date.now() - 5000;
        const result = await submitWebform({
          publicKey,
          data: {
            _token: createRenderToken({ orgId: ctx.orgId, formId: form.id, versionId, issuedAt }),
            ...{ _hp: "", Last_Name: "Night", Company: "Example", Email: "night@example.test" },
          },
          ...{ origin: "https://example.com", ip: "192.168.1.10", now: new Date(now), queue },
        });
        expect(result.outcome).toBe("accepted");
      } finally {
        vi.useRealTimers();
      }
      expect(queued, timeZone).toEqual([rules[1]]);
    }
  });

  it("asks for and stores the fields an organization added, until they are deleted", async () => {
    const { ctx } = await createTestOrganization();
    await setOrganizationTimeZone(ctx, { timeZone: "Europe/Istanbul" });
    await addTestFields(ctx, "Leads");
    const service = createWebformService();
    const eligible = await service.getEligibleFields(ctx, "Leads");
    const own = everyField.filter((field) => eligible.some((e) => e.apiName === field.apiName));
    // Links to records and people, files and values given by the system are not for visitors.
    expect(everyField.filter((field) => !own.includes(field)).map((f) => f.apiName)).toEqual([
      "Product",
      "Partners",
      "Photos",
      "Papers",
      "Engineer",
      "Number",
      "Total",
    ]);
    const form = await service.createForm(ctx, { name: "Every field", module: "Leads" });
    const field = (fieldApiName: string, extra = {}): WebformField => ({
      fieldApiName,
      label: fieldApiName,
      required: false,
      hidden: false,
      ...extra,
    });
    const hidden = { Checked: "true", Choices: "z", Ratio: "2.5" };
    await service.updateDraft(ctx, form.id, {
      fields: [
        field("Last_Name", { required: true }),
        field("Company", { required: true }),
        ...own.map(({ apiName }) =>
          field(
            apiName,
            apiName in hidden
              ? { hidden: true, defaultValue: hidden[apiName as keyof typeof hidden] }
              : {},
          ),
        ),
      ],
    });
    const published = await service.publish(ctx, form.id);
    const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
    const submit = (data: Record<string, unknown>) =>
      submitWebform({
        publicKey,
        data: {
          _token: createRenderToken({
            orgId: ctx.orgId,
            formId: form.id,
            versionId: published.publishedVersion?.id ?? "",
            issuedAt: Date.now() - 5000,
          }),
          _hp: "",
          Last_Name: "Visitor",
          Company: "Example",
          ...data,
        },
        origin: "https://example.com",
        ip: "192.168.1.19",
      });
    expect((await submit({ Choice: "nope", Serial: "1,5" })).errors).toMatchObject({
      Choice: expect.anything(),
      Serial: expect.anything(),
    });
    const result = await submit({
      Note: "N-1",
      Share: "12,5",
      Cost: "1.250,75",
      Serial: "9007199254740993",
      Day: "2026-03-01",
      Moment: "2026-03-01T01:30",
      Choice: "b",
    });
    expect(result).toMatchObject({ outcome: "accepted" });
    const { fields } = await createFixtureRecordService(ctx).get("Leads", result.recordId ?? "");
    expect(fields).toMatchObject({
      Note: "N-1",
      Share: 12.5,
      Cost: 1250.75,
      Serial: "9007199254740993",
      Day: "2026-03-01",
      Moment: "2026-02-28T22:30:00.000Z",
      Choice: "b",
      Choices: ["z"],
      Checked: true,
      Ratio: 2.5,
    });
    await retireTestField(ctx, "Leads", "Memo");
    expect(await submit({ Memo: "late" })).toMatchObject({ outcome: "accepted" });
  });

  it("names no field to a visitor that the form does not hold", async () => {
    const { ctx } = await createTestOrganization();
    const service = createWebformService();
    const form = await service.createForm(ctx, { name: "Narrow", module: "Leads" });
    const field = (fieldApiName: string): WebformField => ({
      ...{ fieldApiName, label: fieldApiName, required: true, hidden: false },
    });
    await service.updateDraft(ctx, form.id, { fields: [field("Last_Name"), field("Company")] });
    const { publishedVersion } = await service.publish(ctx, form.id);
    const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
    // Asked for since the form was published.
    await addTestFields(ctx, "Leads", [
      {
        ...{ ...fieldBase, massUpdate: false, required: true, maxLength: 20 },
        ...{ apiName: "Secret_Grade", label: "Secret", dataType: "text" },
      },
    ]);
    const result = await submitWebform({
      ...{ publicKey, origin: "https://example.com", ip: "192.168.1.20" },
      data: {
        _token: createRenderToken({
          ...{ orgId: ctx.orgId, formId: form.id, versionId: publishedVersion?.id ?? "" },
          issuedAt: Date.now() - 5000,
        }),
        ...{ _hp: "", Last_Name: "Visitor", Company: "Example" },
      },
    });
    expect(result).toMatchObject({
      outcome: "invalid",
      issues: [{ code: "unseen", field: "form" }],
    });
    expect(Object.keys(result.errors ?? {})).toEqual(["form"]);
    expect(JSON.stringify(result)).not.toContain("Secret");
  });

  it.each(["none", "all"] as const)(
    "refuses a pair of lists that do not go together, with approval %s",
    async (approval) => {
      const { ctx } = await createTestOrganization();
      await mapTestFields(ctx, "Contacts", ["Salutation", "Lead_Source"], {
        "Mr.": ["Cold Call"],
        "Mrs.": ["Partner"],
      });
      const service = createWebformService();
      const form = await service.createForm(ctx, { name: "Pairs", module: "Contacts" });
      const field = (fieldApiName: string, extra = {}): WebformField => ({
        fieldApiName,
        label: fieldApiName,
        required: false,
        hidden: false,
        ...extra,
      });
      const publish = async (salutation: Partial<WebformField>, source: Partial<WebformField>) => {
        await service.updateDraft(ctx, form.id, {
          fields: [
            field("Last_Name", { required: true }),
            field("Salutation", salutation),
            field("Lead_Source", source),
          ],
          settings: { ...webformSettingsSchema.parse({}), ownerRef: ctx.userId, approval },
        });
        const published = await service.publish(ctx, form.id);
        const { publicKey } = await service.regeneratePublicKey(ctx, form.id);
        return (data: Record<string, unknown>) =>
          submitWebform({
            publicKey,
            data: {
              _token: createRenderToken({
                orgId: ctx.orgId,
                formId: form.id,
                versionId: published.publishedVersion?.id ?? "",
                issuedAt: Date.now() - 5000,
              }),
              _hp: "",
              Last_Name: "Visitor",
              ...data,
            },
            origin: "https://example.com",
            ip: "192.168.1.75",
          });
      };
      const taken = approval === "all" ? "pending_approval" : "accepted";

      const both = await publish({}, {});
      const wrong = await both({ Salutation: "Mr.", Lead_Source: "Partner" });
      expect(wrong).toMatchObject({
        outcome: "invalid",
        errors: { Lead_Source: [expect.any(String)] },
      });
      expect((await both({ Salutation: "Mr.", Lead_Source: "Cold Call" })).outcome).toBe(taken);

      // The parent is the form's own, so the visitor's page never offered this one.
      const hiddenParent = await publish({ hidden: true, defaultValue: "Mrs." }, {});
      expect((await hiddenParent({ Lead_Source: "Cold Call" })).outcome).toBe("invalid");

      // A default the visitor cannot see gives way instead of blocking them.
      const hiddenChild = await publish({}, { hidden: true, defaultValue: "Partner" });
      const accepted = await hiddenChild({ Salutation: "Mr." });
      expect(accepted.outcome).toBe(taken);
      if (accepted.recordId) {
        const { fields } = await createFixtureRecordService(ctx).get("Contacts", accepted.recordId);
        expect(fields).toMatchObject({ Salutation: "Mr." });
        expect(fields.Lead_Source ?? null).toBeNull();
      }
    },
  );
});

describe("webforms for additional modules", () => {
  it.each([
    { module: "Vendors", title: "Vendor_Name" },
    { module: "made", title: "Name" },
  ] as const)(
    "accepts and attributes a public submission to $module",
    async ({ module, title }) => {
      const { ctx } = await createTestOrganization();
      const other = (await createTestOrganization()).ctx;
      const forms = createWebformService();
      const made = new MadeModuleService(ctx, {
        steps: madeStepsInDatabase,
        builtInNames: new Map(),
      });
      const apiName =
        module === "made"
          ? (await made.create({ singular: "Machine", plural: "Machines", profileIds: [] })).apiName
          : module;
      if (!isWebformModule(apiName)) throw new Error("Expected an eligible module.");

      if (module === "made") {
        await expect(
          forms.createForm(other, { name: "Foreign intake", module: apiName }),
        ).rejects.toBeInstanceOf(NotFoundError);
        await expect(forms.getEligibleFields(other, apiName)).rejects.toBeInstanceOf(NotFoundError);
        await addTestFields(ctx, apiName, [
          {
            ...fieldBase,
            apiName: "Serial_Code",
            label: "Serial code",
            dataType: "text",
            unique: true,
          },
          { ...fieldBase, apiName: "Reply_Address", label: "Reply address", dataType: "email" },
          {
            ...fieldBase,
            apiName: "Series",
            label: "Series",
            dataType: "picklist",
            picklist: [{ displayValue: "Series A", storedValue: "a" }],
          },
        ]);
        const options = await forms.listModules(ctx);
        expect(options.map(({ apiName }) => apiName)).toEqual([
          "Leads",
          "Contacts",
          "Vendors",
          "Cases",
          apiName,
        ]);
        expect(options.at(-1)).toMatchObject({ label: "Machines", hasEmail: true });
      }
      const form = await forms.createForm(ctx, { name: "Intake", module: apiName });
      await expect(forms.getForm(other, form.id)).rejects.toBeInstanceOf(NotFoundError);
      const field = (fieldApiName: string): WebformField => ({
        fieldApiName,
        label: fieldApiName,
        required: true,
        hidden: false,
      });
      const extraFields =
        module === "made"
          ? [field("Serial_Code"), field("Reply_Address"), field("Series")]
          : [field("Email")];
      await forms.updateDraft(ctx, form.id, { fields: [field(title), ...extraFields] });
      const published = await forms.publish(ctx, form.id);
      const { publicKey } = await forms.getForm(ctx, form.id);
      const versionId = published.publishedVersion?.id;
      if (!publicKey || !versionId) throw new Error("Expected a published form and its key.");
      const send = (values: Record<string, string>) =>
        submitWebform({
          publicKey,
          ip: "192.0.2.40",
          origin: "https://example.test",
          data: {
            _token: createRenderToken({
              orgId: ctx.orgId,
              formId: form.id,
              versionId,
              issuedAt: Date.now() - 5000,
            }),
            _hp: "",
            ...values,
          },
        });

      const values: Record<string, string> =
        module === "made"
          ? { Serial_Code: "S-10", Reply_Address: "intake@example.test", Series: "a" }
          : { Email: "intake@example.test" };
      expect((await send({ ...values, [title]: "" })).outcome).toBe("invalid");
      if (module === "made")
        expect(
          (await send({ ...values, [title]: "Invalid choice", Series: "unknown" })).outcome,
        ).toBe("invalid");
      const accepted = await send({ ...values, [title]: "New request", utm_source: "campaign" });
      expect(accepted.outcome).toBe("accepted");
      if (!accepted.recordId) throw new Error("Expected a record.");
      const record = await createFixtureRecordService(ctx).get(apiName, accepted.recordId);
      expect(record.fields).toMatchObject({ [title]: "New request", ...values });
      expect(recordOwner(record)).toBe(ctx.userId);
      expect(await forms.getRecordWebformUsage(ctx, apiName, record.id)).toMatchObject([
        { formId: form.id, outcome: "accepted" },
      ]);
      expect(await createAdsService().getRecordAttributions(ctx, apiName, record.id)).toMatchObject(
        [{ recordModule: apiName, utmSource: "campaign" }],
      );

      if (module === "made") {
        expect((await send({ ...values, [title]: "Duplicate request" })).outcome).toBe(
          "duplicate_pending_approval",
        );
        await made.arrange([{ apiName, visible: false }]);
        expect(await forms.listModules(ctx)).not.toContainEqual(
          expect.objectContaining({ apiName }),
        );
        expect(await forms.getForm(ctx, form.id)).toMatchObject({ moduleStatus: "disabled" });
        expect(await resolvePublicForm(publicKey)).toBeNull();
        expect(await send({ ...values, [title]: "Stopped" })).toMatchObject({
          outcome: "unavailable",
        });
        await made.delete(apiName);
        expect(await forms.getForm(ctx, form.id)).toMatchObject({
          moduleStatus: "missing",
          status: "inactive",
        });
        expect(await send({ ...values, [title]: "Deleted" })).toMatchObject({
          outcome: "unavailable",
        });
      }
    },
  );
});
