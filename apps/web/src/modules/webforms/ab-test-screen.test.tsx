import type { AbTestView, AbVariantView } from "@crm/core/webforms/ab-model";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { AbTestScreen } from "./ab-test-screen";
import { AbTestsPanel } from "./ab-tests-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  fetchAbTest: vi.fn(),
  fetchAbTests: vi.fn(),
  saveAbTest: vi.fn(),
  runAbAction: vi.fn(),
  publishAbVariant: vi.fn(),
  deleteAbTest: vi.fn(),
  previewAbDesign: vi.fn(),
}));
vi.mock("./ab-tests-api", () => api);
vi.mock("./api", () => ({
  fetchEligibleFields: async () => [
    { apiName: "Last_Name", label: "Last Name", dataType: "text", required: true },
    { apiName: "Company", label: "Company", dataType: "text", required: false },
    { apiName: "Consent", label: "Consent", dataType: "boolean", required: false },
    { apiName: "Phone", label: "Phone", dataType: "phone", required: false },
  ],
}));

const field = (fieldApiName: string, required = false) => ({
  fieldApiName,
  label: fieldApiName.replace("_", " "),
  required,
  hidden: false,
  helpText: "",
});
const FIELDS = [field("Last_Name", true), field("Company"), field("Consent", true)];
const version = (position: number, part: Partial<AbVariantView> = {}): AbVariantView => ({
  id: `v${position}`,
  position,
  name: position ? "Variant 1" : "Original",
  share: 50,
  fields: FIELDS,
  buttonLabel: "Send",
  style: {},
  visitors: 0,
  started: 0,
  submissions: 0,
  complete: 0,
  filled: {},
  rates: { conversion: 0, abandon: 0, complete: 0, improvement: null },
  ...part,
});
const view = (part: Partial<AbTestView> = {}): AbTestView => ({
  id: "t1",
  name: "Button colour",
  formId: "f1",
  formName: "Contact",
  formActive: true,
  formModule: "Leads",
  status: "draft",
  samplePercent: 100,
  startOn: null,
  ending: { kind: "duration", count: 1, unit: "month" },
  autoLaunch: false,
  minConversion: null,
  notify: true,
  startAt: null,
  startedAt: null,
  startedBy: null,
  endAt: null,
  endedAt: null,
  endReason: null,
  pausedByForm: false,
  decidedAt: null,
  winnerId: null,
  launchedId: null,
  launchedAt: null,
  problem: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  variantCount: 1,
  result: null,
  variants: [version(0), version(1)],
  leaderId: null,
  ...part,
});
const show = async (test: AbTestView) => {
  api.fetchAbTest.mockResolvedValue(test);
  render(<AbTestScreen orgSlug="acme" testId="t1" />);
  await screen.findByRole("heading", { name: "Button colour" });
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
afterEach(cleanup);
beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});

