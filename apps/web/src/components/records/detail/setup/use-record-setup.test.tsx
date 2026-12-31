import type { ClientPermissions } from "@crm/core/access";
import type { ModuleReadProjection } from "@crm/core/records";
import { cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { SettingsReturnLink } from "@/components/shell/settings-return-link";
import { PermissionsProvider } from "@/lib/access";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { readSettingsReturn, rememberSettingsReturn } from "@/lib/settings-return";
import { recordMoreMenu } from "@/modules/record-page-table";
import { render } from "@/test/render";
import { useRecordSetup } from "./use-record-setup";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const PAGE = { name: "Ada Example", href: "/crm/acme/tab/Leads/1", module: "Lead" };
const organize = vi.fn();
const requests: { path: string; body: unknown }[] = [];
let answer: (path: string) => Response;

beforeEach(() => {
  sessionStorage.clear();
  requests.length = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    return answer(path);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function Menu({ lists = true }: { lists?: boolean }) {
  const setup = useRecordSetup("acme", "Leads", "1");
  const groups: RecordMenuGroup[] = setup.connect(
    recordMoreMenu("Leads", { onClone: () => {}, onDelete: () => {} }),
    { ...PAGE, organize: lists ? organize : undefined },
  );
  return (
    <>
      {groups
        .flatMap((group) => group.items)
        .map((item) => (
          <button
            key={item.id}
            type="button"
            data-later={item.laterModule}
            title={item.unavailableReason}
            onClick={item.onAction}
          >
            {item.label}
          </button>
        ))}
      {setup.dialog(["Email", "Phone"], PAGE.module)}
    </>
  );
}
const field = (apiName: string, dataType = "text") => ({
  ...{ id: `field:${apiName}`, apiName, label: apiName, dataType, custom: false },
  ...{ required: false, readOnly: false, unique: false, massUpdate: true },
  views: { view: true, create: true, edit: true, quickCreate: true },
});
const FIELDS = ["Email", "Phone", "Company", "City", "Fax", "Website"];
const service = {
  invalidate: vi.fn(),
  getModuleProjection: async () =>
    ({
      apiName: "Leads",
      revision: "v1:4",
      layoutId: "Leads:layout:default",
      businessCardFields: ["Owner"],
      fields: [...FIELDS.map((name) => field(name)), field("Record_Image", "profileimage")],
      layout: [],
      views: [],
    }) as unknown as ModuleReadProjection,
} as unknown as ClientRecordService;
const permissions = (moduleCustomization: boolean, kind: string, team?: string) =>
  ({
    ...(team ? { teamModules: { Leads: { profile: team } } } : {}),
    profile: { kind },
    admin: { moduleCustomization },
    modules: {},
  }) as unknown as ClientPermissions;
const show = (given: ClientPermissions | null = null, props = {}) =>
  render(
    <PermissionsProvider permissions={given}>
      <ApiProvider orgSlug="acme" service={service}>
        <Menu {...props} />
      </ApiProvider>
    </PermissionsProvider>,
  );
const entry = (name: string) => screen.getByRole("button", { name });

it("leads to the setup pages with the module, and remembers the way back", async () => {
  const user = userEvent.setup();
  show();
  for (const [name, path] of [
    ["Add Kiosk", "kiosk?create=1&module=Leads"],
    ["Create Button", "modules/Leads/buttons/create?place=details"],
    ["Create Client Script", "client-script?create=1&module=Leads&page=detail"],
  ] as const) {
    await user.click(entry(name));
    expect(push).toHaveBeenLastCalledWith(`/crm/acme/settings/${path}`);
  }
  expect(readSettingsReturn("acme")).toEqual({ name: PAGE.name, href: PAGE.href });
  await user.click(entry("Organize Lead Details"));
  await user.click(entry("Add Related List"));
  expect(organize).toHaveBeenCalledTimes(2);
  // Others build these.
  for (const name of ["Mail Merge", "Run Macro"]) expect(entry(name).dataset.later).toBeTruthy();
});

it("opens the sharing of the record", async () => {
  const user = userEvent.setup();
  answer = () =>
    Response.json({ type: null, ownerFixed: false, refusal: "level", share: null, people: null });
  show();
  expect(entry("Share").dataset.later).toBeUndefined();
  await user.click(entry("Share"));
  expect(await screen.findByText(/Only those with full access of their own/)).toBeTruthy();
  expect(requests.at(-1)?.path).toBe("/crm/v2.2/Leads/1/sharing");
});

it("keeps an entry closed for whoever may not use its page, and says so", () => {
  show(permissions(false, "standard"), { lists: false });
  for (const name of [
    "Customize Business Card",
    "Add Kiosk",
    "Create Button",
    "Create Client Script",
  ])
    expect(entry(name).title).toBe("Your profile does not allow this.");
  expect(entry("Add Related List").title).toBe("This page has no related lists.");
  expect(entry("Review History").dataset.later).toBeUndefined();
  cleanup();
  show(permissions(true, "custom"));
  expect(entry("Create Button").dataset.later).toBeUndefined();
  expect(entry("Create Client Script").dataset.later).toBeTruthy();
});

it("follows the administrators of a team module, as the server does", () => {
  let given = permissions(true, "custom", "participant");
  const { result, rerender } = renderHook(() => useRecordSetup("acme", "Leads", "1").customize, {
    wrapper: ({ children }) => (
      <PermissionsProvider permissions={given}>{children}</PermissionsProvider>
    ),
  });
  // The right over the organization's modules does not reach into the module of a team.
  expect(result.current).toMatchObject({ buttons: null, newButton: null, layouts: null });
  given = permissions(false, "custom", "administrator");
  rerender();
  expect(result.current.buttons).toBe("/crm/acme/settings/modules/Leads/buttons");
  expect(result.current.newDesign).toBeNull();
  given = permissions(true, "administrator", "participant");
  rerender();
  expect(result.current.newButton).toBeTruthy();
});

it("saves at most five fields of the business card for the layout", async () => {
  const user = userEvent.setup();
  let refuse = true;
  answer = () =>
    refuse
      ? Response.json({ code: "SCHEMA_REVISION_MISMATCH" }, { status: 409 })
      : Response.json({ revision: "v1:5" });
  show();
  await user.click(entry("Customize Business Card"));
  const dialog = within(await screen.findByRole("dialog", { name: "Business Card View" }));
  const box = (name: string) => dialog.getByRole<HTMLInputElement>("checkbox", { name });
  await dialog.findByRole("checkbox", { name: "Email" });
  expect([box("Email").checked, box("Phone").checked, box("City").checked]).toEqual([
    true,
    true,
    false,
  ]);
  expect(dialog.queryByRole("checkbox", { name: "Record_Image" })).toBeNull();
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "Save" });
  expect(save.disabled).toBe(true);
  for (const name of ["City", "Fax", "Company"]) await user.click(box(name));
  expect(box("Website").disabled).toBe(true);
  await user.click(box("Email"));
  expect(box("Website").disabled).toBe(false);
  await user.click(save);
  expect(await dialog.findByText(/Somebody changed the layout/)).toBeTruthy();
  refuse = false;
  await user.click(save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(service.invalidate).toHaveBeenCalledWith("Leads");
  expect(requests.at(-1)).toEqual({
    path: "/crm/v2.1/settings/layouts?module=Leads",
    body: {
      expectedRevision: "v1:4",
      command: {
        type: "businessCard.save",
        card: {
          layoutId: "Leads:layout:default",
          shown: true,
          fields: ["field:Phone", "field:City", "field:Fax", "field:Company"],
        },
      },
    },
  });
});

it("shows the steps of the review processes, or that there were none", async () => {
  const user = userEvent.setup();
  answer = () => Response.json({ review_history: [] });
  show();
  await user.click(entry("Review History"));
  expect(
    await screen.findByText("This record has not been through a review process."),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Close" }));
  answer = () =>
    Response.json({
      review_history: [
        {
          ...{ id: "a", kind: "review", action: "rejected", processName: "Address check" },
          ...{ actor: { id: "u", name: "Ada" }, targetName: null, comment: "Wrong city" },
          actedAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    });
  await user.click(entry("Review History"));
  expect(await screen.findByText("Review rejected: Address check")).toBeTruthy();
  expect(screen.getByText("Wrong city")).toBeTruthy();
  expect(requests.at(-1)?.path).toBe("/crm/v2.1/Leads/1/review_history");
});

it("offers the way back in the settings only for a page of this organization", async () => {
  rememberSettingsReturn("acme", { name: "Ada", href: "https://example.org/crm/acme/tab/" });
  const { unmount } = render(<SettingsReturnLink orgSlug="acme" />);
  expect(screen.queryByRole("link")).toBeNull();
  unmount();
  rememberSettingsReturn("acme", PAGE);
  const shown = render(<SettingsReturnLink orgSlug="acme" />);
  expect(
    (await screen.findByRole("link", { name: "Back to Ada Example" })).getAttribute("href"),
  ).toBe(PAGE.href);
  shown.unmount();
  await waitFor(() => expect(readSettingsReturn("acme")).toBeNull());
});
