import type { CanvasView } from "@crm/core/canvas/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { RecordPageFooter } from "./record-page-footer";

afterEach(cleanup);

test("renders contentinfo landmark with expected text and placeholder buttons", () => {
  render(<RecordPageFooter />);
  const footer = screen.getByRole("contentinfo", { name: "Record Management Section" });
  expect(footer).toBeTruthy();

  expect(within(footer).getByText("Record detail page views :")).toBeTruthy();

  const addRelatedListBtn = within(footer).getByRole("button", { name: "Add Related List" });
  const standardViewBtn = within(footer).getByRole("button", { name: "Standard View" });
  const customPageBtn = within(footer).getByRole("button", {
    name: "Create a custom record page",
  });

  expect(addRelatedListBtn).toBeTruthy();
  expect(standardViewBtn).toBeTruthy();
  expect(customPageBtn).toBeTruthy();

  expect(addRelatedListBtn.getAttribute("data-later-module")).toBe("M11");
  expect(addRelatedListBtn.getAttribute("aria-disabled")).toBe("true");
  expect(standardViewBtn.hasAttribute("data-later-module")).toBe(false);
  expect(customPageBtn.getAttribute("data-later-module")).toBe("M11");
  expect(customPageBtn.getAttribute("aria-disabled")).toBe("true");
  expect(customPageBtn.getAttribute("title")).toBe("Your profile does not allow this.");
});

test("offers the design of the profile beside the standard view, and a new page", async () => {
  const user = userEvent.setup();
  const setStandard = vi.fn();
  const onCreatePage = vi.fn();
  const canvas = { loading: false, design: {} as CanvasView, standard: true, setStandard };
  render(<RecordPageFooter canvas={canvas} onCreatePage={onCreatePage} />);
  await user.click(screen.getByRole("button", { name: "Standard View" }));
  expect(
    screen.getByRole("menuitemradio", { name: "Standard View" }).getAttribute("aria-checked"),
  ).toBe("true");
  await user.click(screen.getByRole("menuitemradio", { name: "Designed page" }));
  expect(setStandard).toHaveBeenCalledWith(false);
  await user.click(screen.getByRole("button", { name: "Create a custom record page" }));
  expect(onCreatePage).toHaveBeenCalledOnce();
});

test("placeholder buttons are inert and do not throw when pressed", async () => {
  const user = userEvent.setup();
  render(<RecordPageFooter />);
  const footer = screen.getByRole("contentinfo", { name: "Record Management Section" });

  const addRelatedListBtn = within(footer).getByRole("button", { name: "Add Related List" });
  const customPageBtn = within(footer).getByRole("button", {
    name: "Create a custom record page",
  });

  await user.click(addRelatedListBtn);
  await user.click(customPageBtn);

  addRelatedListBtn.focus();
  expect(document.activeElement).toBe(addRelatedListBtn);
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
});
