import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Skyline } from "./skyline";

afterEach(cleanup);

test("the drawing is silent for screen readers and repeats no window", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { container } = render(<Skyline />);
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});
