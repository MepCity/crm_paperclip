import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { render } from "@/test/render";
import { DecimalInput, type DecimalValue } from "./decimal-field";

afterEach(cleanup);
const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

function Editor({ onChange }: { onChange: (value: number) => void }) {
  const [value, setValue] = useState(3);
  return (
    <FormatProvider format={format}>
      <DecimalInput
        aria-label="Days"
        label="Days"
        required
        minValue={0}
        maximumFractionDigits={0}
        value={value}
        onChange={(next: DecimalValue) => {
          const number = typeof next === "number" ? next : Number.NaN;
          setValue(number);
          onChange(number);
        }}
      />
    </FormatProvider>
  );
}

test("a model that only holds numbers keeps the typed text and its error", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(<Editor onChange={change} />);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Days" });
  for (const text of ["1.23.4", "-1", "1,5"]) {
    await user.clear(input);
    await user.type(input, text);
    await user.tab();
    expect(input.value).toBe(text);
    expect(screen.getByRole("alert").textContent).toContain("Days");
    expect(change).toHaveBeenLastCalledWith(Number.NaN);
  }
  await user.clear(input);
  await user.tab();
  expect(screen.getByRole("alert")).toBeTruthy();
  await user.type(input, "2.500");
  await user.tab();
  expect(change).toHaveBeenLastCalledWith(2500);
  expect(screen.queryByRole("alert")).toBeNull();
});
