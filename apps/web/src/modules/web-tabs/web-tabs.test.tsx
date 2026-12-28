// @vitest-environment jsdom
import type { WebTab, WebTabValues } from "@crm/core/web-tabs/model";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Navigation } from "@/components/shell/navigation";
import { LanguageProvider } from "@/i18n/client-provider";
import { WebTabsProvider } from "./links-context";
import { WebTabEditor } from "./web-tab-editor";
import { WebTabList } from "./web-tab-list";
import { WebTabView } from "./web-tab-view";

const { push, saveWebTab, deleteWebTab, askFraming } = vi.hoisted(() => ({
  push: vi.fn(),
  saveWebTab: vi.fn(),
  deleteWebTab: vi.fn(),
  askFraming: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => "/crm/acme",
}));
vi.mock("./actions", () => ({ saveWebTab, deleteWebTab, askFraming }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const values = { "user.email": "me@example.test" } as WebTabValues;
const profiles = [{ id: "s", name: "Standard" }];
const tab = (id: string, name: string): WebTab => ({
  id,
  name,
  url: "https://site.test/",
  widgetId: null,
  parameters: [],
  profileIds: [],
  folder: "root",
  revision: 3,
  createdBy: "u",
  createdAt: "2026-12-01T10:00:00Z",
  updatedBy: "u",
  updatedAt: "2026-12-01T10:00:00Z",
});

describe("web tab editor", () => {
  it("previews the address and saves what was chosen", async () => {
    saveWebTab.mockResolvedValue({ status: "success" });
    render(<WebTabEditor orgSlug="acme" profiles={profiles} values={values} widgets={[]} />);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    await userEvent.type(screen.getByLabelText("Tab Name *"), "Site");
    await userEvent.type(screen.getByLabelText("Link *"), "https://site.test/?a=1");
    await userEvent.click(screen.getByRole("switch", { name: "Add parameters" }));
    await userEvent.type(screen.getByLabelText("Parameter 1 name"), "who");
    await userEvent.selectOptions(screen.getByLabelText("Parameter 1 value"), "user.email");
    expect(screen.getByText("https://site.test/?a=1&who=me%40example.test")).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Standard" }));
    await userEvent.click(save);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/acme/settings/web-tabs"));
    expect(saveWebTab).toHaveBeenCalledWith(
      "acme",
      {
        name: "Site",
        url: "https://site.test/?a=1",
        widgetId: null,
        parameters: [{ name: "who", value: { kind: "merge", value: "user.email" } }],
        profileIds: ["s"],
        folder: "root",
      },
      undefined,
    );
  });

  it("names invalid address and parameter values", async () => {
    render(<WebTabEditor orgSlug="acme" profiles={profiles} values={values} widgets={[]} />);
    expect(screen.getByRole("option", { name: "Widget" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("option", { name: "Component" })).toHaveProperty("disabled", false);
    await userEvent.type(screen.getByLabelText("Tab Name *"), "Site");
    await userEvent.type(screen.getByLabelText("Link *"), "ftp://site.test");
    await userEvent.click(screen.getByRole("switch", { name: "Add parameters" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").children).toHaveLength(3);
    expect(saveWebTab).not.toHaveBeenCalled();
  });

  it("saves a chosen widget instead of an address", async () => {
    saveWebTab.mockResolvedValue({ status: "success" });
    render(
      <WebTabEditor
        orgSlug="acme"
        profiles={profiles}
        values={values}
        widgets={[{ id: "w1", name: "Map" }]}
      />,
    );
    await userEvent.type(screen.getByLabelText("Tab Name *"), "Places");
    await userEvent.selectOptions(screen.getByLabelText("Source"), "widget");
    expect(screen.queryByLabelText("Link *")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await userEvent.selectOptions(screen.getByLabelText("Widget *"), "w1");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveWebTab.mock.calls[0]?.[1]).toMatchObject({
      url: "",
      widgetId: "w1",
      parameters: [],
    });
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("keeps the form when the server refuses", async () => {
    saveWebTab.mockResolvedValue({
      status: "error",
      message: "Invalid",
      fieldErrors: { name: ["Another web tab already has this name."] },
    });
    render(
      <WebTabEditor
        orgSlug="acme"
        tab={tab("1", "Site")}
        profiles={[]}
        values={values}
        widgets={[]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already has this name");
    expect(saveWebTab.mock.calls[0]?.[2]).toEqual({ id: "1", revision: 3 });
    expect(push).not.toHaveBeenCalled();
  });
});

describe("web tab list", () => {
  it("shows the localized empty row and still opens the create page", async () => {
    render(
      <LanguageProvider language="tr">
        <WebTabList orgSlug="acme" tabs={[]} profiles={[]} members={[]} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("heading", { name: "Web Sekmesi" })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(1);
    expect(screen.getByText("Kayıt Listelenmedi")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Yeni Sekme" }));
    expect(push).toHaveBeenCalledWith("/crm/acme/settings/web-tabs/create");
  });

  it("asks before it deletes", async () => {
    deleteWebTab.mockResolvedValue({ status: "success" });
    render(
      <LanguageProvider language="tr">
        <WebTabList orgSlug="acme" tabs={[tab("1", "Site")]} profiles={[]} members={[]} />
      </LanguageProvider>,
    );
    expect(
      screen.getByText("Her biri benzersiz adlı, en fazla 25 sekme oluşturabilirsiniz."),
    ).toBeTruthy();
    expect(screen.getByText("Yalnızca yöneticiler")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Site sekmesini sil" }));
    expect(deleteWebTab).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Sil" }));
    await waitFor(() => expect(deleteWebTab).toHaveBeenCalledWith("acme", "1"));
  });

  it("stops offering a new tab at the limit", () => {
    const all = Array.from({ length: 25 }, (_, n) => tab(String(n), `Site ${n}`));
    render(<WebTabList orgSlug="acme" tabs={all} profiles={[]} members={[]} />);
    expect(screen.getByRole("button", { name: "New Tab" })).toHaveProperty("disabled", true);
  });
});

describe("shown web tab", () => {
  const show = (mixed = false) =>
    render(
      <WebTabView
        orgSlug="acme"
        id="1"
        name="Site"
        address="https://site.test/?who=me"
        sandbox="allow-scripts"
        mixed={mixed}
      />,
    );

  it("frames the site without our address", async () => {
    askFraming.mockResolvedValue("unknown");
    show();
    const frame = await screen.findByTitle("Site (another site)");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    const outside = screen.getByRole("link", { name: "Open in a new browser tab" });
    expect(outside.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("offers a new browser tab when the site refuses", async () => {
    askFraming.mockResolvedValue("refused");
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("site.test does not let");
    expect(screen.queryByTitle("Site (another site)")).toBeNull();
  });

  it("says why an http page stays away from a secure one", () => {
    show(true);
    expect(screen.getByRole("alert").textContent).toContain("uses http");
    expect(askFraming).not.toHaveBeenCalled();
  });
});

it("stands in the menu, in its folder or below", () => {
  render(
    <WebTabsProvider
      tabs={[
        { id: "1", name: "Below", folder: "root" },
        { id: "2", name: "Inside", folder: "sales" },
      ]}
    >
      <Navigation orgSlug="acme" />
    </WebTabsProvider>,
  );
  const links = screen.getAllByRole("link").map((link) => link.textContent);
  expect(links.at(-1)).toBe("Below");
  expect(links.indexOf("Inside")).toBeLessThan(links.indexOf("Tasks"));
  expect(screen.getByRole("link", { name: "Inside" }).getAttribute("href")).toBe(
    "/crm/acme/tab/WebTabs/2",
  );
});

it("saves a web tab with fixed component arguments", async () => {
  saveWebTab.mockResolvedValue({ status: "success" });
  render(
    <WebTabEditor
      orgSlug="acme"
      profiles={profiles}
      values={values}
      widgets={[]}
      components={[
        {
          id: "component",
          name: "Overview",
          variables: [
            { name: "region", label: "Region", type: "text", required: true, sample: "" },
          ],
        },
      ]}
    />,
  );
  await userEvent.type(screen.getByLabelText("Tab Name *"), "Overview tab");
  await userEvent.selectOptions(screen.getByLabelText("Source"), "component");
  await userEvent.selectOptions(screen.getByLabelText("Component *"), "component");
  await userEvent.type(screen.getByLabelText("Value of Region"), "West");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(saveWebTab.mock.calls[0]?.[1]).toMatchObject({
    componentId: "component",
    widgetId: null,
    url: "",
    componentArguments: { region: { kind: "text", text: "West" } },
  });
});
