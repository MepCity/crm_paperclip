import type { FieldDefinition, RecordData } from "@crm/core/records";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import {
  MailAddress,
  MaskedInput,
  MaskToggle,
  RecordMasksProvider,
  useRecordMasks,
} from "./masked-values";

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: ask }));
vi.mock("@/lib/api/client/provider", () => ({ useOptionalOrgSlug: () => "o" }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const MASK = "+90541*******";
const REAL = "+905417008919";
const phone = (open: boolean) =>
  ({
    ...{ apiName: "Phone", label: "Phone", dataType: "phone", readOnly: false },
    masked: { type: "phone", open },
  }) as unknown as FieldDefinition;
const record: RecordData = { id: "1", fields: { Phone: MASK } };

function Value({ field }: { field: FieldDefinition }) {
  const shown = useRecordMasks()?.value("Phone") ?? MASK;
  return (
    <p>
      <span>{String(shown)}</span>
      <MaskToggle field={field} value={MASK} />
    </p>
  );
}
function Input({
  field,
  onChange,
}: {
  field: FieldDefinition;
  onChange: (value: unknown) => void;
}) {
  const [value, setValue] = useState(MASK);
  return (
    <MaskedInput
      id="phone"
      field={field}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(String(next ?? ""));
      }}
    />
  );
}
const page = (children: React.ReactNode) =>
  render(
    <RecordMasksProvider module="Leads" record={record}>
      {children}
    </RecordMasksProvider>,
  );

describe("a masked value on a page", () => {
  it("is shown on request to somebody who may see it, and hidden again", async () => {
    ask.mockResolvedValue({ data: [{ id: "1", fields: { Phone: REAL } }] });
    const user = userEvent.setup();
    page(<Value field={phone(true)} />);
    expect(screen.getByText(MASK)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Phone/ }));
    expect(await screen.findByText(REAL)).toBeTruthy();
    expect(ask).toHaveBeenCalledWith("o", "/crm/v2.2/Leads/actions/unmask", {
      method: "POST",
      body: { ids: ["1"], fields: ["Phone"] },
    });
    await user.click(screen.getByRole("button", { name: /Phone/ }));
    expect(screen.getByText(MASK)).toBeTruthy();
  });

  it("offers nothing to somebody who only sees the mask", () => {
    page(<Value field={phone(false)} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stays covered when the server refuses", async () => {
    ask.mockRejectedValue(new Error("no"));
    const user = userEvent.setup();
    page(<Value field={phone(true)} />);
    await user.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false));
    expect(screen.getByText(MASK)).toBeTruthy();
  });

  it("is no address to write to", () => {
    render(<MailAddress address="*****@example.com" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("a masked value in a form", () => {
  it("cannot be edited in place, only emptied", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    page(<Input field={phone(false)} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "Phone" });
    await user.type(input, "5");
    expect((input as HTMLInputElement).value).toBe(MASK);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await user.click(screen.getByRole("button"));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("is replaced by its value for somebody who may see it", async () => {
    ask.mockResolvedValue({ data: [{ id: "1", fields: { Phone: REAL } }] });
    const onChange = vi.fn();
    const user = userEvent.setup();
    page(<Input field={phone(true)} onChange={onChange} />);
    await user.click(screen.getAllByRole("button")[0] as HTMLElement);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(REAL));
  });
});
