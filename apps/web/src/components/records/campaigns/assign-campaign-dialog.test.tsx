// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { AssignCampaignDialog } from "./assign-campaign-dialog";

const { add } = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("@/lib/api/client/hooks", () => ({ useModule: () => ({ data: { fields: [] } }) }));
vi.mock("@/lib/api/client/value-text", () => ({
  useValueText: () => (_field: string, value: string) => value,
}));
vi.mock("./use-add-to-campaigns", () => ({
  useAddToCampaigns: () => ({ add, error: null, pending: false }),
}));
vi.mock("../form/field-input", () => ({
  FieldInput: ({ field, value, onChange }: never) => {
    const props = { field, value, onChange } as unknown as {
      field: { label: string };
      value: { name: string } | null;
      onChange: (value: unknown) => void;
    };
    return (
      <button
        type="button"
        onClick={() => props.onChange({ module: "Campaigns", id: "c1", name: "Fair" })}
      >
        {props.field.label}: {props.value?.name ?? ""}
      </button>
    );
  },
}));
vi.mock("../form/quick-create-dialog", () => ({
  QuickCreateDialog: ({ onCreated }: { onCreated: (record: unknown) => void }) => (
    <button
      type="button"
      onClick={() => onCreated({ id: "c9", fields: { Campaign_Name: "New Fair" } })}
    >
      create
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  add.mockReset();
});

const show = (start: "existing" | "new") =>
  render(
    <AssignCampaignDialog
      module="Leads"
      recordIds={["a"]}
      start={start}
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );

it("assigns the chosen campaign with the first status unless another is chosen", async () => {
  show("existing");
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: /Assign Campaign/ }));
  await userEvent.click(save);
  await waitFor(() =>
    expect(add).toHaveBeenCalledWith([{ module: "Campaigns", id: "c1" }], "Planned"),
  );
});

it("makes a campaign first and then offers it for the assignment", async () => {
  show("new");
  await userEvent.click(screen.getByRole("button", { name: "create" }));
  expect(screen.getByRole("button", { name: /Assign Campaign: New Fair/ })).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(add).toHaveBeenCalledWith([{ module: "Campaigns", id: "c9" }], "Planned");
});
