import type { RecordShare } from "@crm/core/records/record-shares";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import type { SharingAnswer } from "@/lib/record-sharing";
import { render } from "@/test/render";
import { ShareRecordDialog } from "./share-dialog";

const ANSWER: SharingAnswer = {
  type: null,
  ownerFixed: false,
  refusal: null,
  share: null,
  people: {
    user: [
      { id: "u1", name: "Ada" },
      { id: "u2", name: "Bora" },
      ...Array.from({ length: 10 }, (_, index) => ({ id: `x${index}`, name: `Extra ${index}` })),
    ],
    role: [{ id: "r1", name: "Sales" }],
    group: [{ id: "g1", name: "North" }],
  },
};
const SHARE: RecordShare = {
  revision: "rev-1",
  type: "private",
  entries: [
    { kind: "user", id: "u1", level: "read", related: true, by: "u2", at: "2026-12-01T10:00:00Z" },
    // Has left since; the next change drops the entry.
    { kind: "user", id: "gone", level: "read", related: false, by: "u2", at: "2026-12-01" },
  ],
};
const PUBLIC_SHARE: RecordShare = {
  revision: "rev-2",
  type: "public",
  entries: [
    { kind: "everyone", id: "", level: "read", related: false, by: "u2", at: "2026-12-01" },
  ],
};
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
let answer: SharingAnswer;
let refuse: Response | null;
const requests: { method: string; body: unknown }[] = [];
const onClose = vi.fn();

