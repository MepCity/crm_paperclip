// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, useLayoutEffect, useState } from "react";
import { Dialog, Modal } from "react-aria-components";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { lateWindow } from "./late-window";

afterEach(cleanup);

interface Props {
  onCancel: () => void;
}
function Picker({ onCancel }: Props) {
  return (
    <Modal isOpen isDismissable onOpenChange={onCancel}>
      <Dialog aria-label="Picker">
        <input aria-label="Find" />
      </Dialog>
    </Modal>
  );
}

/** A form whose window comes as `load` says. */
function setup(load: () => Promise<ComponentType<Props>>) {
  const Window = lateWindow<Props>(load, ({ onCancel }) => onCancel());
  function Form() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <input aria-label="Name" />
        <button type="button" onClick={() => setOpen(true)}>
          Choose
        </button>
        {open ? <Window onCancel={() => setOpen(false)} /> : null}
      </>
    );
  }
  render(<Form />);
  return userEvent.setup();
}

it("says that a window is on its way and leaves the focus where it was", async () => {
  let arrive: (window: ComponentType<Props>) => void = () => {};
  const load = vi.fn(
    () =>
      new Promise<ComponentType<Props>>((resolve) => {
        arrive = resolve;
      }),
  );
  const user = setup(load);
  const choose = screen.getByRole("button", { name: "Choose" });
  await user.click(choose);
  expect(await screen.findByRole("status", { name: "Loading" })).toBeTruthy();
  expect(document.activeElement).toBe(choose);
  arrive(Picker);
  expect(await screen.findByRole("dialog", { name: "Picker" })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(choose));
  // The second time the code is there.
  await user.click(choose);
  expect(screen.getByRole("dialog", { name: "Picker" })).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it("keeps the page and its entries when the code cannot be fetched, and tries again", async () => {
  const load = vi.fn<() => Promise<ComponentType<Props>>>();
  load.mockRejectedValue(new Error("offline"));
  const user = setup(load);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Kept");
  const choose = screen.getByRole("button", { name: "Choose" });
  await user.click(choose);
  await screen.findByRole("alertdialog", { name: "This window could not be opened." });
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  // Still offline: the person may leave it and go on with the form.
  await user.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Kept");

  await user.click(choose);
  await screen.findByRole("alertdialog");
  load.mockResolvedValue(Picker);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("dialog", { name: "Picker" })).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(choose));
});

it("opens when its code comes between the first picture and the wait for it", async () => {
  let arrive: (window: ComponentType<Props>) => void = () => {};
  const Window = lateWindow<Props>(
    () =>
      new Promise((resolve) => {
        arrive = resolve;
      }),
    ({ onCancel }) => onCancel(),
  );
  Window.prepare();
  function Arrival() {
    useLayoutEffect(() => arrive(Picker), []);
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  // Without `act`, which would leave no moment between the two.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  root.render(
    <>
      <Window onCancel={() => {}} />
      <Arrival />
    </>,
  );
  try {
    await vi.waitFor(() => expect(document.querySelector("input[aria-label=Find]")).not.toBeNull());
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});
