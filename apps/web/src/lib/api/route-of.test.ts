import { expect, it } from "vitest";
import { routeOf } from "./route-of";

it("names the parameters of a path", () => {
  expect(routeOf("/crm/v2.2/Leads/42", { module: "Leads", recordId: "42" })).toBe(
    "/crm/v2.2/{module}/{recordId}",
  );
  expect(routeOf("/crm/v2.2/settings/variables/A%20b", { variable: "A b" })).toBe(
    "/crm/v2.2/settings/variables/{variable}",
  );
  expect(routeOf("/crm/v9/users", {})).toBe("/crm/v9/users");
  expect(routeOf("/crm/v9/%", {})).toBe("/crm/v9/%");
});
