import { describe, expect, it } from "vitest";
import { settingChange } from "./change";

const change = (
  method: string,
  pathname: string,
  params: Record<string, string> = {},
  body: unknown = null,
  result: unknown = null,
  query: Record<string, string> = {},
) => settingChange({ method, pathname, params, query }, body, result);

describe("settingChange", () => {
  it("names a created setting from the request and its id from the answer", () => {
    expect(
      change("POST", "/crm/v9/settings/roles", {}, { name: "Sales" }, { role: { id: "r1" } }),
    ).toEqual({
      area: "roles",
      action: "created",
      module: null,
      targetId: "r1",
      targetName: "Sales",
    });
  });

  it("takes the id of a changed or deleted setting from the address", () => {
    expect(change("PATCH", "/crm/v2.1/settings/portals/users/u1", { id: "u1" })).toMatchObject({
      area: "portals",
      action: "updated",
      targetId: "u1",
    });
    expect(change("DELETE", "/crm/v9/settings/roles/r1", { roleId: "r1" })).toMatchObject({
      action: "deleted",
      targetId: "r1",
      targetName: null,
    });
  });

  it("reads named actions and treats a request below an item as a change of it", () => {
    const params = { id: "w1" };
    expect(change("POST", "/crm/v2.1/settings/webforms/w1/actions/publish", params)?.action).toBe(
      "published",
    );
    expect(change("POST", "/crm/v2.1/settings/webforms/w1/locations", params)?.action).toBe(
      "updated",
    );
    expect(change("POST", "/crm/v2.1/settings/review_processes/actions/reorder")?.action).toBe(
      "reordered",
    );
  });

  it("finds the settings below automation, where DELETE activate switches off", () => {
    const path = "/crm/v2.1/settings/automation/scoring_rules/s1";
    expect(change("PUT", path, { id: "s1" }, { name: "Steel", module: "Leads" })).toEqual({
      area: "scoring_rules",
      action: "updated",
      module: "Leads",
      targetId: "s1",
      targetName: "Steel",
    });
    expect(change("PUT", `${path}/actions/activate`, { id: "s1" })?.action).toBe("activated");
    expect(change("DELETE", `${path}/actions/activate`, { id: "s1" })?.action).toBe("deactivated");
  });

  it("carries the module of a customization", () => {
    expect(
      change(
        "POST",
        "/crm/v2.2/settings/fields",
        {},
        { fields: [{ field_label: "Region" }] },
        null,
        { module: "Leads" },
      ),
    ).toMatchObject({ area: "modules_fields", module: "Leads", targetName: "Region" });
  });

  it("ignores reads and requests that change no setting", () => {
    expect(change("GET", "/crm/v9/settings/roles")).toBeNull();
    expect(change("POST", "/crm/v2.2/settings/email_templates/preview")).toBeNull();
    expect(change("PUT", "/crm/v9/settings/custom_views/1/state", { viewId: "1" })).toBeNull();
    expect(change("POST", "/crm/v2.2/Leads", { module: "Leads" })).toBeNull();
  });

  it("notes a change of the taxes", () => {
    expect(change("PUT", "/crm/v2.2/org/taxes", {}, { taxes: [{ name: "KDV" }] })).toMatchObject({
      area: "taxes",
      action: "updated",
      targetName: null,
    });
  });
});
