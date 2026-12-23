import type { FieldDefinition } from "@crm/core/records";
import type { Segmentation, SegmentChoice } from "@crm/core/records/segmentation";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { publishSegmentation, saveSegmentation } from "./actions";
import { SegmentationEditor } from "./segmentation-editor";
import { SegmentationList } from "./segmentation-list";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/acme",
  useRouter: () => router,
}));
vi.mock("./actions", () => {
  const done = () => vi.fn(async () => ({ status: "success", id: "s" }));
  return {
    saveSegmentation: done(),
    publishSegmentation: done(),
    unpublishSegmentation: done(),
    recountSegmentation: done(),
    deleteSegmentation: done(),
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const field = (apiName: string, label: string, dataType: string) =>
  ({ apiName, label, dataType, views: {} }) as unknown as FieldDefinition;
const choices: SegmentChoice[] = [
  {
    module: "Accounts",
    numbers: ["Employees"],
    sources: [
      {
        ...{ module: "Deals", links: ["Account_Name"] },
        ...{ dates: ["Closing_Date"], amounts: ["Amount"] },
      },
    ],
  },
];
const fields = {
  Accounts: [field("Employees", "Employees", "integer")],
  Deals: [
    field("Account_Name", "Account Name", "lookup"),
    field("Closing_Date", "Closing Date", "date"),
    field("Amount", "Amount", "currency"),
  ],
};

describe("segmentation settings", () => {
  it("starts with something that can be saved", async () => {
    render(<SegmentationEditor orgSlug="acme" choices={choices} fields={fields} users={[]} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Buyers");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [, input] = vi.mocked(saveSegmentation).mock.calls[0] ?? [];
    expect(input).toMatchObject({
      ...{ name: "Buyers", module: "Accounts", source: "Deals", link: "Account_Name" },
      ...{ recencyField: "Closing_Date", frequencyField: null, monetaryField: "Amount" },
      ...{ criteria: null, sourceCriteria: null, method: "automatic", maxScore: 5 },
    });
    expect(input?.labels).toHaveLength(8);
    expect(input?.labels[0]).toMatchObject({ name: "Champion", recency: [4, 5] });
  });

  it("asks for as many limits as the scale needs, and squeezes the segments into it", async () => {
    render(<SegmentationEditor orgSlug="acme" choices={choices} fields={fields} users={[]} />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Method" }), "manual");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Highest score" }), "3");
    expect(screen.queryByRole("spinbutton", { name: "Recency, score 4" })).toBeNull();
    const type = (name: string, value: string) =>
      userEvent.type(screen.getByRole("spinbutton", { name }), value);
    await type("Recency, score 3", "30");
    await type("Recency, score 2", "90");
    await type("Frequency, score 3", "5");
    await type("Frequency, score 2", "2");
    await type("Monetary value, score 3", "1000.5");
    await type("Monetary value, score 2", "100");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveSegmentation).toHaveBeenCalled());
    const [, input] = vi.mocked(saveSegmentation).mock.calls[0] ?? [];
    expect(input?.bounds).toEqual({
      recency: [30, 90],
      frequency: [5, 2],
      monetary: [1000.5, 100],
    });
    expect(Math.max(...(input?.labels.flatMap(({ monetary }) => monetary) ?? []))).toBe(3);
  });

  it("asks before it publishes, and says why nothing can be created", async () => {
    const draft = {
      ...{ id: "s", name: "Buyers", description: "", module: "Accounts", source: "Deals" },
      ...{ status: "draft", run: null, updatedAt: "2026-06-01T10:00:00Z" },
    } as Segmentation;
    const { unmount } = render(<SegmentationList orgSlug="acme" items={[draft]} canCreate />);
    await userEvent.click(screen.getByRole("button", { name: "Publish: Buyers" }));
    expect(publishSegmentation).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(publishSegmentation).toHaveBeenCalledWith("acme", "s"));
    unmount();
    render(<SegmentationList orgSlug="acme" items={[]} canCreate={false} />);
    expect(screen.getByText(/No two modules are linked/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get Started" })).toHaveProperty("disabled", true);
  });
});
