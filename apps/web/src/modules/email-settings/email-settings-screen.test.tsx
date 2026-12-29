import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailSettingsScreen } from "./email-settings-screen";
import type { EmailSettingsData } from "./port";

const { push, refresh, replace } = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh, replace }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const data: EmailSettingsData = {
  accounts: [],
  font: { family: "Verdana", size: 10 },
  signatures: [{ id: "s1", name: "Work", bodyHtml: "<b>Ada</b> Sales", isDefault: true }],
  users: [
    { id: "u1", name: "Ada Lovelace", role: "CEO", profile: "Administrator" },
    { id: "u2", name: "Bob Two", role: "Manager", profile: "Standard" },
  ],
};
const actions = () => ({
  save: vi.fn(async () => ({ status: "success" as const })),
  remove: vi.fn(async () => ({ status: "success" as const })),
});

describe("EmailSettingsScreen", () => {
  it("says what sending cannot do yet and names a connected account", () => {
    const view = render(<EmailSettingsScreen orgSlug="demo" data={data} />);
    expect(screen.getByRole("heading", { name: "Compose Settings" })).toBeTruthy();
    expect(screen.getAllByText(/No mail account is connected/)).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Email" }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByText("Email Deliverability").title).toBe(
      "This page is not available in this CRM yet.",
    );
    view.rerender(
      <EmailSettingsScreen orgSlug="demo" data={{ ...data, accounts: ["ada@example.test"] }} />,
    );
    expect(screen.getAllByText("ada@example.test")).toHaveLength(2);
  });

  it("keeps the font of new messages and shows it", async () => {
    const user = userEvent.setup();
    const saveFont = vi.fn(async () => ({ status: "success" as const }));
    render(<EmailSettingsScreen orgSlug="demo" data={data} saveFont={saveFont} />);
    await user.selectOptions(screen.getByLabelText("Default Font Family"), "Georgia");
    expect(saveFont).toHaveBeenLastCalledWith({ family: "Georgia", size: 10 });
    expect(screen.getByText(/start in this font/).style.fontFamily).toContain("Georgia");
  });

  it("renders the preview caption inside the font sample", () => {
    render(<EmailSettingsScreen orgSlug="demo" data={data} />);
    const preview = screen.getByRole("figure");
    expect(within(preview).getByText("Preview").tagName).toBe("FIGCAPTION");
    expect(within(preview).getByText(/start in this font/)).toBeTruthy();
  });

  it("adds, edits and deletes signatures", async () => {
    const user = userEvent.setup();
    const own = actions();
    render(<EmailSettingsScreen orgSlug="demo" data={data} signatureActions={own} />);
    expect(screen.getByText("Ada").tagName).toBe("B");
    await user.click(screen.getByRole("button", { name: "Edit signature Work" }));
    const name = screen.getByRole("textbox", { name: "Signature name" });
    await user.clear(name);
    await user.type(name, "Office");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(own.save).toHaveBeenCalledWith({ ...data.signatures[0], name: "Office" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());

    own.save.mockResolvedValueOnce({
      status: "error",
      message: "Check",
      fieldErrors: { name: ["You already have a signature with this name."] },
    } as never);
    await user.click(screen.getByRole("button", { name: "Add New Signature" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("You already have a signature with this name.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Delete signature Work" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(own.remove).toHaveBeenCalledWith("s1"));
  });

  it("switches configuration tabs, updates routes and filters the organization's users", async () => {
    const user = userEvent.setup();
    render(<EmailSettingsScreen orgSlug="demo" data={data} />);
    await user.click(screen.getByRole("tab", { name: "Email Sharing" }));
    expect(push).toHaveBeenLastCalledWith("/crm/demo/settings/email-configuration/email-sharing");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText(/connect their own mail accounts/)).toBeTruthy();
    const search = screen.getByRole("searchbox", { name: "Search User, Profile" });
    await user.type(search, "two");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText("Bob Two")).toBeDefined();
    await user.clear(search);
    await user.type(search, "no-match");
    expect(screen.getByText("No users found.")).toBeDefined();
    await user.click(screen.getByRole("tab", { name: "Organization Emails" }));
    await user.click(screen.getByRole("button", { name: "Add Email Address" }));
    expect(screen.getByRole("dialog", { name: "Add Email Address" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("tab", { name: "Custom Email Fields" }));
    expect(push).toHaveBeenLastCalledWith(
      "/crm/demo/settings/email-configuration/custom-email-fields-preference",
    );
    const toggle = screen.getByRole("switch", { name: "Custom email preferences" });
    expect(toggle).toHaveProperty("checked", false);
    expect(toggle).toHaveProperty("disabled", true);
    expect(screen.getByText("This choice cannot be changed in this CRM yet.")).toBeTruthy();
  });

  it("supports keyboard navigation into personal mail setup", async () => {
    const user = userEvent.setup();
    render(<EmailSettingsScreen orgSlug="demo" data={data} />);
    screen.getByRole("tab", { name: "Compose" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Email" }).getAttribute("aria-selected")).toBe("true");
  });

  it("shows explicit parser/BCC gaps without generating an address", async () => {
    const user = userEvent.setup();
    render(<EmailSettingsScreen orgSlug="demo" data={data} />);
    await user.click(screen.getByRole("tab", { name: "Email Parser" }));
    expect(screen.queryByRole("tablist", { name: "Email configuration" })).toBeNull();
    expect(screen.getByText(/Email Parser data is unavailable/)).toBeDefined();
    await user.click(screen.getByRole("tab", { name: "BCC Dropbox" }));
    expect(screen.getByText(/No address has been generated/)).toBeDefined();
    expect(push).toHaveBeenLastCalledWith("/crm/demo/settings/bcc-dropbox");
    expect(screen.getByRole("button", { name: "Regenerate" })).toHaveProperty("disabled", true);
  });
});

describe("personal mailbox", () => {
  const mailbox = {
    id: "mailbox-1",
    address: "mailbox@example.test",
    status: "connected" as const,
  };

  it("offers Google connection and shows a callback cancellation within the personal tab", () => {
    render(
      <EmailSettingsScreen
        orgSlug="demo"
        initialTab="email-settings"
        personalOnly
        mailboxSettings={{ available: true, mailbox: null, result: "denied" }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Configure Email" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect with Google" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByText("Send and receive mail from within CRM records")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Google mailbox connection was cancelled.");
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("confirms what happens to stored and waiting mail before disconnecting", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    render(
      <EmailSettingsScreen
        orgSlug="demo"
        initialTab="email-settings"
        mailboxSettings={{ available: true, mailbox }}
      />,
    );
    expect(screen.getByRole("heading", { name: mailbox.address })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = screen.getByRole("alertdialog");
    expect(
      within(dialog).getByText("Stored mail stays in the CRM. Waiting mail will not be sent."),
    ).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Google mailbox disconnected.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith(
      "/crm/v2.2/mail/mailboxes/mailbox-1",
      expect.objectContaining({
        method: "DELETE",
        headers: new Headers({ "X-CRM-ORG": "demo" }),
      }),
    );
  });

  it("shows expired access and offers reconnection", () => {
    render(
      <EmailSettingsScreen
        orgSlug="demo"
        initialTab="email-settings"
        mailboxSettings={{ available: true, mailbox: { ...mailbox, status: "error" } }}
      />,
    );
    expect(screen.getByText("Access to your Google mailbox has ended.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect again" })).toHaveProperty("disabled", false);
  });

  it("disables the connection when the server does not have credentials", () => {
    render(
      <EmailSettingsScreen
        orgSlug="demo"
        initialTab="email-settings"
        mailboxSettings={{ available: false, mailbox: null, sending: "test" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Connect with Google" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(
      screen.getByText("Your administrator has not set up the Google connection yet."),
    ).toBeTruthy();
    expect(
      screen.getByText("Trial stage: mail can be sent only to the allowed test address."),
    ).toBeTruthy();
  });
});
