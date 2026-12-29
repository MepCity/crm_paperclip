import { act, cleanup, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { isValidElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access/permissions";
import { PrintContent, PrintLoads } from "@/lib/records/print-content";
import { accountsRelatedLists } from "@/modules/accounts/accounts-related-lists";
import { contactsRelatedLists } from "@/modules/contacts/contacts-related-lists";
import { dealsRelatedLists } from "@/modules/deals/deals-related-lists";
import { createLeadsRelatedLists } from "@/modules/leads/leads-related-lists";
import { render } from "@/test/render";
import { recordRecipient } from "../compose/record-compose";
import type { EmailConversation } from "../inbox/view-model";
import { emailsCard } from "./emails-card";
import { EmailsRecordCard } from "./emails-record-card";
import { EMAIL_CARD_TABS, EMPTY_STATE_TEXT, emptyEmailRecordCardFixture } from "./fixtures";
import type { EmailRecordCardLoader, EmailRecordPage } from "./types";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const sampleConversations: EmailConversation[] = [
  {
    id: "conv-1",
    folder: "inbox",
    subject: "Contract discussion",
    snippet: "Let's review the updated contract terms.",
    unread: true,
    messages: [
      {
        id: "msg-1",
        from: { name: "Alice Smith", address: "alice@example.com" },
        to: [{ name: "Alex Morgan", address: "alex@example.com" }],
        cc: [],
        date: "2026-10-21T10:00:00Z",
        body: "Let's review the updated contract terms.",
        attachments: [],
      },
    ],
  },
  {
    id: "conv-2",
    folder: "inbox",
    subject: "Product roadmap update",
    snippet: "Here is the timeline for Q4 delivery.",
    unread: false,
    messages: [
      {
        id: "msg-2",
        from: { name: "Bob Jones", address: "bob@example.com" },
        to: [{ name: "Alex Morgan", address: "alex@example.com" }],
        cc: [],
        date: "2026-10-20T14:30:00Z",
        body: "Here is the timeline for Q4 delivery.",
        attachments: [],
      },
    ],
  },
];

afterEach(cleanup);

it("shows all messages on paper, where nobody can ask for more", async () => {
  const [first, second] = sampleConversations;
  if (!first || !second) throw new Error("Missing messages");
  const loader: EmailRecordCardLoader = async (_module, _id, { after }) =>
    after ? { conversations: [second] } : { conversations: [first], next: "older" };
  const load = vi.fn();
  render(
    <PrintContent.Provider value={true}>
      <PrintLoads.Provider value={load}>
        <EmailsRecordCard parentModule="Leads" recordId="lead-1" loader={loader} />
      </PrintLoads.Provider>
    </PrintContent.Provider>,
  );
  expect(await screen.findByText(second.subject)).toBeTruthy();
  expect(screen.getByText(first.subject)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  expect(load.mock.calls.at(0)?.[1]).toBe("loading");
  expect(load.mock.calls.at(-1)?.[1]).toBe("ready");
});

describe("EmailsRecordCard component", () => {
  it("opens compose with the record email prefilled", async () => {
    render(
      <EmailsRecordCard parentModule="Contacts" recipient={{ address: "record@example.com" }} />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Compose Email" }));
    const to = screen.getByRole("list", { name: "To recipients" });
    expect(within(to).getByRole("listitem").textContent).toBe("record@example.com");
  });

  it("offers no compose button to a person who may not send email", () => {
    const flags = { sendEmail: false };
    render(
      <PermissionsProvider
        permissions={{ modules: { Contacts: flags } } as unknown as ClientPermissions}
      >
        <EmailsRecordCard parentModule="Contacts" />
      </PermissionsProvider>,
    );
    expect(screen.queryByRole("button", { name: "Compose Email" })).toBeNull();
  });

  it("renders tabs Mails, Drafts, Scheduled with Mails selected first and empty state", () => {
    render(<EmailsRecordCard parentModule="Contacts" />);

    const tablist = screen.getByRole("tablist", { name: "Email folders" });
    expect(tablist).toBeTruthy();

    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Mails", "Drafts", "Scheduled"]);

    const mailsTab = within(tablist).getByRole("tab", { name: "Mails" });
    const draftsTab = within(tablist).getByRole("tab", { name: "Drafts" });
    const scheduledTab = within(tablist).getByRole("tab", { name: "Scheduled" });

    expect(mailsTab.getAttribute("aria-selected")).toBe("true");
    expect(draftsTab.getAttribute("aria-selected")).toBe("false");
    expect(scheduledTab.getAttribute("aria-selected")).toBe("false");

    const empty = screen.getByText(EMPTY_STATE_TEXT);
    expect(empty).toBeTruthy();
    expect(empty.getAttribute("data-part")).toBe("empty");
  });

  it("asks for the record's drafts only once the Drafts tab is opened", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
    vi.stubGlobal("fetch", fetchMock);
    window.history.pushState({}, "", "/crm/test-org/tab/Contacts/c-1");
    const draftCalls = () =>
      fetchMock.mock.calls.filter((call) =>
        String((call as unknown[])[0]).includes("/mail/drafts"),
      );
    try {
      render(<EmailsRecordCard parentModule="Contacts" recordId="c-1" />);
      await act(async () => {});
      expect(draftCalls()).toHaveLength(0);

      await user.click(screen.getByRole("tab", { name: "Drafts" }));
      expect(await screen.findByText(EMPTY_STATE_TEXT)).toBeTruthy();
      expect(draftCalls()).toHaveLength(1);
    } finally {
      window.history.pushState({}, "", "/");
      vi.unstubAllGlobals();
    }
  });

  it("switches tabs on click with local state and shows empty state in each tab", async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    render(<EmailsRecordCard parentModule="Contacts" onTabChange={onTabChange} />);

    const tablist = screen.getByRole("tablist", { name: "Email folders" });
    const mailsTab = within(tablist).getByRole("tab", { name: "Mails" });
    const draftsTab = within(tablist).getByRole("tab", { name: "Drafts" });
    const scheduledTab = within(tablist).getByRole("tab", { name: "Scheduled" });

    // Initial state: Mails
    expect(mailsTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeTruthy();

    // Click Drafts
    await user.click(draftsTab);
    expect(draftsTab.getAttribute("aria-selected")).toBe("true");
    expect(mailsTab.getAttribute("aria-selected")).toBe("false");
    expect(scheduledTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeTruthy();
    expect(onTabChange).toHaveBeenCalledWith("drafts");

    // Click Scheduled
    await user.click(scheduledTab);
    expect(scheduledTab.getAttribute("aria-selected")).toBe("true");
    expect(draftsTab.getAttribute("aria-selected")).toBe("false");
    expect(mailsTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeTruthy();
    expect(onTabChange).toHaveBeenCalledWith("scheduled");

    // Click back to Mails
    await user.click(mailsTab);
    expect(mailsTab.getAttribute("aria-selected")).toBe("true");
    expect(scheduledTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeTruthy();
    expect(onTabChange).toHaveBeenCalledWith("mails");
  });

  it("renders subtabRowEndControl when provided", () => {
    render(
      <EmailsRecordCard
        parentModule="Accounts"
        subtabRowEndControl={{
          id: "sent-mail-source",
          label: "Sent",
          type: "select",
          moduleKey: "M10",
        }}
      />,
    );

    const sentBtn = screen.getByRole("button", { name: "Sent" });
    expect(sentBtn).toBeTruthy();
    expect(sentBtn.getAttribute("data-later-module")).toBe("M10");
  });

  it("shows loading state while loader is unresolved", async () => {
    const pending = deferred<EmailRecordPage>();
    const loader = vi.fn<EmailRecordCardLoader>(() => pending.promise);
    render(<EmailsRecordCard parentModule="Contacts" recordId="rec-1" loader={loader} />);

    expect(loader).toHaveBeenCalledWith("Contacts", "rec-1", { waiting: false });
    const statusEl = screen.getByRole("status");
    expect(statusEl.textContent).toBe("Loading emails...");
    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();

    await act(async () => pending.resolve({ conversations: [] }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeTruthy();
  });

  it("shows error state with inbox error text pattern when loader rejects", async () => {
    const loader = vi.fn<EmailRecordCardLoader>().mockRejectedValue(new Error("network failure"));
    render(<EmailsRecordCard parentModule="Contacts" loader={loader} />);

    const alertEl = await screen.findByRole("alert");
    expect(alertEl.textContent).toBe("Unable to load emails");
    expect(screen.queryByText("network failure")).toBeNull();
    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
  });

  it("shows empty state when loader resolves with empty list", async () => {
    const loader = vi.fn<EmailRecordCardLoader>().mockResolvedValue({ conversations: [] });
    render(<EmailsRecordCard parentModule="Contacts" loader={loader} />);

    const empty = await screen.findByText(EMPTY_STATE_TEXT);
    expect(empty).toBeTruthy();
    expect(empty.getAttribute("data-part")).toBe("empty");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a card without a record asks for nothing and shows the empty state at once", async () => {
    render(<EmailsRecordCard parentModule="Contacts" />);
    const empty = screen.getByText(EMPTY_STATE_TEXT);
    expect(empty).toBeTruthy();
    expect(empty.getAttribute("data-part")).toBe("empty");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders conversation list with sender, subject, snippet, date and unread in bold", async () => {
    const loader = vi
      .fn<EmailRecordCardLoader>()
      .mockResolvedValue({ conversations: sampleConversations });
    render(<EmailsRecordCard parentModule="Contacts" loader={loader} />);

    const list = await screen.findByRole("list", { name: "Emails list" });
    expect(list).toBeTruthy();

    // Unread row
    const unreadRow = screen.getByRole("button", { name: /Contract discussion/ });
    expect(unreadRow.textContent).toContain("Alice Smith");
    expect(unreadRow.textContent).toContain("Contract discussion");
    expect(unreadRow.textContent).toContain("Let's review the updated contract terms.");
    expect(unreadRow.textContent).toContain("Unread");
    expect(unreadRow.className).toContain("font-semibold");

    // Read row
    const readRow = screen.getByRole("button", { name: /Product roadmap update/ });
    expect(readRow.textContent).toContain("Bob Jones");
    expect(readRow.textContent).toContain("Product roadmap update");
    expect(readRow.textContent).toContain("Here is the timeline for Q4 delivery.");
    expect(readRow.textContent).not.toContain("Unread");
    expect(readRow.className).toContain("font-normal");
  });

  /** Answers the mail routes of the browser and keeps what was asked. */
  function stubMail(answer: (url: URL, method: string) => unknown) {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "https://crm.test");
        const method = init?.method ?? "GET";
        calls.push({
          method,
          path: url.pathname.replace("/crm/v2.2/mail", "") + url.search,
          ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
        });
        return Response.json(answer(url, method) ?? { data: {} });
      }),
    );
    window.history.pushState({}, "", "/crm/test-org/tab/Contacts/c-1");
    return calls;
  }
  afterEach(() => {
    window.history.pushState({}, "", "/");
    vi.unstubAllGlobals();
  });
  const [own, second] = sampleConversations as [EmailConversation, EmailConversation];
  const shared = { ...second, unread: false, owner: { name: "Dana Cole", former: true } };

  it("lists the record's mail from the service, page by page", async () => {
    const user = userEvent.setup();
    const calls = stubMail((url) =>
      url.searchParams.has("after")
        ? { connected: true, data: [shared] }
        : { connected: true, data: [own], next: "p2" },
    );
    render(<EmailsRecordCard parentModule="Quotes" recordId="c-1" />);
    await screen.findByRole("button", { name: /Contract discussion/ });
    await user.click(screen.getByRole("button", { name: "Load more" }));
    const row = await screen.findByRole("button", { name: /Product roadmap update/ });
    expect(row.textContent).toContain("Dana Cole");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(calls.map(({ path }) => path)).toEqual([
      "/conversations?module=Quotes&recordId=c-1",
      "/conversations?module=Quotes&recordId=c-1&after=p2",
    ]);
  });

  it("opens a message, and marks only the reader's own as read", async () => {
    const user = userEvent.setup();
    const calls = stubMail(() => ({ connected: true, data: [{ ...shared, unread: true }, own] }));
    render(<EmailsRecordCard parentModule="Contacts" recordId="c-1" />);
    await user.click(await screen.findByRole("button", { name: /Product roadmap update/ }));
    let dialog = screen.getByRole("dialog", { name: "Product roadmap update" });
    expect(dialog.textContent).toContain(
      "From the mailbox of Dana Cole, who is no longer a member",
    );
    expect(within(dialog).queryByRole("button", { name: /Mark as|Star|Share/ })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(calls.filter(({ method }) => method !== "GET")).toEqual([]);

    await user.click(screen.getByRole("button", { name: /Contract discussion/ }));
    dialog = screen.getByRole("dialog", { name: "Contract discussion" });
    expect(await within(dialog).findByRole("button", { name: "Mark as unread" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Share on records" }));
    expect(await within(dialog).findByRole("button", { name: "Stop sharing" })).toBeTruthy();
    expect(calls.filter(({ method }) => method !== "GET")).toEqual([
      { method: "PATCH", path: "/messages", body: { ids: ["msg-1"], unread: false } },
      { method: "PATCH", path: "/messages/msg-1/sharing", body: { shared: true } },
    ]);
  });

  it("asks for what waits to be sent under Scheduled, and says it was not sent", async () => {
    const user = userEvent.setup();
    const calls = stubMail((url) => ({
      connected: true,
      data:
        url.searchParams.get("folder") === "scheduled"
          ? [{ ...shared, folder: "scheduled", state: "failed" }]
          : [own],
    }));
    render(<EmailsRecordCard parentModule="Contacts" recordId="c-1" />);
    await screen.findByRole("button", { name: /Contract discussion/ });
    await user.click(screen.getByRole("tab", { name: "Scheduled" }));
    const row = await screen.findByRole("button", { name: /Product roadmap update/ });
    expect(row.textContent).toContain("Not sent");
    expect(screen.queryByRole("button", { name: /Contract discussion/ })).toBeNull();
    expect(calls.at(-1)?.path).toBe("/conversations?module=Contacts&recordId=c-1&folder=scheduled");
    await user.click(screen.getByRole("tab", { name: "Mails" }));
    expect(await screen.findByRole("button", { name: /Contract discussion/ })).toBeTruthy();
  });

  it("supports load prop as an alias for loader", async () => {
    const load = vi
      .fn<EmailRecordCardLoader>()
      .mockResolvedValue({ conversations: sampleConversations });
    render(<EmailsRecordCard parentModule="Deals" recordId="deal-99" load={load} />);

    expect(load).toHaveBeenCalledWith("Deals", "deal-99", { waiting: false });
    expect(await screen.findByRole("list", { name: "Emails list" })).toBeTruthy();
  });
});

describe("recordRecipient", () => {
  it("uses the record's own address, then its contact, else nobody", () => {
    expect(recordRecipient({ Email: " a@b.co ", Contact_Name: { id: "1" } })).toEqual({
      address: "a@b.co",
    });
    expect(recordRecipient({ Contact_Name: { id: "1", name: "Ada" } })).toEqual({
      person: { module: "Contacts", id: "1" },
    });
    expect(recordRecipient({ Who_Id: { id: "2", module: "Leads" } })).toEqual({
      person: { module: "Leads", id: "2" },
    });
    expect(recordRecipient({ Account_Name: "Acme" })).toBeNull();
  });
});

describe("emailsCard factory", () => {
  it("returns a renderCard function that produces an EmailsRecordCard element", () => {
    const supportedModules = ["Leads", "Contacts", "Accounts", "Deals"] as const;

    for (const mod of supportedModules) {
      const renderCard = emailsCard(mod);
      expect(typeof renderCard).toBe("function");

      const element = renderCard({
        record: { id: "rec-test", fields: { Email: "person@example.com" } },
        orgSlug: "org-1",
        recordPath: () => "#",
        definition: {
          id: "emails",
          title: "Emails",
          moduleKey: "M10",
          order: 4,
          targetId: "related-list-emails",
        },
      });

      expect(isValidElement(element)).toBe(true);
      if (isValidElement(element)) {
        expect(element.type).toBe(EmailsRecordCard);
        expect((element.props as Record<string, unknown>).parentModule).toBe(mod);
        expect((element.props as Record<string, unknown>).recordId).toBe("rec-test");
        expect((element.props as Record<string, unknown>).recipient).toEqual({
          address: "person@example.com",
        });
        expect((element.props as Record<string, unknown>).targetId).toBe("related-list-emails");
      }
    }
  });

  it("passes custom loader when provided to emailsCard", () => {
    const customLoader: EmailRecordCardLoader = async () => ({ conversations: [] });
    const renderCard = emailsCard("Leads", customLoader);
    const element = renderCard({
      record: { id: "rec-test", fields: {} },
      orgSlug: "org-1",
      recordPath: () => "#",
      definition: {
        id: "emails",
        title: "Emails",
        moduleKey: "M10",
        order: 4,
        targetId: "related-list-emails",
      },
    });

    expect(isValidElement(element)).toBe(true);
    if (isValidElement(element)) {
      expect((element.props as Record<string, unknown>).loader).toBe(customLoader);
    }
  });

  it("fixture matches expected defaults", () => {
    expect(emptyEmailRecordCardFixture.activeTab).toBe("mails");
    expect(emptyEmailRecordCardFixture.tabs).toEqual(EMAIL_CARD_TABS);
    expect(emptyEmailRecordCardFixture.emptyStateText).toBe("No records found");
    expect(emptyEmailRecordCardFixture.composeTooltip).toBe(
      "Available when a mailbox is connected",
    );
    expect(emptyEmailRecordCardFixture.composeDisabled).toBe(true);
  });

  it("every supported module mounts the emails card with renderCard", () => {
    const listMap = {
      Leads: createLeadsRelatedLists(),
      Contacts: contactsRelatedLists,
      Accounts: accountsRelatedLists,
      Deals: dealsRelatedLists,
    };
    for (const [mod, lists] of Object.entries(listMap)) {
      const emails = lists.find((c) => c.id === "emails");
      expect(emails, `${mod} emails card`).toBeDefined();
      expect(emails?.renderCard, `${mod} renderCard`).toBeDefined();
      expect(emails?.moduleKey).toBe("M10");
      expect(emails?.targetId).toBe("related-list-emails");
    }
  });
});
