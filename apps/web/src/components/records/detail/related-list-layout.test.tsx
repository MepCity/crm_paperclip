import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import {
  applyRelatedListLayout,
  OrganizeRelatedListsDialog,
  orderRelatedLists,
  parseRelatedListLayout,
} from "./related-list-layout";

afterEach(cleanup);

const lists = [
  { id: "notes", label: "Notes" },
  { id: "contacts", label: "Contacts" },
  { id: "deals", label: "Deals" },
  { id: "attachments", label: "Attachments" },
];
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

describe("related list layout", () => {
  it("keeps the default order until the user arranges the lists", () => {
    expect(ids(applyRelatedListLayout(lists, { order: [], hidden: [] }))).toEqual([
      "notes",
      "contacts",
      "deals",
      "attachments",
    ]);
  });

  it("follows the saved order, hides hidden lists and keeps new lists near their neighbours", () => {
    const layout = { order: ["deals", "notes", "contacts"], hidden: ["contacts"] };
    expect(ids(applyRelatedListLayout(lists, layout))).toEqual(["deals", "attachments", "notes"]);
    // Attachments was never placed: it stays after Deals, the list it follows by default.
    expect(ids(orderRelatedLists(lists, layout))).toEqual([
      "deals",
      "attachments",
      "notes",
      "contacts",
    ]);
  });

  it("ignores a damaged stored value", () => {
    expect(parseRelatedListLayout("{bad")).toEqual({ order: [], hidden: [] });
    expect(parseRelatedListLayout('{"order":["a",1],"hidden":"x"}')).toEqual({
      order: ["a"],
      hidden: [],
    });
  });

  it("saves the order and the hidden lists chosen in the dialog", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <OrganizeRelatedListsDialog
        isOpen
        lists={lists}
        layout={{ order: [], hidden: [] }}
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Move Deals up" }));
    await user.click(screen.getByRole("checkbox", { name: "Notes" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      order: ["notes", "deals", "contacts", "attachments"],
      hidden: ["notes"],
    });
  });

  it("keeps the place and the hidden state of lists this record does not show", async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(
      <OrganizeRelatedListsDialog
        isOpen
        lists={lists}
        layout={{
          order: ["notes", "surveys", "contacts", "deals", "attachments", "visits"],
          hidden: ["surveys"],
        }}
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("checkbox", { name: "Deals" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      order: ["notes", "surveys", "contacts", "deals", "attachments", "visits"],
      hidden: ["deals", "surveys"],
    });
  });
});
