import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { inboxFixture } from "./fixture";
import { InboxScreen } from "./inbox-screen";
import type { EmailFolder } from "./view-model";

function InteractiveInbox() {
  const [folder, setFolder] = useState<EmailFolder>("inbox");
  const [message, setMessage] = useState<string | null>(null);
  return (
    <InboxScreen
      model={inboxFixture}
      folderParam={folder}
      messageParam={message}
      onNavigate={(next, id) => {
        setFolder(next);
        setMessage(id ?? null);
      }}
    />
  );
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

test("folder names follow the Turkish interface language", () => {
  render(
    <LanguageProvider language="tr">
      <InteractiveInbox />
    </LanguageProvider>,
  );
  expect(screen.getByRole("button", { name: "Gelen Kutusu 6" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Gönderilenler 2" })).toBeTruthy();
});

test("folder counts come from the model; switching clears the selected conversation", () => {
  render(<InteractiveInbox />);
  expect(screen.getByRole("heading", { name: "Select a message" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Inbox 6" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", { name: /Project overview/ }));
  expect(screen.getByRole("heading", { name: "Project overview" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sent 2" }));
  expect(screen.getByRole("heading", { name: "Select a message" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Project overview/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Planning summary/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Drafts 0" }));
  // Drafts are the stored ones of this person, not mailbox messages.
  expect(screen.queryByRole("button", { name: /Planning summary/ })).toBeNull();
});

test("only the last thread message starts open; earlier messages expand and collapse", () => {
  render(<InteractiveInbox />);
  fireEvent.click(screen.getByRole("button", { name: /Project overview/ }));
  const reader = screen.getByRole("region", { name: "Reading pane" });
  const toggles = within(reader)
    .getAllByRole("button")
    .filter((button) => button.hasAttribute("aria-expanded"));
  expect(toggles.map((toggle) => toggle.getAttribute("aria-expanded"))).toEqual([
    "false",
    "false",
    "false",
    "true",
  ]);
  expect(within(reader).getByText("project-overview.pdf")).toBeTruthy();
  expect(within(reader).getByText("Casey Reed <casey@example.com>")).toBeTruthy();
  const first = toggles[0];
  if (!first) throw new Error("Missing first thread message");
  fireEvent.click(first);
  expect(first.getAttribute("aria-expanded")).toBe("true");
  expect(
    within(reader).getByText("Could you share an overview of the proposed work?"),
  ).toBeTruthy();
  fireEvent.click(first);
  expect(first.getAttribute("aria-expanded")).toBe("false");
});

test("empty folder and disconnected mailbox have distinct states", () => {
  const view = render(<InteractiveInbox />);
  fireEvent.click(screen.getByRole("button", { name: "Scheduled 0" }));
  expect(screen.getByRole("heading", { name: "No messages in Scheduled" })).toBeTruthy();
  view.unmount();
  render(
    <InboxScreen
      model={{ connected: false, conversations: [] }}
      folderParam="inbox"
      messageParam="conversation-1"
      onNavigate={vi.fn()}
    />,
  );
  expect(screen.getByRole("heading", { name: "No mailbox connected" })).toBeTruthy();
  // Drafts can be written without a mailbox, so the folders stay.
  expect(screen.getByRole("button", { name: "Drafts 0" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Compose" })).toBeTruthy();
});

test("query selection is restricted to the selected folder and handles invalid values", () => {
  const view = render(
    <InboxScreen
      model={inboxFixture}
      folderParam="sent"
      messageParam="conversation-1"
      onNavigate={vi.fn()}
    />,
  );
  expect(screen.getByRole("heading", { name: "Select a message" })).toBeTruthy();
  view.rerender(
    <InboxScreen
      model={inboxFixture}
      folderParam="unknown"
      messageParam="missing"
      onNavigate={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Inbox 6" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("heading", { name: "Select a message" })).toBeTruthy();
});

test("shows why queued mail was cancelled after the mailbox was disconnected", () => {
  const [message] = inboxFixture.conversations;
  if (!message) throw new Error("Missing sample conversation");
  render(
    <InboxScreen
      model={{
        connected: false,
        conversations: [{ ...message, folder: "scheduled", state: "mailbox_disconnected" }],
      }}
      folderParam="scheduled"
      messageParam={message.id}
      onNavigate={vi.fn()}
    />,
  );
  expect(screen.getByRole("note").textContent).toContain(
    "The mailbox was disconnected before this email could be sent.",
  );
});
