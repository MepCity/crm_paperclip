import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PrintContent, PrintLoads } from "@/lib/records/print-content";
import type { MailDraftSummary } from "@/modules/emails/compose/drafts-port";
import type { EmailConversation } from "@/modules/emails/inbox/view-model";
import { EmailsRecordCard } from "@/modules/emails/record-card/emails-record-card";
import { render } from "@/test/render";
import { usePrintReadiness } from "./print-readiness";
import { PrintToolbar } from "./print-toolbar";

const drafts = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/modules/emails/compose/drafts-port", async (original) => ({
  ...(await original<typeof import("@/modules/emails/compose/drafts-port")>()),
  createMemoryDraftsPort: () => drafts,
}));

const print = vi.fn();
beforeEach(() => {
  print.mockReset();
  drafts.list.mockReset().mockResolvedValue([]);
  vi.stubGlobal("print", print);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Page({ children }: { children?: ReactNode }) {
  const { report, toolbar } = usePrintReadiness();
  return (
    <>
      <PrintToolbar title="Sample" moduleLabel="Account" {...toolbar} />
      <PrintContent.Provider value={true}>
        <PrintLoads.Provider value={report}>{children}</PrintLoads.Provider>
      </PrintContent.Provider>
    </>
  );
}
function show(children: ReactNode) {
  const client = new QueryClient();
  const page = (inside: ReactNode) => (
    <QueryClientProvider client={client}>
      <Page>{inside}</Page>
    </QueryClientProvider>
  );
  const { rerender } = render(page(children));
  return (inside: ReactNode) => rerender(page(inside));
}
const button = () => screen.getByRole("button", { name: "Print" }) as HTMLButtonElement;
const ready = () => waitFor(() => expect(button().disabled).toBe(false));

const conversation: EmailConversation = {
  ...{ id: "one", folder: "inbox", subject: "Offer", snippet: "Text", unread: false },
  messages: [
    {
      ...{ id: "message", to: [], cc: [], body: "Text", attachments: [] },
      from: { name: "Sender", address: "sender@example.test" },
      date: "2026-10-21T10:00:00Z",
    },
  ],
};
const draft = {
  ...{ id: "draft", to: "sender@example.test", subject: "Reply", bodyHtml: "<p>Text</p>" },
  ...{ updatedAt: "2026-10-21T10:00:00Z", attachmentCount: 0 },
} as MailDraftSummary;

test.each([
  ["empty", false],
  ["filled", true],
])("prints with every tab of the e-mail card, %s", async (_what, filled) => {
  const user = userEvent.setup();
  drafts.list.mockResolvedValue(filled ? [draft] : []);
  const loader = vi.fn(async () => ({ conversations: filled ? [conversation] : [] }));
  show(<EmailsRecordCard parentModule="Accounts" recordId="1" loader={loader} />);
  await ready();
  const texts = { Drafts: "Reply", Scheduled: "Offer", Mails: "Offer" };
  for (const [index, [tab, text]] of Object.entries(texts).entries()) {
    await user.click(screen.getByRole("tab", { name: tab }));
    expect(await screen.findByText(filled ? text : "No records found")).toBeTruthy();
    await ready();
    await user.click(button());
    expect(print).toHaveBeenCalledTimes(index + 1);
  }
});

test("waits for the drafts that it shows and tells when they cannot be loaded", async () => {
  let fail = (_reason: Error) => {};
  drafts.list.mockReturnValue(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  const loader = async () => ({ conversations: [] });
  show(
    <EmailsRecordCard parentModule="Accounts" recordId="1" loader={loader} initialTab="drafts" />,
  );
  expect(button().disabled).toBe(true);
  await act(async () => fail(new Error("Unavailable")));
  expect(await screen.findByText("Unable to load records.")).toBeTruthy();
  expect(button().disabled).toBe(true);
});

test.each(["mails", "scheduled", "drafts"] as const)(
  "does not wait for a card that is gone while its tab %s loads",
  async (initialTab) => {
    const never = new Promise<never>(() => {});
    drafts.list.mockReturnValue(never);
    const change = show(
      <EmailsRecordCard
        parentModule="Accounts"
        recordId="1"
        loader={() => never}
        initialTab={initialTab}
      />,
    );
    expect(button().disabled).toBe(true);
    change(null);
    await ready();
  },
);
