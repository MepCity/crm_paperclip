import { cleanup, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { DateTimeInput } from "./datetime-input";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

// Times read in the organization's zone, Europe/Istanbul (UTC+3) by default, on any machine.
describe("DateTimeInput", () => {
  it("shows the date and time parts of the value", () => {
    render(
      <DateTimeInput id="from" label="From" value="2026-05-12T06:30:00.000Z" onChange={vi.fn()} />,
    );
    expect(screen.getByLabelText("From date")).toHaveProperty("value", "12.05.2026");
    expect(screen.getByLabelText("From time")).toHaveProperty("value", "09:30");
  });

  it("is empty for a null value", () => {
    render(<DateTimeInput id="from" label="From" value={null} onChange={vi.fn()} />);
    expect(screen.getByLabelText("From date")).toHaveProperty("value", "");
    expect(screen.getByLabelText("From time")).toHaveProperty("value", "");
  });

  it("reports the combined ISO value once both parts are filled", () => {
    const onChange = vi.fn();
    render(<DateTimeInput id="from" label="From" value={null} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "12.05.2026" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    fireEvent.change(screen.getByLabelText("From time"), { target: { value: "09:30" } });
    expect(onChange).toHaveBeenLastCalledWith("2026-05-12T06:30:00.000Z");
  });

  it("reports null for an invalid day", () => {
    const onChange = vi.fn();
    render(<DateTimeInput id="from" label="From" value={null} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("From time"), { target: { value: "09:30" } });
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "31.02.2026" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("hides the time and stores the UTC day when dateOnly", () => {
    const onChange = vi.fn();
    render(<DateTimeInput id="from" label="From" value={null} dateOnly onChange={onChange} />);
    expect(screen.queryByLabelText("From time")).toBeNull();
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "12.05.2026" } });
    expect(onChange).toHaveBeenLastCalledWith("2026-05-12T00:00:00.000Z");
  });
});

for (const dateOnly of [false, true]) {
  it(`selects a calendar day and preserves ${dateOnly ? "all-day UTC storage" : "the local time"}`, async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Controlled() {
      const [value, setValue] = useState(
        dateOnly ? "2026-11-10T00:00:00.000Z" : "2026-11-10T06:30:00.000Z",
      );
      return (
        <DateTimeInput
          id="from"
          label="From"
          dateOnly={dateOnly}
          value={value}
          onChange={(next) => {
            setValue(next ?? "");
            onChange(next);
          }}
        />
      );
    }
    render(<Controlled />);
    await user.click(screen.getByLabelText("From date"));
    await user.click(screen.getByRole("button", { name: /November 15, 2026/ }));
    expect(screen.getByLabelText("From date")).toHaveProperty("value", "15.11.2026");
    expect(onChange).toHaveBeenLastCalledWith(
      dateOnly ? "2026-11-15T00:00:00.000Z" : "2026-11-15T06:30:00.000Z",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    if (!dateOnly) expect(screen.getByLabelText("From time")).toHaveProperty("value", "09:30");
  });
}

it("shows and edits Turkish day periods without changing ISO storage", () => {
  const onChange = vi.fn();
  render(
    <LanguageProvider language="tr">
      <DateTimeInput
        id="tr-from"
        label="Başlangıç"
        value={"2026-05-12T12:30:00.000Z"}
        onChange={onChange}
      />
    </LanguageProvider>,
  );
  const time = screen.getByLabelText("Başlangıç saat");
  expect(time).toHaveProperty("value", "03:30 ÖS");
  fireEvent.change(time, { target: { value: "12:15 ÖÖ" } });
  expect(onChange).toHaveBeenLastCalledWith("2026-05-11T21:15:00.000Z");
  fireEvent.change(time, { target: { value: "12:15 ÖS" } });
  expect(onChange).toHaveBeenLastCalledWith("2026-05-12T09:15:00.000Z");
});

it("keeps a time-only draft until a date completes it", () => {
  const onChange = vi.fn();
  render(
    <DateTimeInput id="call" label="Start" value={null} initialTime="09:35" onChange={onChange} />,
  );
  expect(screen.getByLabelText("Start date")).toHaveProperty("value", "");
  expect(screen.getByLabelText("Start time")).toHaveProperty("value", "09:35");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "12.05.2026" } });
  expect(onChange).toHaveBeenLastCalledWith("2026-05-12T06:35:00.000Z");
});
