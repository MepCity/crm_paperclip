import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { DealTeamCard } from "./deal-team-card";
import type { DealTeam } from "./use-deal-team";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const fetched = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => fetched(String(url), init));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const line = {
  ...{ role: "owner", access: "read_write", split: "revenue", percent: 60, amount: 600 },
  ...{ fixed: false, removable: false },
};
const TEAM = {
  lines: [
    { ...line, user: "ada" },
    { ...line, user: "bob", role: "e", access: "read", percent: 40, amount: 400, removable: true },
  ],
  splits: { revenue: true, overlay: false },
  roles: [
    { id: "e", name: "Engineer", active: true, revenue: 40, overlay: 0 },
    { id: "s", name: "Specialist", active: true, revenue: 10, overlay: 0 },
  ],
  candidates: ["cem"],
  ...{ manages: true, amountHidden: false, amount: 1000, currency: "EUR", preferred: 2 },
  people: [
    { id: "ada", name: "Ada" },
    { id: "bob", name: "Bob" },
    { id: "cem", name: "Cem" },
  ],
} as unknown as DealTeam;
const show = (team: DealTeam | null, language: "en" | "tr" = "en") => {
  fetched.mockImplementation(async (_url, init) =>
    !init?.method || init.method === "GET" ? answer({ Deal_Team: team }) : answer({ added: 2 }),
  );
  return render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug="acme">
        <DealTeamCard record={{ id: "7", fields: {} }} targetId="deal-team" />
      </ApiProvider>
    </LanguageProvider>,
  );
};
const sent = () =>
  fetched.mock.calls.flatMap(([url, init]) =>
    init?.method && init.method !== "GET"
      ? [[init.method, url, init.body ? JSON.parse(String(init.body)) : null]]
      : [],
  );

it("shows who sells a deal with which share, and lets a manager change it", async () => {
  const user = userEvent.setup();
  show(TEAM);
  const card = await screen.findByRole("region", { name: "Deal Team" });
  const row = (name: string) => within(card).getByText(name).closest("tr") as HTMLElement;
  expect(row("Ada").textContent).toContain("Deal Owner");
  expect(row("Bob").textContent).toMatch(/Engineer.*Read Only.*40%.*400/);
  expect(within(row("Ada")).queryByRole("button")).toBeNull();

  await user.click(within(card).getByRole("button", { name: "Edit Bob" }));
  const dialog = await screen.findByRole("dialog");
  await user.selectOptions(within(dialog).getByLabelText("Role of member 1"), "s");
  await user.selectOptions(within(dialog).getByLabelText("Access of member 1"), "read_write");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(sent()).toEqual([
      [
        "PUT",
        "/crm/v2.1/Deals/7/Deal_Team",
        {
          ...{ user: "bob", role: "s", access: "read_write" },
          revenue: { by: "percent", value: 10 },
        },
      ],
    ]),
  );
  await user.click(within(card).getByRole("button", { name: "Add Preferred Deal Team" }));
  expect(await screen.findByText("2 members added.")).toBeTruthy();
});

it("asks before it removes somebody, and says why a change was refused", async () => {
  const user = userEvent.setup();
  show(TEAM);
  await user.click(await screen.findByRole("button", { name: /Remove Bob/ }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("the access it gave ends at once");
  fetched.mockImplementation(async () =>
    answer(
      {
        ...{ code: "DUPLICATE_DATA", message: "This person is no longer in the team." },
        ...{ status: "error", details: {} },
      },
      400,
    ),
  );
  await user.click(within(dialog).getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("This person is no longer in the team.")).toBeTruthy();
});

it("offers no change to those who only read, in Turkish as well", async () => {
  show(
    { ...TEAM, manages: false, lines: TEAM.lines.map((l) => ({ ...l, removable: false })) },
    "tr",
  );
  const card = await screen.findByRole("region", { name: "Fırsat Ekibi" });
  expect(card.textContent).toContain("Fırsat Sahibi");
  expect(card.textContent).toContain("Salt Okunur");
  expect(within(card).queryByRole("button")).toBeNull();
});

it("is not there while team selling is off", async () => {
  show(null);
  await waitFor(() => expect(fetched).toHaveBeenCalled());
  expect(screen.queryByRole("region")).toBeNull();
});