beforeEach(() => {
  answer = ANSWER;
  refuse = null;
  requests.length = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    expect(path).toBe("/crm/v2.2/Leads/1/sharing");
    const method = init?.method ?? "GET";
    requests.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
    return (method !== "GET" && refuse) || Response.json(answer);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const show = (language: "en" | "tr" = "en") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider language={language}>
        <ShareRecordDialog
          orgSlug="acme"
          module="Leads"
          recordId="1"
          moduleName="Lead"
          onClose={onClose}
        />
      </LanguageProvider>
    </QueryClientProvider>,
  );

const pickMembers = async (
  user: ReturnType<typeof userEvent.setup>,
  picks: readonly { kind?: "user" | "role" | "group"; name: string }[],
) => {
  const trigger = await screen.findByRole("button", { name: "Add members" });
  await user.click(trigger);
  const picker = within(await screen.findByRole("dialog", { name: "Add members" }));
  for (const { kind = "user", name } of picks) {
    await user.selectOptions(picker.getByLabelText("Member type"), kind);
    const available = within(picker.getByRole("list", { name: "Available" }));
    await user.click(available.getByRole("button", { name }));
  }
  await user.click(picker.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add members" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
};

it("shares with the chosen people at one level, with the related lists", async () => {
  const user = userEvent.setup();
  show();
  expect(await screen.findByRole("heading", { name: "Sharing Lead" })).toBeTruthy();
  const save = await screen.findByRole<HTMLButtonElement>("button", { name: "Share" });
  expect(save.disabled).toBe(true);

  const trigger = await screen.findByRole("button", { name: "Add members" });
  await user.click(trigger);
  const picker = within(await screen.findByRole("dialog", { name: "Add members" }));

  // Search filters the available column, click moves across and back.
  await user.type(picker.getByRole("textbox", { name: "Search" }), "Bor");
  const available = within(picker.getByRole("list", { name: "Available" }));
  expect(available.queryByRole("button", { name: "Ada" })).toBeNull();
  await user.click(available.getByRole("button", { name: "Bora" }));
  const selected = within(picker.getByRole("list", { name: "Selected" }));
  await user.click(selected.getByRole("button", { name: /Bora/ }));
  expect(available.getByRole("button", { name: "Bora" })).toBeTruthy();

  // Escape closes only the member picker and returns focus to Add members.
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add members" })).toBeNull());
  expect(screen.getByRole("heading", { name: "Sharing Lead" })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(onClose).not.toHaveBeenCalled();

  await pickMembers(user, [
    { kind: "user", name: "Ada" },
    { kind: "role", name: "Sales" },
    { kind: "group", name: "North" },
  ]);
  // Newly added members appear as removable chips beside the shared permission control.
  const chips = within(screen.getByRole("list", { name: "Selected" }));
  expect(chips.getByText("Ada")).toBeTruthy();
  expect(chips.getByText("Sales")).toBeTruthy();
  await user.click(chips.getByRole("button", { name: "Remove North" }));
  expect(chips.queryByText("North")).toBeNull();

  // Default shared permission is Full Access; changing it and the shared checkbox applies to all new members.
  const permission = screen.getByLabelText<HTMLSelectElement>("Permission");
  expect(permission.value).toBe("read_write_delete");
  await user.selectOptions(permission, "Read Only");
  await user.click(screen.getByRole("checkbox", { name: "With related list" }));
  await user.click(save);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(requests.find(({ method }) => method === "PUT")?.body).toEqual({
    notify: true,
    share: {
      type: "private",
      revision: null,
      members: [
        { kind: "user", id: "u1", level: "read", related: true },
        { kind: "role", id: "r1", level: "read", related: true },
      ],
    },
  });
});

it("shows Sharing Information first for an already shared record, then manages and revokes it", async () => {
  const user = userEvent.setup();
  answer = { ...ANSWER, type: "private", share: SHARE };
  show();

  expect(await screen.findByRole("heading", { name: "Sharing Information" })).toBeTruthy();
  expect(screen.getByText("This record is shared with 1 member.")).toBeTruthy();
  const viewSummary = screen.getByRole("button", { name: "View Summary" });
  await waitFor(() => expect(document.activeElement).toBe(viewSummary));

  await user.click(viewSummary);
  expect(await screen.findByRole("heading", { name: "Manage Sharing" })).toBeTruthy();
  expect(screen.getByText(/shared by Bora/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("Access of Ada"), "Read/Write");
  await user.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(requests.find(({ method }) => method === "PUT")?.body).toMatchObject({
    share: {
      revision: "rev-1",
      members: [{ kind: "user", id: "u1", level: "read_write", related: true }],
    },
  });

  cleanup();
  show();
  await user.click(await screen.findByRole("button", { name: "View Summary" }));
  await user.click(await screen.findByRole("button", { name: "Revoke Sharing" }));
  const question = within(await screen.findByRole("alertdialog"));
  await user.click(question.getByRole("button", { name: "Revoke Sharing" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  expect(requests.some(({ method }) => method === "DELETE")).toBe(true);
});

it("closes the Sharing Information summary box on Escape and describes public shares", async () => {
  const user = userEvent.setup();
  answer = { ...ANSWER, type: "public", share: PUBLIC_SHARE };
  show();
  expect(await screen.findByRole("heading", { name: "Sharing Information" })).toBeTruthy();
  expect(
    screen.getByText("This record is shared with everyone in your organization (Read Only)."),
  ).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it("shares with everybody at one level, without related lists", async () => {
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("radio", { name: /^Public/ }));
  expect(screen.queryByRole("button", { name: "Add members" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(requests.find(({ method }) => method === "PUT")?.body).toMatchObject({
    share: { type: "public", revision: null, level: "read" },
  });
});

it("holds the limits, and stays open with the reason of a refusal", async () => {
  const user = userEvent.setup();
  show();
  await pickMembers(user, [
    ...Array.from({ length: 10 }, (_, index) => ({ name: `Extra ${index}` })),
    { name: "Ada" },
  ]);
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Share" });
  expect(save.disabled).toBe(true);
  expect(screen.getByText("At most 10 users, 5 roles and 5 groups.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Remove Extra 3" }));
  expect(save.disabled).toBe(false);
  refuse = Response.json(
    {
      code: "INVALID_DATA",
      message: "Check the highlighted fields.",
      details: { fields: { share: ["Somebody else changed it."] } },
      status: "error",
    },
    { status: 400 },
  );
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toContain("Somebody else changed it.");
  expect(onClose).not.toHaveBeenCalled();
});

it("speaks Turkish for summary box, member picker and refusal", async () => {
  const user = userEvent.setup();
  show("tr");
  expect(await screen.findByRole("heading", { name: "Lead Paylaşılıyor" })).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Üye ekle" }));
  const picker = within(await screen.findByRole("dialog", { name: "Üye ekle" }));
  expect(picker.getByRole("button", { name: "İptal" })).toBeTruthy();
  expect(picker.getByRole("button", { name: "Ekle" })).toBeTruthy();
  await user.click(picker.getByRole("button", { name: "İptal" }));

  cleanup();
  answer = { ...ANSWER, type: "private", share: SHARE };
  show("tr");
  expect(await screen.findByRole("heading", { name: "Bilgi Paylaşımı" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Özeti Görüntüle" }));
  expect(await screen.findByRole("heading", { name: "Paylaşımı Yönet" })).toBeTruthy();

  cleanup();
  answer = { ...ANSWER, refusal: "open", people: null };
  show("tr");
  expect(await screen.findByText(/zaten herkes değiştirebilir/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Paylaş" })).toBeNull();
});
