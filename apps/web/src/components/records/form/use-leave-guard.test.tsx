import { cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LEAVE_GUARD_STATE_KEY, type LeaveRequest, useLeaveGuard } from "./use-leave-guard";

afterEach(cleanup);

function Harness(props: {
  dirty: boolean;
  ask: (request: LeaveRequest) => void;
  navigate: (path: string) => void;
}) {
  const guard = useLeaveGuard({
    isDirty: () => props.dirty,
    ask: props.ask,
    navigate: props.navigate,
  });
  if (props.dirty) guard.arm();
  return (
    <div>
      <a href="/crm/org/tab/Accounts/list">Accounts</a>
      <a href="/crm/org/tab/Accounts/list" target="_blank" rel="noopener">
        New tab
      </a>
    </div>
  );
}

function clickLink(name: string) {
  const link = [...document.querySelectorAll("a")].find((node) => node.textContent === name);
  if (!link) throw new Error(`missing link ${name}`);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(event);
  return event;
}

test("a changed form stops an in-app link and asks first", () => {
  const ask = vi.fn();
  const navigate = vi.fn();
  render(<Harness dirty ask={ask} navigate={navigate} />);
  const event = clickLink("Accounts");
  expect(event.defaultPrevented).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
});

test("leaving after the question opens the link's path", async () => {
  let request: LeaveRequest | undefined;
  const navigate = vi.fn();
  render(
    <Harness
      dirty
      ask={(next) => {
        request = next;
      }}
      navigate={navigate}
    />,
  );
  clickLink("Accounts");
  request?.leave();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith("/crm/org/tab/Accounts/list"));
});

test("an unchanged form lets links through without a question", () => {
  const ask = vi.fn();
  render(<Harness dirty={false} ask={ask} navigate={() => {}} />);
  const event = clickLink("Accounts");
  event.preventDefault();
  expect(ask).not.toHaveBeenCalled();
});

test("links that open a new tab are never stopped", () => {
  const ask = vi.fn();
  render(<Harness dirty ask={ask} navigate={() => {}} />);
  const event = clickLink("New tab");
  expect(ask).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});

test("a changed form adds a guard history entry and asks on Back", async () => {
  const ask = vi.fn();
  render(<Harness dirty ask={ask} navigate={() => {}} />);
  expect(window.history.state?.[LEAVE_GUARD_STATE_KEY]).toBe(true);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  expect(ask).toHaveBeenCalledTimes(1);
});

test("a changed form asks the browser before a reload", () => {
  render(<Harness dirty ask={() => {}} navigate={() => {}} />);
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

test("a released form navigates only after the router has heard the step back", async () => {
  const order: string[] = [];
  let release: () => Promise<void> = async () => {};
  function Form() {
    const guard = useLeaveGuard({ isDirty: () => true, ask: () => {}, navigate: () => {} });
    release = guard.release;
    useEffect(() => guard.arm(), [guard.arm]);
    return null;
  }
  render(<Form />);
  // On a page opened by its address the router listens after the form does.
  const router = () => order.push("router");
  window.addEventListener("popstate", router);
  await release().then(() => order.push("navigate"));
  window.removeEventListener("popstate", router);
  expect(order).toEqual(["router", "navigate"]);
});
