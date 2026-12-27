import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { PrintToolbar } from "./print-toolbar";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const print = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("print", print);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  print.mockReset();
  window.history.replaceState(null, "", "/");
});

test("Export to PDF opens the print window under the document's name", () => {
  window.history.replaceState(null, "", "/print?pdf=1");
  render(<PrintToolbar title="Spring offer" moduleLabel="Quote" />);
  expect(screen.getByText(/Save as PDF/)).toBeDefined();
  vi.advanceTimersByTime(1000);
  expect(print).toHaveBeenCalledTimes(1);
  expect(document.title).toBe("Quote - Spring offer");
});

test("Print Preview waits for the Print button", () => {
  window.history.replaceState(null, "", "/print");
  render(<PrintToolbar title="Spring offer" moduleLabel="Quote" />);
  vi.advanceTimersByTime(1000);
  expect(print).not.toHaveBeenCalled();
  expect(screen.queryByText(/Save as PDF/)).toBeNull();
});

test("the preview uses localized Print and Cancel actions immediately", () => {
  const close = vi.fn();
  render(<PrintToolbar title="Document" moduleLabel="Quote" onClose={close} preview />);
  expect(screen.getByRole("heading", { name: "Print Preview" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(print).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledOnce();
});
