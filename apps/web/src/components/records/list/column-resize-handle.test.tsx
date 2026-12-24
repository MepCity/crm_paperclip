import type { ViewListSettings } from "@crm/core/records";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { ColumnResizeHandle } from "./column-resize-handle";
import { columnWidthsOf, parseColumnWidths } from "./column-widths";

afterEach(cleanup);

function renderHandle() {
  const onDraft = vi.fn();
  const onResize = vi.fn();
  render(<ColumnResizeHandle label="City" width={200} onDraft={onDraft} onResize={onResize} />);
  return { handle: screen.getByRole("separator"), onDraft, onResize };
}

it("follows the pointer and keeps the width when it is let go", () => {
  const { handle, onDraft, onResize } = renderHandle();
  fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
  fireEvent.pointerMove(handle, { clientX: 560 });
  expect(onDraft).toHaveBeenLastCalledWith(260);
  fireEvent.pointerMove(handle, { clientX: 0 });
  fireEvent.pointerUp(handle);
  expect(onDraft).toHaveBeenLastCalledWith(null);
  expect(onResize).toHaveBeenCalledExactlyOnceWith(80);
});

it("does nothing for a press without a move", () => {
  const { handle, onResize } = renderHandle();
  fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
  fireEvent.pointerUp(handle);
  expect(onResize).not.toHaveBeenCalled();
});

it("moves with the arrow keys and resets with a double click", () => {
  const { handle, onResize } = renderHandle();
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(onResize).toHaveBeenLastCalledWith(220);
  fireEvent.doubleClick(handle);
  expect(onResize).toHaveBeenLastCalledWith(null);
});

it("changes one width of a view and offers a reset only while there are any", () => {
  const change = vi.fn();
  const of = (widths?: ViewListSettings["widths"]) =>
    columnWidthsOf(widths ? { widths } : {}, change);
  expect(of().reset).toBeUndefined();
  of({ City: 300 }).resize("Email", 5000);
  expect(change).toHaveBeenLastCalledWith({ widths: { City: 300, Email: 800 } });
  of({ City: 300, Email: 800 }).resize("City", null);
  expect(change).toHaveBeenLastCalledWith({ widths: { Email: 800 } });
  of({ Email: 800 }).resize("Email", null);
  expect(change).toHaveBeenLastCalledWith({ widths: null });
  of({ Email: 800 }).reset?.();
  expect(change).toHaveBeenLastCalledWith({ widths: null });
});

it("ignores a stored value that is not a list of widths", () => {
  for (const text of ["", "null", "[", '{"City":"wide"}'])
    expect(parseColumnWidths(text)).toEqual({});
});
