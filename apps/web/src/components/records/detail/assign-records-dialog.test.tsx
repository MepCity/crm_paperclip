import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { AssignRecordsDialog } from "./assign-records-dialog";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client/hooks", () => ({
  useUserNames: () => ({}),
  useUpdateRecord: () => ({ mutateAsync: update }),
}));
const dialog = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock("@/components/records/form/select-record-dialog", () => ({
  SelectRecordDialog: (props: {
    title: string;
    onDone: (chosen: { module: string; id: string }[]) => void;
    beforeSearch?: React.ReactNode;
  }) => {
    dialog.props = props;
    return (
      <div>
        {props.beforeSearch}
        <button type="button" onClick={() => props.onDone([{ module: "Cases", id: "c1" }])}>
          {props.title}
        </button>
      </div>
    );
  },
}));
afterEach(() => {
  cleanup();
  update.mockReset();
});

const parent = { module: "Products" as const, id: "p1", name: "Crane" };

it("puts this record in the lookup of those chosen, and closes", async () => {
  const onClose = vi.fn();
  update.mockResolvedValue({});
  render(
    <AssignRecordsDialog module="Cases" field="Product_Name" parent={parent} onClose={onClose} />,
  );
  const assign = await screen.findByRole("button", { name: "Assign Cases" });
  expect(dialog.props.baseFilters).toEqual({
    ...{ field: "Product_Name", comparator: "not_equal", value: "p1" },
  });
  fireEvent.click(assign);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(update).toHaveBeenCalledWith({ id: "c1", input: { Product_Name: parent } });
});

it("stays open and says why when a record cannot be changed", async () => {
  const onClose = vi.fn();
  update.mockRejectedValue(new Error("Locked."));
  render(
    <AssignRecordsDialog module="Cases" field="Product_Name" parent={parent} onClose={onClose} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Assign Cases" }));
  expect(await screen.findByText("Locked.")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});
