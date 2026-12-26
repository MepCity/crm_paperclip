import { READY_PATH_FINDER, stagesOf, type TouchpointModule } from "@crm/core/path-finder/model";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PathFinderEditor } from "./path-finder-editor";
import { PathFinderList } from "./path-finder-list";
import { PathFinderOverview } from "./path-finder-overview";
import { PathFinderReports } from "./path-finder-reports";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
afterEach(() => vi.unstubAllGlobals());
afterEach(cleanup);
const finder = {
  name: READY_PATH_FINDER.name,
  stages: stagesOf(READY_PATH_FINDER.stages),
  description: "",
  limited: false,
  activeVersion: null,
  currentRecords: 0,
  updatedBy: null,
  id: "f1",
  status: "draft" as const,
  updatedAt: "2026-12-24T09:00:00.000Z",
};

it("lists the ready draft with links to both pages", () => {
  render(
    <LanguageProvider language="tr">
      <PathFinderList orgSlug="acme" finders={[finder]} />
    </LanguageProvider>,
  );
  const row = screen.getByRole("row", { name: /Default Path Finder/ });
  expect(within(row).getByText("Taslak")).toBeTruthy();
  expect(within(row).getByRole("link").getAttribute("href")).toBe(
    "/crm/acme/settings/commandcenter/path-finder/f1",
  );
  expect(screen.getByRole("link", { name: "Yolculuk Oluşturucu" }).getAttribute("href")).toBe(
    "/crm/acme/settings/commandcenter/journey-builder",
  );
});

it("shows what each stage listens to and narrows to one stage", async () => {
  render(<PathFinderOverview orgSlug="acme" finder={finder} modules={{}} />);
  expect(screen.getByRole("link", { name: "Back" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit" }).hasAttribute("disabled")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: /more actions/i }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(screen.getByRole("alertdialog").textContent).toContain(finder.name);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const row = screen.getByRole("row", { name: /^Lead Contacted / });
  expect(row.textContent).toContain("Record created");
  expect(row.textContent).toContain("(1 OR 2)");
  // Its other touchpoint has a row of its own.
  expect(row.nextElementSibling?.textContent).toMatch(/^ORRecord edited/);
  expect(row.textContent).toContain("Lead_Status EQUALS Contacted");
  await userEvent.click(screen.getByRole("button", { name: /All Stages/ }));
  await userEvent.click(screen.getByRole("option", { name: "Email Sent" }));
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

const lead: TouchpointModule = {
  label: "Leads",
  fields: ["Email", "Phone", "id"].map((apiName) => ({
    apiName,
    label: apiName,
    dataType: apiName === "Phone" ? "phone" : "text",
    required: false,
    readOnly: apiName === "id",
    unique: false,
    massUpdate: false,
    views: { view: true, create: true, edit: true, quickCreate: true },
  })),
  layouts: [{ id: "lead-layout", name: "Standard" }],
};

it("opens the configuration dialog and creates a draft before opening the editor", async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ finder }));
  vi.stubGlobal("fetch", fetcher);
  render(<PathFinderList orgSlug="acme" finders={[finder]} />);
  await user.click(screen.getByRole("button", { name: "Configure PathFinder" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByRole("textbox", { name: "PathFinder Name" }), "Support path");
  await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Case activity");
  await user.click(within(dialog).getByRole("button", { name: "Next" }));
  expect(fetcher).toHaveBeenCalledWith(
    "/crm/v2.1/settings/path-finder",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Support path", description: "Case activity" }),
    }),
  );
  expect(navigation.push).toHaveBeenCalledWith(
    "/crm/acme/settings/commandcenter/path-finder/f1?edit=1",
  );
});

it("edits actual stages, uses the shared criteria editor and saves the chosen version mode", async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ finder }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <PathFinderEditor
      orgSlug="acme"
      finder={{ ...finder, status: "active", stages: [] }}
      modules={{ Leads: lead }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Add stage" }));
  await user.type(screen.getByRole("textbox", { name: "Stage name" }), "Answered");
  await user.click(screen.getByRole("checkbox", { name: "End state" }));
  await user.click(screen.getByRole("button", { name: "Add touchpoint" }));
  expect(screen.getByText("Touchpoint Pattern: (1 OR 2)")).toBeTruthy();
  const touchpoint = within(screen.getByRole("group", { name: "Touchpoint 2" }));
  await user.selectOptions(
    touchpoint.getByRole("combobox", { name: "Listens to Signals" }),
    "outgoing_call",
  );
  await user.selectOptions(touchpoint.getByRole("combobox", { name: "Layout" }), "lead-layout");
  expect(touchpoint.getByRole("button", { name: /add condition/i }).hasAttribute("disabled")).toBe(
    false,
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Save as new version" }));
  const request = fetcher.mock.calls[0]?.[1];
  expect(JSON.parse(request.body)).toMatchObject({
    mode: "new_version",
    stages: [
      {
        name: "Answered",
        end: true,
        touchpoints: [
          {
            type: "record_create",
            identifiers: ["Email", "Phone", "id"],
          },
          {
            type: "outgoing_call",
            layout: "lead-layout",
            identifiers: ["Email", "Phone", "id"],
          },
        ],
      },
    ],
  });
});

const reports = {
  states: [
    { id: "one", name: "Opened" },
    { id: "two", name: "Closed" },
    { id: "three", name: "Unreached" },
  ],
  paths: [{ states: ["one", "one", "two"], count: 3 }],
  flows: [{ from: "one", to: "two", count: 3 }],
};

it("renders repeated visits in path rows and exposes the SQL report views", () => {
  render(
    <PathFinderReports
      data={reports}
      name="Support"
      path="/paths"
      view="paths"
      state=""
      contains={[]}
    />,
  );
  const row = screen.getByRole("row", { name: /Opened → Opened → Closed/ });
  expect(within(row).getByText("3")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Sankey" }).getAttribute("href")).toBe(
    "/paths?tab=reports&view=sankey",
  );
  expect(
    screen.getByRole("button", { name: "Path contains stages" }).hasAttribute("disabled"),
  ).toBe(false);
});

it("provides accessible Sankey counts and focuses journey states even when unvisited", async () => {
  const props = { data: reports, name: "Support", path: "/paths", state: "", contains: [] };
  const { rerender } = render(<PathFinderReports {...props} view="sankey" />);
  expect(screen.getByRole("img", { name: "Sankey" })).toBeTruthy();
  expect(
    within(screen.getByRole("table", { name: "Transitions" })).getByRole("row", {
      name: "Opened Closed 3",
    }),
  ).toBeTruthy();
  rerender(<PathFinderReports {...props} view="journey" />);
  const state = screen.getByRole("img", { name: "Unreached" });
  expect(state.getAttribute("tabindex")).toBe("0");
  fireEvent.focus(state);
  expect(screen.getByText("3", { selector: "text" }).parentElement?.getAttribute("opacity")).toBe(
    "0.15",
  );
  fireEvent.blur(state);
  expect(screen.getByText("3", { selector: "text" }).parentElement?.getAttribute("opacity")).toBe(
    "1",
  );
  expect(screen.getByRole("button", { name: "Export as PNG" }).hasAttribute("disabled")).toBe(
    false,
  );
});
