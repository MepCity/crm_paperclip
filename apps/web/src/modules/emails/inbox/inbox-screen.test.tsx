import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { seedMessageCompose } from "../message-compose";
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
  fireEvent.click(screen.getByRole("button", { name: "Scheduled" }));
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

test("a new compose action starts a separate message while a draft is minimised", () => {
  render(<InteractiveInbox />);
  const open = () => screen.getByRole("button", { name: /^Compose$/ });
  fireEvent.click(open());
  fireEvent.change(screen.getByRole("textbox", { name: "Subject" }), {
    target: { value: "Previous draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
  expect(screen.getByRole("button", { name: "Mail" })).toBeTruthy();
  fireEvent.click(open());
  expect(screen.getByRole("textbox", { name: "Subject" })).toHaveProperty("value", "");
  expect(screen.getByRole("dialog", { name: "Compose Email" }).getAttribute("aria-modal")).toBe(
    "true",
  );
  expect(screen.queryByRole("button", { name: "Mail" })).toBeNull();
});

test("the shared compose controls and restored item use the Turkish labels", () => {
  render(
    <LanguageProvider language="tr">
      <InteractiveInbox />
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "E-posta Yaz" }));
  const dialog = within(screen.getByRole("dialog", { name: "Yeni İleti" }));
  expect(dialog.getByRole("textbox", { name: "Kime" })).toBeTruthy();
  expect(dialog.getByRole("textbox", { name: "Konu" })).toBeTruthy();
  for (const name of ["Ekle Şablon", "Gizli", "Bilgi", "Zamanla", "Gönder"]) {
    expect(dialog.getByRole("button", { name })).toBeTruthy();
  }
  fireEvent.click(dialog.getByRole("button", { name: "Simge durumuna küçült" }));
  expect(screen.getByRole("button", { name: "Posta" })).toBeTruthy();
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

test("loads the open message on demand and blocks remote images until the reader asks", async () => {
  const [conversation] = inboxFixture.conversations;
  const message = conversation?.messages.at(-1);
  if (!conversation || !message) throw new Error("Missing sample message");
  const previous = window.location.href;
  window.history.replaceState(null, "", "/crm/example/tab/Emails");
  const fetcher = vi.fn().mockImplementation(async (input: string, options: RequestInit) => {
    if (input.endsWith("/content")) {
      return Response.json({
        data: {
          body: "Text",
          inbound: true,
          replyTo: [
            { name: "", address: "replies@example.test" },
            { name: "", address: "team@example.test" },
          ],
          bodyHtml: '<p>Text</p><img data-blocked-src="https://example.test/pixel">',
        },
      });
    }
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    return Response.json({ data: [] });
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    render(
      <InboxScreen
        model={{
          connected: true,
          sync: { lastAt: null },
          conversations: [{ ...conversation, messages: [{ ...message, needsContent: true }] }],
        }}
        folderParam="inbox"
        messageParam={conversation.id}
        onNavigate={vi.fn()}
      />,
    );
    expect(screen.getByText("Fetching emails…")).toBeTruthy();
    const show = await screen.findByRole("button", { name: "Show images" });
    const iframe = screen.getByTitle("Reading pane");
    expect(iframe.getAttribute("sandbox")).toBe("allow-popups allow-popups-to-escape-sandbox");
    expect(iframe.classList.contains("h-[60vh]")).toBe(true);
    expect(iframe.classList.contains("min-h-[18rem]")).toBe(true);
    expect(iframe.getAttribute("srcdoc")).not.toContain("example.test/pixel");
    fireEvent.click(show);
    expect(iframe.getAttribute("srcdoc")).toContain('src="https://example.test/pixel"');
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/content"))).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    const to = await screen.findByRole("list", { name: "To recipients" });
    expect(
      within(to)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual(["replies@example.test", "team@example.test"]);
  } finally {
    window.history.replaceState(null, "", previous);
    vi.unstubAllGlobals();
  }
});

test("seeds the reply To field from From when there are no Reply-To addresses", async () => {
  const message = inboxFixture.conversations[0]?.messages[0];
  if (!message) throw new Error("Missing sample message");
  const draft = await seedMessageCompose("reply", { ...message, replyTo: [] }, "", "Subject", "");
  expect(draft.recipient).toEqual({ address: message.from.address });
});
