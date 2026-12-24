import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import type { ListQuery, RecordInput } from "../contract";
import type { OutsideRecordFilters } from "../outside-filters";
import { createFixtureRecordService } from "./index";

describe("filters answered outside the record store", () => {
  const period = { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" };
  let now = new Date("2026-01-15T10:00:00Z");
  let ids: string[];
  let outside: { [K in keyof OutsideRecordFilters]: ReturnType<typeof vi.fn> };
  let service: ReturnType<typeof createFixtureRecordService>;
  let viewId: string;
  const ctx = {
    orgId: "",
    orgSlug: "outside",
    orgName: "Synthetic",
    userId: "user",
    role: "admin" as const,
  };
  const lead = (Last_Name: string): RecordInput => ({ Last_Name, Company: "Outside" });
  const list = async (more: Partial<ListQuery>, page = 1, perPage = 100) => {
    const { records } = await service.list("Leads", {
      viewId,
      page,
      perPage,
      filters: { field: "Company", comparator: "equal", value: "Outside" },
      sort: { field: "Last_Name", order: "asc" },
      ...more,
    });
    return records.map((record) => String(record.fields.Last_Name));
  };
  beforeEach(async () => {
    ctx.orgId = randomUUID();
    now = new Date("2026-01-15T10:00:00Z");
    outside = {
      latestEmail: vi.fn(async () => new Set([ids[0]])),
      cadences: vi.fn(async () => new Set([ids[1]])),
      emailed: vi.fn(async () => new Set([ids[0], ids[2]])),
      sentEmails: vi.fn(async () => [{ recordId: ids[2], fields: { Subject: "Offer" } }]),
    };
    service = createFixtureRecordService(ctx, {
      now: () => now,
      outside: outside as unknown as OutsideRecordFilters,
    });
    viewId = (await service.listViews("Leads")).find((view) => view.isDefault)?.id ?? "";
    ids = [];
    for (const name of ["A", "B", "C"]) ids.push((await service.create("Leads", lead(name))).id);
  });

  it("combines them with every other condition", async () => {
    const latestEmail = { status: "sent" as const, period };
    expect(await list({ systemFilters: { latestEmail } })).toEqual(["A"]);
    expect(outside.latestEmail).toHaveBeenCalledWith("Leads", latestEmail);
    expect(await list({ systemFilters: { cadences: { standing: "completed" } } })).toEqual(["B"]);
    expect(
      await list({ systemFilters: { cadences: { standing: "not_in", cadenceIds: ["one"] } } }),
    ).toEqual(["A", "C"]);
    expect(outside.cadences).toHaveBeenLastCalledWith("Leads", "in_progress", ["one"]);
    expect(
      await list({ systemFilters: { latestEmail, cadences: { standing: "in_progress" } } }),
    ).toEqual([]);
    const emails = { module: "Emails", presence: "with", criteria: [] } as const;
    expect(await list({ relatedModules: [emails] })).toEqual(["A", "C"]);
    expect(await list({ relatedModules: [{ ...emails, presence: "without" }] })).toEqual(["B"]);
    expect(
      await list({
        relatedModules: [
          { ...emails, criteria: [{ field: "Subject", comparator: "equal", value: "offer" }] },
        ],
      }),
    ).toEqual(["C"]);
  });

  it("asks once for the pages of a list and again later", async () => {
    const relatedModules = [{ module: "Emails", presence: "with", criteria: [] }] as const;
    expect(await list({ relatedModules }, 1, 10)).toEqual(["A", "C"]);
    await service.count("Leads", { viewId, relatedModules });
    expect(outside.emailed).toHaveBeenCalledTimes(1);
    now = new Date(now.getTime() + 6_000);
    outside.emailed.mockResolvedValue(new Set([ids[1]]));
    expect(await list({ relatedModules })).toEqual(["B"]);
  });

  it("refuses them for other modules, for wrong values and without a source", async () => {
    const latestEmail = { status: "sent" as const, period };
    const invalid = { code: "validation" };
    await expect(
      service.count("Cases", { viewId, systemFilters: { latestEmail } }),
    ).rejects.toMatchObject(invalid);
    await expect(
      service.count("Vendors", {
        viewId: (await service.listViews("Vendors"))[0]?.id ?? "",
        relatedModules: [{ module: "Emails", presence: "with", criteria: [] }],
      }),
    ).rejects.toMatchObject(invalid);
    for (const systemFilters of [
      { latestEmail: { status: "opened", period } },
      { latestEmail: { status: "sent" } },
      { cadences: { standing: "active" } },
      { cadences: { standing: "completed", cadenceIds: "one" } },
    ])
      await expect(list({ systemFilters } as never)).rejects.toMatchObject(invalid);
    service = createFixtureRecordService(ctx);
    await expect(list({ systemFilters: { latestEmail } })).rejects.toMatchObject(invalid);
    expect(await list({})).toEqual(["A", "B", "C"]);
  });

  it("keeps conditions on related records in a saved view", async () => {
    await service.create("Notes", {
      Parent_Id: { module: "Leads", id: ids[1] ?? "" },
      Note_Content: "x",
    });
    const input = {
      name: "Not mailed",
      columns: ["Last_Name"],
      criteria: { field: "Company", comparator: "equal", value: "Outside" },
      sort: null,
      sharing: { access: "everyone", userIds: [], roleIds: [] },
    } as const;
    const related = [
      { module: "Emails", presence: "without", criteria: [] },
      { module: "Notes", presence: "with", criteria: [] },
    ] as const;
    const view = await service.createView("Leads", { ...input, relatedModules: related });
    expect(view.relatedModules).toEqual(related);
    viewId = view.id;
    expect(await list({})).toEqual(["B"]);
    expect(await service.count("Leads", { viewId })).toBe(1);
    // Not mentioned: they stay. An empty list takes them away.
    await service.updateView("Leads", view.id, { ...input, name: "Renamed" });
    expect(await list({})).toEqual(["B"]);
    await service.updateView("Leads", view.id, { ...input, relatedModules: [] });
    expect((await service.getView("Leads", view.id)).relatedModules).toBeUndefined();
    expect(await list({})).toEqual(["A", "B", "C"]);
    await expect(
      service.updateView("Leads", view.id, {
        ...input,
        relatedModules: [
          {
            module: "Notes",
            presence: "with",
            criteria: [{ field: "Nope", comparator: "equal", value: "x" }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("keeps the conditions from people who may not see the field they name", async () => {
    await service.create("Notes", {
      Parent_Id: { module: "Leads", id: ids[1] ?? "" },
      Note_Title: "Salary",
      Note_Content: "x",
    });
    const input = {
      name: "Salary notes",
      columns: ["Last_Name"],
      criteria: null,
      relatedModules: [
        {
          module: "Notes",
          presence: "with",
          criteria: [{ field: "Note_Title", comparator: "equal", value: "Salary" }],
        },
      ],
      sort: null,
      sharing: { access: "everyone", userIds: [], roleIds: [] },
    } as const;
    const view = await service.createView("Leads", input);
    const snapshot = buildAccessSnapshot({
      orgId: ctx.orgId,
      userId: "colleague",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [{ module: "Notes", field: "Note_Title", access: "hidden" }],
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "colleague", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [
        { module: "Leads", level: "public_read_write_delete" },
        { module: "Notes", level: "public_read_write_delete" },
      ],
      rules: [],
    });
    const colleague = createFixtureRecordService(
      { ...ctx, userId: "colleague" },
      { access: async () => snapshot, now: () => now },
    );
    const seen = await colleague.getView("Leads", view.id);
    expect(seen).toMatchObject({ criteriaHidden: true });
    expect(seen.relatedModules).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain("Note_Title");
    // It goes on filtering, but nobody can ask by a field that is hidden from them.
    expect(await colleague.count("Leads", { viewId: view.id })).toBe(1);
    await expect(
      colleague.count("Leads", { viewId: view.id, relatedModules: input.relatedModules }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
    await expect(colleague.createView("Leads", { ...input, name: "My own" })).rejects.toMatchObject(
      { code: "field_forbidden" },
    );
  });

  it("does not tell what a view asks of a module that is closed to its viewer", async () => {
    const input = {
      name: "Large deals",
      columns: ["Last_Name"],
      criteria: null,
      relatedModules: [
        {
          module: "Deals",
          presence: "without",
          criteria: [{ field: "Amount", comparator: "greater_than", value: 750_000 }],
        },
      ],
      sort: null,
      sharing: { access: "everyone", userIds: [], roleIds: [] },
    } as const;
    const { id } = await service.createView("Contacts", input);
    const permissions = structuredClone(standardPermissions());
    permissions.modules.Deals.view = false;
    const snapshot = buildAccessSnapshot({
      orgId: ctx.orgId,
      userId: "colleague",
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: [],
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "colleague", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [{ module: "Contacts", level: "public_read_write_delete" }],
      rules: [],
    });
    const colleague = createFixtureRecordService(
      { ...ctx, userId: "colleague" },
      { access: async () => snapshot, now: () => now },
    );
    const seen = await colleague.getView("Contacts", id);
    expect(seen).toMatchObject({ criteriaHidden: true });
    expect(JSON.stringify(seen)).not.toContain("750000");
    await expect(
      colleague.createView("Contacts", { ...input, name: "My own" }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
    for (const [parent, module] of [
      ["Contacts", "Tasks"],
      ["Contacts", "Meetings"],
      ["Contacts", "Notes"],
      ["Contacts", "Emails"],
      ["Contacts", "Invited_Meetings"],
      ["Leads", "Appointments"],
      ["Sales_Orders", "Invoices"],
    ] as const) {
      const view = await colleague.createView(parent, {
        ...{ ...input, name: `${parent} with ${module}`, columns: ["Owner"] },
        relatedModules: [{ module, presence: "with", criteria: [] }],
      });
      expect(view.relatedModules, module).toHaveLength(1);
    }
  });
});
