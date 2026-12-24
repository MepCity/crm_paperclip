import { expect, it } from "vitest";
import type { OrgContext } from "../../tenancy/types";
import { dealsMetadata } from "./deals/metadata";
import { createFixtureKanbanViews } from "./kanban-views";
import { projectsMetadata } from "./projects/metadata";
import type { FixtureStore } from "./store";

const ctx: OrgContext = {
  orgId: "kanban-old",
  orgSlug: "old",
  orgName: "Old",
  userId: "ada",
  role: "member",
};

it("gives an organization older than Projects its board by status, until it has its own", () => {
  // Stored before the module came: nothing is there for Projects.
  const store = {
    kanban: new Map(),
    transact: <T>(work: () => T) => work(),
  } as unknown as Pick<FixtureStore, "kanban" | "transact">;
  const views = createFixtureKanbanViews(
    ctx,
    (module) => ({
      metadata: module === "Projects" ? projectsMetadata : dealsMetadata,
      displayNameField: "Project_Name",
    }),
    store,
  );
  const [board] = views.list("Projects");
  expect(board).toMatchObject({ categorizeBy: "Status", aggregateBy: "Budget" });
  views.update("Projects", String(board?.id), {
    name: "Ours",
    categorizeBy: "Status",
    aggregateBy: null,
    headerStyle: "mono_color",
    fields: ["Project_Name"],
  });
  expect(views.list("Projects").map(({ name }) => name)).toEqual(["Ours"]);
  expect(views.list("Accounts")).toEqual([]);
});
