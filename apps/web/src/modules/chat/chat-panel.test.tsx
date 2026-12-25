import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { InvitationActionState } from "@/components/members/invitation-state";
import { ChatBottomBar } from "@/components/shell/chat-bottom-bar";
import { render } from "@/test/render";
import { ChatPanel } from "./chat-panel";
import { type ChatDataSource, EmptyChatDataSource } from "./data";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const user = { name: "Current User", initials: "CU" };

function createMockDataSource(overrides?: Partial<ChatDataSource>): ChatDataSource {
  const ds = new EmptyChatDataSource();
  ds.canInvite = true;
  if (overrides) {
    Object.assign(ds, overrides);
  }
  return ds;
}

describe("ChatPanel", () => {
  test("renders header with user identity, presence dot and initial status", () => {
    const ds = createMockDataSource();
    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Current User")).toBeTruthy();
    expect(screen.getByText("CU")).toBeTruthy();
    expect(screen.getByTestId("chat-presence-trigger")).toBeTruthy();
    expect(screen.getByText("Available")).toBeTruthy();
  });

  test("toggles presence menu and updates status when clicked", async () => {
    const ds = createMockDataSource();
    const setPresenceSpy = vi.spyOn(ds, "setPresence");
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    // Open presence menu
    await userEv.click(screen.getByTestId("chat-presence-trigger"));
    expect(screen.getByTestId("chat-presence-menu")).toBeTruthy();

    // Select 'busy'
    await userEv.click(screen.getByTestId("chat-presence-busy"));
    expect(setPresenceSpy).toHaveBeenCalledWith("busy");
    expect(screen.getByText("Busy")).toBeTruthy();
    expect(screen.queryByTestId("chat-presence-menu")).toBeNull();
  });

  test("toggles maximize mode when enlarge button or backdrop is clicked", async () => {
    const ds = createMockDataSource();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("chat-panel");
    expect(panel.className).not.toContain("chat-panel-maximized");

    // Click maximize
    await userEv.click(screen.getByTestId("chat-maximize"));
    expect(panel.className).toContain("chat-panel-maximized");

    // Click backdrop to restore
    const backdrop = document.querySelector(".chat-panel-backdrop");
    expect(backdrop).toBeTruthy();
    if (backdrop) {
      await userEv.click(backdrop);
    }
    expect(panel.className).not.toContain("chat-panel-maximized");
  });

  test("calls onClose when minimize button is clicked", async () => {
    const ds = createMockDataSource();
    const onClose = vi.fn();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={onClose}
        onDestinationChange={vi.fn()}
      />,
    );

    await userEv.click(screen.getByTestId("chat-minimize"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("switches between primary tab and unread tab", async () => {
    const ds = createMockDataSource();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Start a conversation with your team members or create a channel."),
    ).toBeTruthy();
    expect(screen.queryByTestId("chat-unread-empty")).toBeNull();

    // Click Unread tab
    await userEv.click(screen.getByTestId("chat-tab-unread"));
    expect(screen.getByTestId("chat-unread-empty")).toBeTruthy();
    expect(screen.getByText("No unread chats")).toBeTruthy();

    // Click Recent tab
    await userEv.click(screen.getByTestId("chat-tab-recent"));
    expect(
      screen.getByText("Start a conversation with your team members or create a channel."),
    ).toBeTruthy();
    expect(screen.queryByTestId("chat-unread-empty")).toBeNull();
  });

  test("renders My Pins empty state and handles +Add Chats", async () => {
    const ds = createMockDataSource();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="pins"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-pins-empty")).toBeTruthy();
    expect(screen.getByText("Pin your favorite chats to keep them at hand.")).toBeTruthy();
    const addChatsBtn = screen.getByTestId("chat-add-chats");
    expect(addChatsBtn).toBeTruthy();

    await userEv.click(addChatsBtn);
    expect(screen.getByTestId("chat-picker-dialog")).toBeTruthy();
  });

  test("renders Contacts empty state and category dropdown", async () => {
    const ds = createMockDataSource();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="contacts"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-contacts-empty")).toBeTruthy();
    expect(
      screen.getByText("Enter an email address in the search box to invite a new user."),
    ).toBeTruthy();

    // Open category dropdown
    await userEv.click(screen.getByTestId("chat-category-caret"));
    expect(screen.getByTestId("chat-contact-categories")).toBeTruthy();

    // Switch to Recent
    await userEv.click(screen.getByTestId("chat-category-recent"));
    expect(screen.queryByTestId("chat-contact-categories")).toBeNull();
  });

  test("shows Invite row in Contacts when searching an email address", async () => {
    const ds = createMockDataSource();
    const inviteAction = vi.fn(async (): Promise<InvitationActionState> => ({ status: "idle" }));
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="contacts"
        user={user}
        dataSource={ds}
        inviteAction={inviteAction}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    const searchInput = screen.getByTestId("chat-search");
    await userEv.type(searchInput, "someone@company.test");

    const inviteRow = screen.getByTestId("chat-email-invite-row");
    expect(inviteRow).toBeTruthy();
    expect(inviteRow.textContent).toContain("someone@company.test");

    // Click invite row -> opens Invite dialog with prefilled email
    await userEv.click(inviteRow);
    const dialog = screen.getByTestId("chat-invite-dialog");
    expect(dialog).toBeTruthy();
    const emailField = within(dialog).getByRole("textbox", { name: "Email Address" });
    expect((emailField as HTMLInputElement).value).toBe("someone@company.test");

    // Cancel closes dialog
    await userEv.click(screen.getByTestId("chat-invite-cancel"));
    expect(screen.queryByTestId("chat-invite-dialog")).toBeNull();
  });

  test("opens Quick Actions menu and the member pickers", async () => {
    const ds = createMockDataSource();
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    // Click Quick Actions FAB
    const fab = screen.getByTestId("chat-quick-actions-fab");
    await userEv.click(fab);

    const menu = screen.getByTestId("chat-quick-actions-menu");
    expect(menu).toBeTruthy();

    // Direct message
    await userEv.click(screen.getByTestId("chat-qa-direct"));
    expect(screen.getByTestId("chat-picker-dialog")).toBeTruthy();
    expect(screen.queryByTestId("chat-group-name")).toBeNull();
    expect(screen.queryByTestId("chat-quick-actions-menu")).toBeNull();
    await userEv.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("chat-picker-dialog")).toBeNull());

    // Reopen and try group
    await userEv.click(fab);
    await userEv.click(screen.getByTestId("chat-qa-group"));
    expect(screen.getByTestId("chat-group-name")).toBeTruthy();
    await userEv.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("chat-picker-dialog")).toBeNull());

    // Reopen and try channel
    await userEv.click(fab);
    await userEv.click(screen.getByTestId("chat-qa-channel"));
    expect(screen.queryByTestId("chat-quick-actions-menu")).toBeNull();
  });

  test("submits Invite People dialog successfully", async () => {
    const ds = createMockDataSource();
    const inviteAction = vi.fn(
      async (): Promise<InvitationActionState> => ({
        status: "success",
        inviteUrl: "https://crm.local/invite/abc-123",
      }),
    );
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        inviteAction={inviteAction}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    // Open Quick Actions
    await userEv.click(screen.getByTestId("chat-quick-actions-fab"));
    await userEv.click(screen.getByTestId("chat-qa-invite"));

    const dialog = screen.getByTestId("chat-invite-dialog");
    expect(dialog).toBeTruthy();

    const emailInput = within(dialog).getByRole("textbox", { name: "Email Address" });
    await userEv.type(emailInput, "newuser@example.test");
    await userEv.click(within(dialog).getByRole("button", { name: "Send Invites" }));

    await waitFor(() => {
      expect(screen.getByText("Invitation sent successfully.")).toBeTruthy();
    });
    expect(screen.getByText("https://crm.local/invite/abc-123")).toBeTruthy();
  });

  test("closes Invite People dialog on Escape and returns focus", async () => {
    const ds = createMockDataSource();
    const inviteAction = vi.fn(async (): Promise<InvitationActionState> => ({ status: "idle" }));
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        inviteAction={inviteAction}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    const fab = screen.getByTestId("chat-quick-actions-fab");
    await userEv.click(fab);
    const inviteBtn = screen.getByTestId("chat-qa-invite");
    await userEv.click(inviteBtn);

    const dialog = screen.getByTestId("chat-invite-dialog");
    expect(dialog).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Press Escape to dismiss
    await userEv.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("chat-invite-dialog")).toBeNull();
    });
    // Focus returns gracefully to FAB
    await waitFor(() => {
      expect(document.activeElement).toBe(fab);
    });
  });

  test("renders server error alert when invitation action fails", async () => {
    const ds = createMockDataSource();
    const inviteAction = vi.fn(
      async (): Promise<InvitationActionState> => ({
        status: "error",
        message: "This email address has already been invited.",
      }),
    );
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        inviteAction={inviteAction}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    await userEv.click(screen.getByTestId("chat-quick-actions-fab"));
    await userEv.click(screen.getByTestId("chat-qa-invite"));

    const dialog = screen.getByTestId("chat-invite-dialog");
    const emailInput = within(dialog).getByRole("textbox", { name: "Email Address" });
    await userEv.type(emailInput, "existing@example.test");
    await userEv.click(within(dialog).getByRole("button", { name: "Send Invites" }));

    await waitFor(() => {
      expect(screen.getByText("This email address has already been invited.")).toBeTruthy();
    });
  });

  test("prevents duplicate submit and shows pending state during slow invite action", async () => {
    const ds = createMockDataSource();
    let resolveAction: (state: InvitationActionState) => void = () => {};
    const inviteAction = vi.fn(
      () =>
        new Promise<InvitationActionState>((resolve) => {
          resolveAction = resolve;
        }),
    );
    const userEv = userEvent.setup();

    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        inviteAction={inviteAction}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    await userEv.click(screen.getByTestId("chat-quick-actions-fab"));
    await userEv.click(screen.getByTestId("chat-qa-invite"));

    const dialog = screen.getByTestId("chat-invite-dialog");
    const emailInput = within(dialog).getByRole("textbox", { name: "Email Address" });
    await userEv.type(emailInput, "pending@example.test");

    const submitBtn = within(dialog).getByRole("button", { name: "Send Invites" });
    await userEv.click(submitBtn);

    // Initial submission started
    expect(inviteAction).toHaveBeenCalledTimes(1);

    // Verify pending attribute on the submit button while promise is in-flight
    await waitFor(() => {
      expect(
        submitBtn.hasAttribute("data-pending") || (submitBtn as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    // Attempt second submit while action is still in flight
    await userEv.click(submitBtn);
    expect(inviteAction).toHaveBeenCalledTimes(1);

    // Resolve action
    resolveAction({ status: "success", inviteUrl: "https://crm.local/invite/slow" });
    await waitFor(() => {
      expect(screen.getByText("Invitation sent successfully.")).toBeTruthy();
    });
    expect(inviteAction).toHaveBeenCalledTimes(1);
  });

  test("search row contains advanced search button inside search box", () => {
    const ds = createMockDataSource();
    render(
      <ChatPanel
        destination="chats"
        user={user}
        dataSource={ds}
        onClose={vi.fn()}
        onDestinationChange={vi.fn()}
      />,
    );

    const searchBox = screen.getByTestId("chat-search");
    const advBtn = screen.getByTestId("chat-advanced-search-btn");
    expect(advBtn).toBeTruthy();
    expect(searchBox.parentElement?.contains(advBtn)).toBe(true);
  });

  test("data source contract includes empty conversations list", () => {
    const ds = new EmptyChatDataSource();
    expect(Array.isArray(ds.conversations)).toBe(true);
    expect(ds.conversations).toHaveLength(0);
  });
});

describe("ChatBottomBar", () => {
  test("renders the three footer entries and badges", () => {
    render(<ChatBottomBar user={user} counts={{ chats: 3, channels: 5, threads: 7, pins: 1 }} />);

    expect(screen.getByTestId("chat-footer-pins")).toBeTruthy();
    expect(screen.getByTestId("chat-footer-chats")).toBeTruthy();
    // Channels stand among the chats; neither they nor the threads have an entry of their own.
    expect(screen.queryByTestId("chat-footer-channels")).toBeNull();
    expect(screen.queryByTestId("chat-footer-threads")).toBeNull();
    expect(screen.getByTestId("chat-footer-contacts")).toBeTruthy();

    // Chats and channels together
    expect(screen.getByText("8")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.queryByText("7")).toBeNull();
  });

  test("clicking a footer entry opens and closes the ChatPanel", async () => {
    const userEv = userEvent.setup();

    render(<ChatBottomBar user={user} />);

    expect(screen.queryByTestId("chat-panel")).toBeNull();

    // Click Chats
    await userEv.click(screen.getByTestId("chat-footer-chats"));
    expect(await screen.findByTestId("chat-panel")).toBeTruthy();
    expect(
      screen.getByText("Start a conversation with your team members or create a channel."),
    ).toBeTruthy();

    // Clicking Chats again toggles it closed
    await userEv.click(screen.getByTestId("chat-footer-chats"));
    expect(screen.queryByTestId("chat-panel")).toBeNull();

    // Clicking Pins opens with Pins
    await userEv.click(screen.getByTestId("chat-footer-pins"));
    expect(await screen.findByTestId("chat-panel")).toBeTruthy();
    expect(screen.getByTestId("chat-pins-empty")).toBeTruthy();
  });
});
