import { act, cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { render } from "@/test/render";
import { Modal } from "./modal";
import { TopAlignedModal } from "./top-aligned-modal";

afterEach(cleanup);

function ControlledModal() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open details
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Details" testId="details-panel">
        <button type="button">Inside</button>
      </Modal>
    </>
  );
}

test("the closing modal releases its focus and accessible name while its panel exits", async () => {
  const user = userEvent.setup();
  render(<ControlledModal />);
  const trigger = screen.getByRole("button", { name: "Open details" });
  await user.click(trigger);
  expect(screen.getByRole("dialog", { name: "Details" })).toBeTruthy();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Inside" }));

  // The test DOM does not run CSS animations. Hold the panel as a browser animation would.
  const panel = screen.getByTestId("details-panel");
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Object.defineProperty(panel, "getAnimations", {
    value: () => [{ finished }],
  });

  await user.keyboard("{Escape}");
  expect(panel.isConnected).toBe(true);
  expect(panel.closest("[inert]")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Details" })).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => finish());
  expect(panel.isConnected).toBe(false);
});

test("the full-screen layout preserves the dialog panel's sizing and name", () => {
  render(
    <TopAlignedModal
      isOpen
      isFullscreen
      aria-labelledby="editor-title"
      panelStyle={{ width: "100vw", height: "100dvh" }}
    >
      <h2 id="editor-title">Editor</h2>
    </TopAlignedModal>,
  );
  const panel = screen.getByRole("dialog", { name: "Editor" }).parentElement;
  expect(panel?.style.width).toBe("100vw");
  expect(panel?.style.height).toBe("100dvh");
  expect(panel?.closest("[data-dialog-placement]")?.getAttribute("data-dialog-placement")).toBe(
    "fullscreen",
  );
});
