import type { CustomLink } from "@crm/core/custom-actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { render } from "@/test/render";
import * as api from "./api";
import { LinksScreen } from "./links-screen";
import { openAddress } from "./open-address";
import type { ActionSettingsData } from "./port";
import { RecordLinks } from "./record-links";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./api", () => ({ fetchLinks: vi.fn(), fetchLinkAddress: vi.fn() }));
vi.mock("./open-address", () => ({ openAddress: vi.fn(async (ask) => void (await ask())) }));

const data: ActionSettingsData = {
  fields: [
    { apiName: "Company", label: "Company", custom: false },
    { apiName: "Shoe_Size", label: "Shoe size", custom: true },
  ],
  profiles: [
    { id: "p1", name: "Administrator" },
    { id: "p2", name: "Standard" },
  ],
  names: { u1: "Ada" },
};
const link: CustomLink = {
  id: "l1",
  module: "Leads",
  name: "Map",
  description: "Shows the map",
  url: "https://example.com",
  encoding: "UTF-8",
  profileIds: ["p2", "gone"],
  revision: 3,
  updatedBy: "u1",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const actions = { save: vi.fn(), remove: vi.fn() };
const screenOf = (links: CustomLink[]) =>
  render(<LinksScreen orgSlug="acme" module="Leads" data={data} links={links} actions={actions} />);

beforeEach(() => {
  actions.save.mockResolvedValue({ status: "success" });
  actions.remove.mockResolvedValue({ status: "success" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("creates a link with a field chosen after #", async () => {
  const user = userEvent.setup();
  screenOf([]);
  expect(screen.getByText("No Links found.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Create New Link" }));
  const dialog = within(screen.getByRole("dialog"));
  const save = dialog.getByRole("button", { name: "Save" });
  expect(save).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText("Link Name *"), "Search");
  const url = dialog.getByLabelText("URL *");
  await user.type(url, "https://example.com/?q=#");
  await user.type(dialog.getByLabelText("Search fields"), "shoe{Enter}");
  await user.type(url, "&x=#");
  await user.keyboard("{Escape}");
  expect(url).toHaveProperty("value", `https://example.com/?q=${"$"}{Leads.Shoe_Size}&x=#`);
  expect(screen.getByRole("dialog")).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: /Add Profile/ }));
  await user.click(await screen.findByRole("option", { name: "Standard" }));
  await user.keyboard("{Escape}");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  expect(actions.save).toHaveBeenCalledWith(null, {
    name: "Search",
    description: "",
    url: `https://example.com/?q=${"$"}{Leads.Shoe_Size}&x=#`,
    encoding: "UTF-8",
    profileIds: ["p2"],
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows a refusal at its field and keeps what was typed", async () => {
  const user = userEvent.setup();
  actions.save.mockResolvedValue({
    status: "error",
    message: "Check the fields",
    fieldErrors: { url: ["Not a valid address."] },
  });
  screenOf([link]);
  expect(screen.getByRole("cell", { name: "Standard" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Edit Map" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText("Description"), "!");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent).toBe("Not a valid address.");
  expect(actions.save.mock.calls[0]?.[0]).toEqual({ id: "l1", revision: 3 });
  expect(actions.save.mock.calls[0]?.[1]).toMatchObject({
    description: "Shows the map!",
    profileIds: ["p2"],
  });
});

it("asks before it deletes, and stops at ten links", async () => {
  const user = userEvent.setup();
  screenOf(Array.from({ length: 10 }, (_, n) => ({ ...link, id: `l${n}`, name: `L${n}` })));
  expect(screen.getByRole("button", { name: "Create New Link" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "Delete L4" }));
  expect(actions.remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(actions.remove).toHaveBeenCalledWith("l4");
});

const recordLinks = (admin: boolean) => {
  const permissions = { modules: {}, tools: {}, admin: { moduleCustomization: admin } };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PermissionsProvider permissions={permissions as unknown as ClientPermissions}>
        <RecordLinks orgSlug="acme" module="Leads" recordId="r1" place="rail" offerAdd />
      </PermissionsProvider>
    </QueryClientProvider>,
  );
};

it("lists the reader's links on the record and asks for the address on a click", async () => {
  const user = userEvent.setup();
  vi.mocked(api.fetchLinks).mockResolvedValue([
    { id: "l1", name: "Map", description: "Shows the map", opensTab: true },
  ]);
  vi.mocked(api.fetchLinkAddress).mockResolvedValue("https://example.com");
  recordLinks(true);
  await user.click(await screen.findByRole("button", { name: "Map" }));
  expect(screen.getByRole("heading", { name: "Links" }).classList).toContain("font-bold");
  expect(api.fetchLinkAddress).toHaveBeenCalledWith("acme", "Leads", "l1", "r1");
  expect(vi.mocked(openAddress).mock.calls[0]?.[1].opensTab).toBe(true);
  expect(screen.getByRole("link", { name: "Add Link" }).getAttribute("href")).toBe(
    "/crm/acme/settings/modules/Leads/custom-link",
  );
});

it("shows nothing to people without links or settings", async () => {
  vi.mocked(api.fetchLinks).mockResolvedValue([]);
  recordLinks(false);
  await waitFor(() => expect(api.fetchLinks).toHaveBeenCalled());
  expect(screen.queryByText("Links")).toBeNull();
});
