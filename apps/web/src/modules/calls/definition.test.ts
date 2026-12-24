import { expect, test } from "vitest";
import { moduleScreens, resolveModuleScreen } from "../registry";
import { callsFormRules } from "./calls-form-rules";
import { callsScreenDefinition } from "./definition";
import { callsListPageConfig } from "./list-config";
import { buildCallsFilterGroups } from "./list-filters";

test("exports a complete Calls module screen definition satisfying ModuleScreenDefinition", () => {
  expect(callsScreenDefinition).toMatchObject({
    apiName: "Calls",
    tab: "Calls",
    singularLabel: "Call",
    pluralLabel: "Calls",
    pageTitle: "Calls",
    navigation: { id: "calls", group: "activities" },
    listCurrencyCode: "TRY",
  });

  expect(callsScreenDefinition.list).toBe(callsListPageConfig);
  expect(callsScreenDefinition.buildFilterGroups).toBe(buildCallsFilterGroups);

  // Calls form rules; detail is Calls-specific
  expect(callsScreenDefinition.form.rules).toBe(callsFormRules);
  expect(callsScreenDefinition.detail.deleteTitle).toBe("Delete Call");
  expect(callsScreenDefinition.detail.deleteMessage).toBe(
    "Are you sure you want to delete this Call?",
  );
  expect(callsScreenDefinition.detail.layout).toBe("activity");
  expect(callsScreenDefinition.detail.relatedListRail).toBeDefined();
  expect(callsScreenDefinition.detail.timeline.subtabs).toBeDefined();
  expect(callsScreenDefinition.detail.timeline.normalizeEventKind).toBeDefined();

  expect(resolveModuleScreen("Calls")).toBe(callsScreenDefinition);
  expect(moduleScreens.some((definition) => definition.apiName === "Calls")).toBe(true);
  expect(moduleScreens.some((definition) => definition.tab === "Calls")).toBe(true);
});

test("calls detail buildHeaderCommands includes Reschedule Call split button when scheduled", () => {
  const scheduledCommands = callsScreenDefinition.detail.buildHeaderCommands?.(
    { id: "c1", fields: { Outgoing_Call_Status: "Scheduled" } },
    { editHref: "/edit", save: () => Promise.resolve(), navigate: () => {}, confirm: () => {} },
  );
  expect(scheduledCommands).toEqual([
    expect.objectContaining({
      id: "reschedule-call",
      label: "Reschedule Call",
      variant: "primary",
      href: "/edit?intent=reschedule",
      splitLabel: "Reschedule options",
    }),
  ]);

  const nonScheduledCommands = callsScreenDefinition.detail.buildHeaderCommands?.(
    { id: "c2", fields: { Outgoing_Call_Status: "Completed" } },
    { editHref: "/edit", save: () => Promise.resolve(), navigate: () => {}, confirm: () => {} },
  );
  expect(nonScheduledCommands).toEqual([]);
});

test("a call whose time has passed offers Mark as Completed first", () => {
  const [command] =
    callsScreenDefinition.detail.buildHeaderCommands?.(
      { id: "c1", fields: { Outgoing_Call_Status: "Overdue" } },
      { editHref: "/edit", save: () => Promise.resolve(), navigate: () => {}, confirm: () => {} },
    ) ?? [];
  expect(command).toMatchObject({ label: "Mark as Completed", href: "/edit?intent=complete" });
  expect(command?.splitMenu?.map(({ label }) => label)).toEqual(["Reschedule Call", "Cancel Call"]);
});
