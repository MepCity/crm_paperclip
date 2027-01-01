import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import {
  RecordFormClientScriptTab,
  RecordFormEditPageLayoutLink,
  RecordFormInventoryFooter,
} from "./record-form-inventory-chrome";

afterEach(cleanup);

describe("record form inventory chrome", () => {
  it("renders the Client Script tab as a button", () => {
    render(<RecordFormClientScriptTab />);
    expect(screen.getByRole("button", { name: "Client Script" })).toBeTruthy();
  });

  it("renders the footer label and both view buttons", () => {
    render(<RecordFormInventoryFooter />);
    expect(screen.getByText("Create Form Views :")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Standard View" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create a custom form page" })).toBeTruthy();
  });

  it("lists the standard view alone when no design is given", async () => {
    render(<RecordFormInventoryFooter />);
    await userEvent.click(screen.getByRole("button", { name: "Standard View" }));
    const views = screen.getAllByRole("menuitemradio");
    expect(views.map((view) => [view.textContent, view.getAttribute("aria-checked")])).toEqual([
      ["Standard View", "true"],
    ]);
  });

  it("renders the Edit Page Layout button", async () => {
    const press = vi.fn();
    render(<RecordFormEditPageLayoutLink onPress={press} />);
    await userEvent.click(screen.getByRole("button", { name: "Edit Page Layout" }));
    expect(press).toHaveBeenCalledOnce();
  });
});
