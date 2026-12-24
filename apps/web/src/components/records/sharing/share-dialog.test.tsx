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
const add = async (user: ReturnType<typeof userEvent.setup>, ...names: string[]) => {
  await user.click(await screen.findByRole("button", { name: /^Add members/ }));
  for (const name of names) await user.click(await screen.findByRole("option", { name }));
  await user.keyboard("{Escape}");
};

it("shares with the chosen people, each with a level and the related lists", async () => {
  const user = userEvent.setup();
  show();
  expect(await screen.findByRole("heading", { name: "Share Lead" })).toBeTruthy();
  const save = await screen.findByRole<HTMLButtonElement>("button", { name: "Share" });
  expect(save.disabled).toBe(true);
  await add(user, "Ada", "Sales");
  await user.selectOptions(screen.getByLabelText("Access of Ada"), "Read Only");
  await user.click(screen.getByRole("checkbox", { name: "Related lists for Ada" }));
  await user.click(screen.getByRole("checkbox", { name: "Notify the new members" }));
  await user.click(save);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(requests.find(({ method }) => method === "PUT")?.body).toEqual({
    notify: false,
    share: {
      type: "private",
      revision: null,
      members: [
        { kind: "user", id: "u1", level: "read", related: true },
        { kind: "role", id: "r1", level: "read_write_delete", related: false },
      ],
    },
  });
});

it("changes, removes and revokes what is shared, and says who shared it", async () => {
  const user = userEvent.setup();
  answer = { ...ANSWER, type: "private", share: SHARE };
  show();
  expect(await screen.findByRole("heading", { name: "Manage Sharing: Lead" })).toBeTruthy();
  expect(screen.getByText(/shared by Bora/)).toBeTruthy();
  // Nobody new, so nobody to notify.
  expect(screen.queryByRole("checkbox", { name: "Notify the new members" })).toBeNull();
  await user.selectOptions(screen.getByLabelText("Access of Ada"), "Read/Write");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(requests.find(({ method }) => method === "PUT")?.body).toMatchObject({
    share: {
      revision: "rev-1",
      members: [{ kind: "user", id: "u1", level: "read_write", related: true }],
    },
  });
  cleanup();
  show();
  await user.click(await screen.findByRole("button", { name: "Revoke Sharing" }));
  const question = within(await screen.findByRole("alertdialog"));
  await user.click(question.getByRole("button", { name: "Revoke Sharing" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  expect(requests.some(({ method }) => method === "DELETE")).toBe(true);
});

it("shares with everybody at one level, without related lists", async () => {
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("radio", { name: /^Public/ }));
  expect(screen.queryByRole("button", { name: /^Add members/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(requests.find(({ method }) => method === "PUT")?.body).toMatchObject({
    share: { type: "public", revision: null, level: "read" },
  });
});

it("holds the limits, and stays open with the reason of a refusal", async () => {
  const user = userEvent.setup();
  show();
  await add(user, ...Array.from({ length: 10 }, (_, index) => `Extra ${index}`), "Ada");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Share" });
  expect(save.disabled).toBe(true);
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

it("speaks Turkish and says why a record cannot be shared", async () => {
  show("tr");
  expect(await screen.findByRole("heading", { name: "Lead Paylaş" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: /^Üye ekle/ })).toBeTruthy();
  cleanup();
  answer = { ...ANSWER, refusal: "open", people: null };
  show("tr");
  expect(await screen.findByText(/zaten herkes değiştirebilir/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Paylaş" })).toBeNull();
});
