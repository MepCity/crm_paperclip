import { cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { resetPreferenceStoreForTests } from "@/lib/preferences";
import { render } from "@/test/render";
import { ColumnResizeHandle } from "./column-resize-handle";
import { parseColumnWidths, useColumnWidths } from "./column-widths";

afterEach(() => {
  cleanup();
  resetPreferenceStoreForTests();
});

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

it("keeps widths per view and offers a reset only while there are any", () => {
  const { result } = renderHook(() => useColumnWidths("Leads", "v1"));
  expect(result.current.reset).toBeUndefined();
  act(() => result.current.resize("City", 300));
  act(() => result.current.resize("Email", 5000));
  expect(result.current.widths).toEqual({ City: 300, Email: 800 });
  act(() => result.current.resize("City", null));
  expect(result.current.widths).toEqual({ Email: 800 });
  act(() => result.current.reset?.());
  expect(result.current.widths).toEqual({});
});

it("ignores a stored value that is not a list of widths", () => {
  for (const text of ["", "null", "[", '{"City":"wide"}'])
    expect(parseColumnWidths(text)).toEqual({});
});
