import { build, type Draft, field, row } from "@crm/core/canvas/build";
import type { CanvasDefinition, CanvasRule } from "@crm/core/canvas/model";
import { ForbiddenError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { AccountRecordScreen } from "@/modules/accounts/account-record-screen";
import { accountsScreenDefinition } from "@/modules/accounts/definition";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const ctx = {
  orgId: "designed-org",
  orgSlug: "designed-org",
  orgName: "Designed",
  userId: "designed-user",
  role: "admin" as const,
};
const ID = "500000000000000000";
const path = (name: string) => () => `/crm/designed-org/${name}`;
const paths = {
  defaultList: path("list"),
  record: path("record"),
  edit: path("edit"),
  clone: path("clone"),
  merge: path("merge"),
};

function open(
  definition: CanvasDefinition | null,
  prepare?: (service: ReturnType<typeof createFixtureRecordService>) => void,
  buttons: readonly string[] = [],
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes("/canvas/record/")
        ? Response.json({ design: definition && { id: "d1", name: "Design", definition } })
        : String(input).includes("/custom_links?")
          ? Response.json({
              data: [{ id: "l1", name: "Route plan", description: "", opensTab: true }],
            })
          : String(input).includes("/custom_buttons?")
            ? Response.json({
                data: buttons.map((name, index) => ({
                  ...{ id: `b${index + 1}`, name, description: "", place: "details" },
                  ...{ action: "url", opensTab: true },
                })),
              })
            : new Response(null, { status: 404 }),
    ),
  );
  const records = createFixtureRecordService(ctx);
  prepare?.(records);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <AccountRecordScreen
        definition={accountsScreenDefinition}
        orgSlug={ctx.orgSlug}
        recordId={ID}
        paths={paths}
      />
    </ApiProvider>,
  );
  return records;
}
const make = (parts: (Draft | null)[], rules: CanvasRule[] = []) =>
  build({ gap: 8, maxWidth: null }, parts, rules);
const sheet = () =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-canvas-page]");
    if (!found) throw new Error("No designed page yet");
    return found;
  });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("changes a value in place on a designed page", async () => {
  const user = userEvent.setup();
  const records = open(make([row([field("Phone", { label: "top" })])]));
  const page = await sheet();
  await user.click(
    within(page).getAllByRole("button", { name: /Edit.*Phone|Phone.*Edit/ })[0] as HTMLElement,
  );
  const input = within(page).getByRole("textbox");
  await user.clear(input);
  await user.type(input, "555 0100{Enter}");
  await waitFor(async () =>
    expect((await records.get("Accounts", ID)).fields.Phone).toBe("555 0100"),
  );
});

it("keeps the value the server refuses to change", async () => {
  const user = userEvent.setup();
  open(make([row([field("Phone", { label: "top" })])]), (service) => {
    service.update = async () => {
      throw new ForbiddenError("This record is locked.");
    };
  });
  const page = await sheet();
  const before = page.textContent;
  await user.click(
    within(page).getAllByRole("button", { name: /Edit.*Phone|Phone.*Edit/ })[0] as HTMLElement,
  );
  const input = within(page).getByRole("textbox");
  await user.clear(input);
  await user.type(input, "555 0100{Enter}");
  expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(page.textContent).toBe(before));
});

it("leaves out what is gone and what holds nothing any more", async () => {
  open(
    make([
      { type: "section", title: { text: "Only gone" }, children: [field("Removed__c")] },
      { type: "related", list: "gone" },
      { type: "button", action: "gone", look: "primary" },
      field("Phone"),
    ]),
  );
  const page = await sheet();
  expect(within(page).queryByText("Only gone")).toBeNull();
  expect(page.querySelectorAll("[data-part]")).toHaveLength(1);
});

it("moves a placed button to the sheet and keeps the others in the header", async () => {
  open(make([{ type: "button", action: "edit", look: "primary" }]));
  const page = await sheet();
  const edit = await screen.findAllByRole("link", { name: "Edit" });
  expect(edit).toHaveLength(1);
  expect(page.contains(edit[0] ?? null)).toBe(true);
  expect(screen.getByRole("button", { name: "More Options" })).toBeTruthy();
});

it("keeps the custom buttons that the design does not place in the header, joined as there", async () => {
  const user = userEvent.setup();
  const design = make([{ type: "button", action: "b1", look: "primary" }]);
  open(design, undefined, ["Visit", "Offer", "Survey"]);
  const page = await sheet();
  const visit = await screen.findAllByRole("button", { name: "Visit" });
  expect(visit).toHaveLength(1);
  expect(page.contains(visit[0] ?? null)).toBe(true);
  expect(within(page).queryByRole("button", { name: "Offer" })).toBeNull();
  expect(screen.getByRole("button", { name: "Offer" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "More buttons" }));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Offer",
    "Survey",
    "Create Button",
    "Manage Buttons",
  ]);
  cleanup();

  // One is left: it needs no arrow.
  open(design, undefined, ["Visit", "Offer"]);
  await sheet();
  expect(await screen.findByRole("button", { name: "Offer" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "More buttons" })).toBeNull();
});

it("shows the links of the module once, with and without the design", async () => {
  const user = userEvent.setup();
  open(make([field("Phone")]));
  await sheet();
  expect(await screen.findAllByRole("button", { name: "Route plan" })).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Standard page" }));
  await screen.findByRole("navigation", { name: "Related List" });
  expect(await screen.findAllByRole("button", { name: "Route plan" })).toHaveLength(1);
  // The choice is remembered; leave the design on for the next test.
  await user.click(screen.getByRole("button", { name: "Designed page" }));
  await sheet();
});

it("goes back to the standard page and stays there", async () => {
  const user = userEvent.setup();
  open(make([field("Phone")]));
  await sheet();
  expect(screen.queryByRole("navigation", { name: "Related List" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Standard page" }));
  expect(await screen.findByRole("navigation", { name: "Related List" })).toBeTruthy();
  expect(document.querySelector("[data-canvas-page]")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Designed page" }));
  await sheet();
});

it("shows, hides and restyles by what the record holds", async () => {
  const rule = (
    id: string,
    effect: "show" | "hide",
    target: string,
    value: string,
  ): CanvasRule => ({
    id,
    name: id,
    active: true,
    effect: { kind: effect },
    targets: [target],
    criteria: { field: "Account_Name", comparator: "contains", value } as CanvasRule["criteria"],
  });
  const text = (value: string, hidden?: boolean): Draft => ({
    type: "text",
    content: { text: value },
    ...(hidden ? { hidden } : {}),
  });
  open(
    make(
      [text("shown by rule", true), text("hidden by rule"), text("stays hidden", true)],
      [
        rule("r1", "show", "p1", "Account"),
        rule("r2", "hide", "p2", "Account"),
        rule("r3", "show", "p3", "nobody is called this"),
      ],
    ),
  );
  const page = await sheet();
  expect(page.textContent).toBe("shown by rule");
});

it("shows the standard page when there is no design", async () => {
  open(null);
  expect(await screen.findByRole("navigation", { name: "Related List" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Standard page" })).toBeNull();
});