describe("a draft", () => {
  it("lists what a variant changes and takes one change back", async () => {
    await show(view());
    expect(screen.getByText(/Nothing yet/)).toBeTruthy();
    press("Remove Company");
    fireEvent.change(screen.getByLabelText("Button Label:"), { target: { value: "Call me" } });
    expect(screen.getByText("Company removed")).toBeTruthy();
    expect(screen.getByText("Button: “Call me”")).toBeTruthy();
    press("Undo: Company removed");
    expect(screen.queryByText("Company removed")).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Company" })).toBeTruthy();
    expect(screen.getByText("Button: “Call me”")).toBeTruthy();
  });

  it("does not offer to remove a consent box or a mandatory field", async () => {
    await show(view());
    await waitFor(() => expect(screen.getByText(/Visitors have to tick/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Remove Consent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Last Name" })).toBeNull();
    // What visitors agree to is worded the same for all of them.
    const labels = screen.getAllByRole("textbox", { name: /^Label/ });
    expect(labels.map((input) => (input as HTMLInputElement).disabled)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("splits the traffic anew with every variant and saves it", async () => {
    await show(view());
    press("Add variant");
    expect(screen.getByRole("button", { name: "Variant 2" })).toBeTruthy();
    expect(screen.getByText(/Together 100%/)).toBeTruthy();
    api.saveAbTest.mockImplementation(async (_org, _id, body) =>
      view({
        variants: [
          version(0, { share: body.originalShare }),
          ...body.variants.map((one: AbVariantView, index: number) => version(index + 1, one)),
        ],
      }),
    );
    press("Save");
    await screen.findByText("The draft was saved.");
    const [, , body] = api.saveAbTest.mock.calls[0] ?? [];
    expect(body.originalShare).toBe(34);
    expect(body.variants.map((one: AbVariantView) => one.share)).toEqual([33, 33]);
  });

  it("saves changes before the start and shows why it was refused", async () => {
    await show(view());
    fireEvent.change(screen.getByLabelText("Button Label:"), { target: { value: "Call me" } });
    api.saveAbTest.mockResolvedValue(view());
    api.runAbAction.mockRejectedValue(new Error("The form has to be published and active."));
    press("Start test");
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Start test" }),
    );
    await screen.findByText("The form has to be published and active.");
    expect(api.saveAbTest).toHaveBeenCalledOnce();
    expect(api.runAbAction).toHaveBeenCalledWith("acme", "t1", "start");
  });
});

it("names the original in the list as the reader calls it, not as its maker did", async () => {
  api.fetchAbTests.mockResolvedValue([
    view({ status: "launched", result: { position: 0, name: "Orijinal" } }),
  ]);
  render(<AbTestsPanel orgSlug="acme" forms={[]} />);
  expect(await screen.findByRole("cell", { name: "Original" })).toBeTruthy();
});

describe("results", () => {
  const measured = [
    version(0, {
      visitors: 200,
      submissions: 20,
      rates: { conversion: 0.1, abandon: 0.5, complete: 0.25, improvement: null },
      filled: { Last_Name: 20, Company: 5 },
    }),
    version(1, {
      visitors: 100,
      submissions: 15,
      fields: [field("Last_Name", true)],
      rates: { conversion: 0.15, abandon: 0.2, complete: 1, improvement: 0.5 },
      filled: { Last_Name: 15 },
    }),
  ];
  it("name the leader while the test runs, without publishing", async () => {
    await show(
      view({
        status: "running",
        variants: measured,
        leaderId: "v1",
        startedAt: "2026-12-01T10:00:00Z",
      }),
    );
    const row = screen.getByRole("row", { name: /^Variant 1/ });
    expect(within(row).getByText("Leading")).toBeTruthy();
    expect(within(row).getByText("15%")).toBeTruthy();
    expect(within(row).getByText("50%", { selector: "td:nth-child(6)" })).toBeTruthy();
    expect(screen.getByRole("row", { name: "Company 25% —" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("publish the version somebody picks", async () => {
    const done = view({
      status: "completed",
      variants: measured,
      leaderId: "v1",
      winnerId: "v1",
      decidedAt: "2026-12-10T10:00:00Z",
      endedAt: "2026-12-10T09:50:00Z",
      endReason: "time",
    });
    await show(done);
    expect(screen.getByText("Winner")).toBeTruthy();
    api.publishAbVariant.mockResolvedValue({
      ...done,
      status: "launched",
      launchedId: "v0",
      launchedAt: "2026-12-11T10:00:00Z",
    });
    press("Publish Original");
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Publish" }),
    );
    await screen.findByText(/“Original” was published/);
    expect(api.publishAbVariant).toHaveBeenCalledWith("acme", "t1", "v0");
  });

  it("explain a pause that came from the form", async () => {
    await show(view({ status: "paused", pausedByForm: true, formActive: false }));
    expect(screen.getByText(/The form is inactive/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" }).hasAttribute("disabled")).toBe(true);
  });
});
