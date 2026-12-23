import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { leaveOpenForms, useChanged, useUnsavedChanges } from "./use-unsaved-changes";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function Settings({ onClose = () => {} }: { onClose?: () => void }) {
  const [name, setName] = useState("Mep");
  const [changed, keep] = useChanged({ name });
  const unsaved = useUnsavedChanges(changed);
  return (
    <form>
      {unsaved.dialog}
      <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />
      <button type="button" onClick={() => keep({ name })}>
        Save
      </button>
      <button type="button" onClick={() => leaveOpenForms(onClose)}>
        Cancel
      </button>
      <button type="button" onClick={() => void unsaved.settle().then(onClose)}>
        Save and close
      </button>
      <a href="/crm/org/settings/holidays">Holidays</a>
    </form>
  );
}

const question = () => screen.queryByRole("alertdialog");
const isGuardEntry = () => window.history.state?.crmLeaveGuard === true;

afterEach(cleanup);
beforeEach(() => {
  push.mockReset();
  window.history.replaceState(null, "");
});

it("asks before a link leaves a changed settings form and follows it on Leave", async () => {
  const user = userEvent.setup();
  render(<Settings />);
  await user.type(screen.getByLabelText("Name"), "x");
  await user.click(screen.getByText("Holidays"));
  expect(question()).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "Stay Here" }));
  await waitFor(() => expect(question()).toBeNull());
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Mepx");

  await user.click(screen.getByText("Holidays"));
  await user.click(screen.getByRole("button", { name: "Yes, Leave Page" }));
  await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/crm/org/settings/holidays"));
});

it("asks before Cancel drops changes, but not when nothing changed or all is saved", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<Settings onClose={onClose} />);
  await user.click(screen.getByText("Cancel"));
  expect(onClose).toHaveBeenCalledTimes(1);

  await user.type(screen.getByLabelText("Name"), "x");
  await user.click(screen.getByText("Cancel"));
  expect(question()).not.toBeNull();
  expect(onClose).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Stay Here" }));

  await user.click(screen.getByText("Save"));
  await user.click(screen.getByText("Cancel"));
  expect(question()).toBeNull();
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("asks on the browser's Back and stays on the page until Leave", async () => {
  const user = userEvent.setup();
  render(<Settings />);
  await user.type(screen.getByLabelText("Name"), "x");
  expect(isGuardEntry()).toBe(true);
  act(() => window.history.back());
  await screen.findByRole("alertdialog");
  await user.click(screen.getByRole("button", { name: "Stay Here" }));
  await waitFor(() => expect(isGuardEntry()).toBe(true));
});

it("closes after a save without a question and without a leftover history entry", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<Settings onClose={onClose} />);
  await user.type(screen.getByLabelText("Name"), "x");
  await user.click(screen.getByText("Save and close"));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(question()).toBeNull();
  expect(isGuardEntry()).toBe(false);
});
