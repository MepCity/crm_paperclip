import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import type { ScoringRule } from "@crm/core/records/scoring";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ScoringEditor } from "./scoring-editor";
import { ScoringList } from "./scoring-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveScoringRule: vi.fn(),
    setScoringRuleActive: vi.fn(),
    cloneScoringRule: vi.fn(),
    runScoringRule: vi.fn(),
    deleteScoringRule: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const rule = (values: Partial<ScoringRule> = {}): ScoringRule => ({
  id: "steel",
  revision: 4,
  name: "Steel",
  description: "",
  module: "Leads",
  active: true,
  fieldRules: [
    {
      id: "a",
      criteria: { rows: [{ field: "City", comparator: "equal", value: "Bursa" }], pattern: "1" },
      points: 20,
    },
  ],
  signalRules: [{ id: "b", signal: "call_missed", points: -5 }],
  timeZone: "Europe/Istanbul",
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T21:30:00.000Z",
  run: null,
  ...values,
});
const fields = [
  { apiName: "City", label: "City", dataType: "text", views: {} },
] as unknown as FieldDefinition[];

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions))
    action.mockResolvedValue({ status: "success", id: "steel" });
});
const list = (rules: ScoringRule[], language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>
        <ScoringList orgSlug="acme" rules={rules} />
      </FormatProvider>
    </LanguageProvider>,
  );
const editor = (props: Partial<Parameters<typeof ScoringEditor>[0]> = {}) =>
  render(
    <FormatProvider format={DEFAULT_FORMAT}>
      <ScoringEditor orgSlug="acme" module="Leads" fields={fields} users={[]} {...props} />
    </FormatProvider>,
  );

it("asks for name, type and module, and says honestly why the AI type is off", async () => {
  const user = userEvent.setup();
  list([]);
  expect(screen.queryByRole("table")).toBeNull();
  await user.click(screen.getByRole("button", { name: "New Scoring Rule" }));
  const dialog = within(screen.getByRole("dialog"));
  const next = dialog.getByRole("button", { name: "Next" });
  expect(next.hasAttribute("disabled")).toBe(true);
  expect(dialog.getByRole("option", { name: "AI score" }).hasAttribute("disabled")).toBe(true);
  expect(dialog.getByText(/The AI score is not available/)).toBeTruthy();
  expect(dialog.getByLabelText("Layout").hasAttribute("disabled")).toBe(true);
  await user.type(dialog.getByLabelText("Name"), "Steel");
  await user.selectOptions(dialog.getByLabelText("Type"), "manual");
  await user.click(dialog.getByRole("button", { name: /Module/ }));
  await user.click(await screen.findByRole("option", { name: "Deals" }));
  expect(dialog.getByLabelText("Layout").hasAttribute("disabled")).toBe(false);
  await user.click(next);
  expect(router.push).toHaveBeenCalledWith(
    "/crm/acme/settings/scoring-rules/new?module=Deals&name=Steel&description=",
  );
});

it("switches, copies, runs and deletes a rule from the list", async () => {
  const user = userEvent.setup();
  list([rule(), rule({ id: "off", name: "Off", active: false, module: "Deals" })]);
  const more = (name: string) =>
    user.click(screen.getByRole("button", { name: `More actions for ${name}` }));
  await more("Off");
  expect(
    screen.getByRole("menuitem", { name: "Run on existing records" }).getAttribute("aria-disabled"),
  ).toBe("true");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("switch", { name: "Off is active" }));
  expect(actions.setScoringRuleActive).toHaveBeenCalledWith("acme", "off", true);
  await more("Steel");
  await user.click(screen.getByRole("menuitem", { name: "Copy" }));
  expect(actions.cloneScoringRule).toHaveBeenCalledWith("acme", "steel");
  await more("Steel");
  await user.click(screen.getByRole("menuitem", { name: "Run on existing records" }));
  expect(actions.runScoringRule).not.toHaveBeenCalled();
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Run on existing records",
    }),
  );
  await waitFor(() => expect(actions.runScoringRule).toHaveBeenCalledWith("acme", "steel"));
  await more("Steel");
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(actions.deleteScoringRule).toHaveBeenCalledWith("acme", "steel"));
  await user.click(screen.getByRole("button", { name: "Filter by module All Modules" }));
  await user.click(screen.getByRole("option", { name: "Deals" }));
  expect(screen.queryByRole("link", { name: "Steel" })).toBeNull();
});

