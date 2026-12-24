import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { type ClientRecordService, ClientRecordServiceProvider } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { LineItemsField } from "./line-items-field";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./use-taxes", () => ({
  useOrganisationTaxes: () => ({ taxes: [], state: "ready", reload: () => undefined }),
}));
afterEach(cleanup);

const TURKISH = { ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: "." };
const RULE = { id: "r", name: "Hacim", field: "List_Price" as const };
type Line = { Quantity: number; List_Price: number; Price_Rule?: unknown };

/** A service that prices from ten units on at 90, and below at the unit price of 100. */
const service = (rules = true) => {
  const previewLines = vi.fn(
    async (_module: string, { input }: { input: { Items?: unknown } }) => ({
      rules,
      from: [0],
      changes: [],
      suggestions: [],
      lines: ((input as Record<string, unknown>).Quoted_Items as Line[]).map((line) => ({
        ...line,
        List_Price: line.Quantity >= 10 ? 90 : 100,
        Discount: 0,
        Discount_Percentage: null,
        Price_Book_Name: null,
        Price_Rule: line.Quantity >= 10 ? RULE : undefined,
      })),
    }),
  );
  return { previewLines } as unknown as ClientRecordService & {
    previewLines: typeof previewLines;
  };
};

function Form({ start, written }: { start: Record<string, unknown>; written: unknown[] }) {
  const [values, setValues] = useState(start);
  return (
    <LineItemsField
      field="Quoted_Items"
      title="Kalemler"
      values={values}
      errors={{}}
      document={{ input: () => ({ Subject: "Q" }) }}
      onChange={(writes) => {
        written.push(writes.Quoted_Items);
        setValues((now) => ({ ...now, ...writes }));
      }}
    />
  );
}
const show = (records: ClientRecordService, line: Record<string, unknown>) => {
  const written: unknown[] = [];
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={TURKISH}>
        <ClientRecordServiceProvider service={records}>
          <Form
            written={written}
            start={{
              Quoted_Items: [
                {
                  Product_Name: { module: "Products", id: "p1", name: "Boru" },
                  Quantity: 1,
                  List_Price: 100,
                  Discount: 0,
                  ...line,
                },
              ],
            }}
          />
        </ClientRecordServiceProvider>
      </FormatProvider>
    </LanguageProvider>,
  );
  return written;
};
const quantity = () => screen.getByRole("textbox", { name: /^Miktar/ }) as HTMLInputElement;
const price = () => screen.getByRole("textbox", { name: /^Teklif Fiyatı/ }) as HTMLInputElement;

it("shows the price that saving will store, closed to typing, and takes it back", async () => {
  const user = userEvent.setup();
  const records = service();
  const written = show(records, {});
  await user.clear(quantity());
  await user.type(quantity(), "10");
  await waitFor(() => expect(price().value).toBe("90"));
  expect(price().readOnly).toBe(true);
  expect(screen.getByText("Fiyat kuralı: Hacim")).toBeTruthy();
  expect(written.at(-1)).toEqual([expect.objectContaining({ List_Price: 90, Price_Rule: RULE })]);
  const asked = records.previewLines.mock.calls.length;
  await new Promise((done) => setTimeout(done, 500));
  // The answer itself is no reason to ask again.
  expect(records.previewLines).toHaveBeenCalledTimes(asked);

  await user.clear(quantity());
  await user.type(quantity(), "2");
  await waitFor(() => expect(price().value).toBe("100"));
  expect(price().readOnly).toBe(false);
  expect(screen.queryByText(/Fiyat kuralı/)).toBeNull();
});

it("leaves a stored line open to typing until its quantity changes", async () => {
  const user = userEvent.setup();
  show(service(), { id: "l1", Quantity: 12, List_Price: 90, Price_Rule: RULE });
  expect(price().readOnly).toBe(false);
  await user.clear(quantity());
  await user.type(quantity(), "13");
  expect(price().readOnly).toBe(true);
});

it("asks once where no rule is switched on", async () => {
  const user = userEvent.setup();
  const records = service(false);
  show(records, {});
  await waitFor(() => expect(records.previewLines).toHaveBeenCalledTimes(1));
  await user.clear(quantity());
  await user.type(quantity(), "50");
  await new Promise((done) => setTimeout(done, 500));
  expect(records.previewLines).toHaveBeenCalledTimes(1);
  expect(price().value).toBe("100");
});
