import { describe, expect, it } from "vitest";
import {
  CRM_ORG_PATH_PREFIX,
  moduleCreatePath,
  moduleDraftsPath,
  moduleImportPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordEditPath,
  moduleRecordPath,
  moduleTabPath,
  moduleTagsPath,
  orgBasePath,
  withSearchParams,
} from "./crm-paths";

describe("crm-paths", () => {
  it("builds org and module tab paths from the shared prefix", () => {
    expect(CRM_ORG_PATH_PREFIX).toBe("/crm");
    expect(orgBasePath("acme")).toBe("/crm/acme");
    expect(moduleTabPath("acme", "Leads", "list")).toBe("/crm/acme/tab/Leads/list");
    expect(moduleListDefaultPath("acme", "Leads")).toBe("/crm/acme/tab/Leads/list");
    expect(moduleListCustomPath("acme", "Leads", "converted-leads")).toBe(
      "/crm/acme/tab/Leads/custom-view/converted-leads/list",
    );
    expect(moduleRecordPath("acme", "Leads", "lead-1")).toBe("/crm/acme/tab/Leads/lead-1");
    expect(moduleRecordEditPath("acme", "Leads", "lead-1")).toBe("/crm/acme/tab/Leads/lead-1/edit");
    expect(moduleCreatePath("acme", "Leads")).toBe("/crm/acme/tab/Leads/create");
    expect(moduleTagsPath("acme", "Events")).toBe("/crm/acme/tab/Meetings/tags");
    expect(moduleRecordPath("acme", "Events", "m-1")).toBe("/crm/acme/tab/Meetings/m-1");
    expect(moduleTagsPath("acme", "Leads")).toBe("/crm/acme/tab/Leads/tags");
    expect(moduleDraftsPath("acme", "Leads")).toBe("/crm/acme/tab/Leads/drafts");
  });

  it("appends search parameters when present", () => {
    const params = new URLSearchParams({ page: "2", per_page: "10" });
    expect(withSearchParams("/crm/acme/tab/Leads/list", params)).toBe(
      "/crm/acme/tab/Leads/list?page=2&per_page=10",
    );
    expect(withSearchParams("/crm/acme/tab/Leads/list", new URLSearchParams())).toBe(
      "/crm/acme/tab/Leads/list",
    );
  });
});

it.each(["Tasks", "Events", "Calls"])("uses the screen tab for %s imports", (module) => {
  expect(moduleImportPath("sample-org", module)).toBe(
    `/crm/sample-org/tab/${module === "Events" ? "Meetings" : module}/import`,
  );
});