it("shows the progress of a run in Turkish and what the server refused", async () => {
  const user = userEvent.setup();
  actions.setScoringRuleActive.mockResolvedValue({
    status: "error",
    message: "Geçersiz",
    fieldErrors: { active: ["Bir modülde en fazla 25 etkin puanlama kuralı olabilir."] },
  });
  list(
    [
      rule({
        run: {
          id: "run",
          startedBy: "ada",
          startedAt: "2026-12-01T21:30:00.000Z",
          done: 500,
          total: 50_000,
          cursor: "1",
          finishedAt: null,
        },
      }),
    ],
    "tr",
  );
  expect(screen.getByText(/Çalışıyor: 500/)).toBeTruthy();
  await user.click(screen.getByRole("switch", { name: "Steel etkin" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "en fazla 25 etkin puanlama kuralı",
  );
});

it("reads points in the notation of the organization and never as another number", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        <ScoringEditor orgSlug="acme" module="Leads" fields={fields} users={[]} rule={rule()} />
      </FormatProvider>
    </LanguageProvider>,
  );
  const typed = async (text: string) => {
    const points = screen.getByLabelText("Puan");
    await user.clear(points);
    await user.type(points, text);
    await user.tab();
    await user.click(screen.getByRole("button", { name: "Kaydet" }));
    const [, input] = actions.saveScoringRule.mock.lastCall as unknown as [
      string,
      { fieldRules: { points: number }[] },
    ];
    return input.fieldRules[0]?.points;
  };
  expect(await typed("1.000")).toBe(1000);
  expect(await typed("1.234,56")).toBeNaN();
  expect(screen.getByText("Lütfen geçerli bir Puan girin.")).toBeTruthy();
  expect((screen.getByLabelText("Puan") as HTMLInputElement).value).toBe("1.234,56");
});

it("saves conditions, signals and points with the revision it started from", async () => {
  const user = userEvent.setup();
  editor({ rule: rule() });
  const points = screen.getByLabelText("Points");
  await user.clear(points);
  await user.type(points, "30");
  await user.click(screen.getByRole("button", { name: "+ Add signal rule" }));
  await user.selectOptions(screen.getByLabelText("Signal 2"), "webform_submitted");
  await user.type(screen.getByLabelText("Points of signal 2"), "15");
  // A signal can be used once.
  expect(
    within(screen.getByLabelText("Signal 2")).queryByRole("option", { name: "Missed call" }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.saveScoringRule).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({
      module: "Leads",
      name: "Steel",
      fieldRules: [expect.objectContaining({ id: "a", points: 30 })],
      signalRules: [
        { id: "b", signal: "call_missed", points: -5 },
        expect.objectContaining({ signal: "webform_submitted", points: 15 }),
      ],
    }),
    { id: "steel", revision: 4 },
  );
  expect(await screen.findByText("The scoring rule was saved.")).toBeTruthy();
});

it("has no signals outside the people modules and names the rule that is wrong", async () => {
  const user = userEvent.setup();
  actions.saveScoringRule.mockResolvedValue({
    status: "error",
    message: "Invalid",
    fieldErrors: { "fieldRules.0.points": ["Enter whole points from -100 to 100, but not 0."] },
  });
  editor({ module: "Deals", start: { name: "Big", description: "" } });
  expect(screen.queryByText("Signal rules")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Field rule 1: Enter whole points from -100 to 100, but not 0.",
  );
  expect(router.replace).not.toHaveBeenCalled();
});
