// @vitest-environment jsdom
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { LineItemEditor } from "./line-item-editor";
import { EMPTY_HEADER, emptyRow } from "./line-item-model";
import { LineItemTable } from "./line-item-table";

const DOTTED = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

describe("line item views", () => {
  it("shows stored values read-only", () => {
    render(
      <FormatProvider format={DOTTED}>
        <LineItemTable
          title="Quoted Items"
          items={[
            {
              id: "1",
              Sequence_Number: 1,
              Product_Name: { name: "Widget" },
              Quantity: 2,
              List_Price: 100,
              Total: 200,
              Discount: 20,
              Tax: 36,
              Net_Total: 216,
            },
          ]}
          totals={{ Sub_Total: 216, Discount: 0, Tax: 0, Adjustment: 0, Grand_Total: 216 }}
        />
      </FormatProvider>,
    );
    expect(screen.getByText("Widget")).toBeTruthy();
    expect(document.querySelector('[data-total="grand"]')?.textContent).toBe("216,00");
  });

  it("shows a line price with the currency's two decimals", () => {
    render(
      <FormatProvider format={DOTTED}>
        <LineItemTable
          title="Quoted Items"
          items={[
            {
              id: "1",
              Product_Name: { name: "Precise" },
              Quantity: 1,
              List_Price: 1234.565,
              Total: 1234.57,
              Net_Total: 1234.57,
            },
          ]}
          totals={{ Sub_Total: 1234.57, Grand_Total: 1234.57 }}
        />
      </FormatProvider>,
    );
    const cells = [...document.querySelectorAll("tbody td")].map((cell) => cell.textContent);
    expect(cells).toContain("1.234,57");
    expect(cells).not.toContain("1.234,565");
  });

  it("lists the totals as Sub Total, Tax, Discount, Adjustment, Grand Total", () => {
    const order = () =>
      [...document.querySelectorAll(".line-items__totals dt")].map((term) =>
        term.textContent?.replace(/\s*\(TL\)$/, ""),
      );
    const expected = ["Sub Total", "Tax", "Discount", "Adjustment", "Grand Total"];
    render(
      <FormatProvider format={DOTTED}>
        <LineItemTable title="Quoted Items" items={[]} totals={{}} />
      </FormatProvider>,
    );
    expect(order()).toEqual(expected);
    cleanup();
    render(
      <FormatProvider format={DOTTED}>
        <LineItemEditor
          title="Quoted Items"
          rows={[emptyRow()]}
          header={EMPTY_HEADER}
          taxes={[]}
          onRowsChange={() => {}}
          onHeaderChange={() => {}}
        />
      </FormatProvider>,
    );
    expect(order()).toEqual(["Sub Total", "Tax", "Discount", "Adjustment", "Product Total"]);
  });

  it("lists the discount before the tax on orders", () => {
    render(
      <FormatProvider format={DOTTED}>
        <LineItemTable title="Ordered Items" items={[]} totals={{}} discountFirst />
        <LineItemEditor
          title="Ordered Items"
          rows={[emptyRow()]}
          header={EMPTY_HEADER}
          taxes={[]}
          discountFirst
          onRowsChange={() => {}}
          onHeaderChange={() => {}}
        />
      </FormatProvider>,
    );
    const order = [...document.querySelectorAll(".line-items__totals [data-total]")]
      .map((entry) => entry.getAttribute("data-total"))
      .filter((name) => name === "discount" || name === "tax");
    expect(order).toEqual(["discount", "tax", "discount", "tax"]);
  });

  it("editor adds and removes rows and shows live grand total", async () => {
    const calls: unknown[] = [];
    const row = {
      ...emptyRow(),
      product: { module: "Products", id: "p", name: "W" },
      listPrice: "10",
      quantity: "3",
    };
    render(
      <FormatProvider format={DOTTED}>
        <LineItemEditor
          title="Quoted Items"
          rows={[row]}
          header={EMPTY_HEADER}
          taxes={[]}
          onRowsChange={(next) => calls.push(next)}
          onHeaderChange={() => {}}
        />
      </FormatProvider>,
    );
    expect(document.querySelector('[data-total="grand"]')?.textContent).toBe("30,00");
    screen.getByText("Add row").click();
    const actions = screen.getByRole("button", { name: "Actions for row 1" });
    const table = screen.getByRole("table", { name: "Quoted Items" });
    expect(table.parentElement?.classList.contains("line-items__scroll")).toBe(true);
    expect(table.querySelector("tbody tr td:first-child")?.contains(actions)).toBe(true);
    actions.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete row 1" }));
    expect((calls[0] as unknown[]).length).toBe(2);
    expect((calls[1] as unknown[]).length).toBe(0);
    expect(document.querySelector('[data-total="order"]')?.textContent).toBe("TL 30,00");
  });

  it("reorders from the keyboard and from the drag handle without changing row values", async () => {
    function Editor() {
      const [rows, setRows] = useState(() => [
        { ...emptyRow(), description: "First" },
        { ...emptyRow(), description: "Second" },
      ]);
      return (
        <LineItemEditor
          title="Quoted Items"
          rows={rows}
          header={EMPTY_HEADER}
          taxes={[]}
          onRowsChange={setRows}
          onHeaderChange={() => {}}
        />
      );
    }
    const { container } = render(<Editor />);
    const user = userEvent.setup();
    const actions = screen.getByRole("button", { name: "Actions for row 2" });
    actions.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Move row 2 up" }));
    expect(screen.getByRole("textbox", { name: "Description 1" })).toHaveProperty(
      "value",
      "Second",
    );

    const handle = container.querySelector('[data-line-row="0"] [draggable="true"]');
    const destination = container.querySelector('[data-line-row="1"]');
    if (!handle || !destination) throw new Error("Missing line rows");
    const dataTransfer = { setData() {}, effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(handle, { dataTransfer });
    fireEvent.dragOver(destination, { dataTransfer });
    fireEvent.drop(destination, { dataTransfer });
    expect(screen.getByRole("textbox", { name: "Description 1" })).toHaveProperty("value", "First");
  });

  it("uses the home currency's symbol placement on the order total", () => {
    const format = {
      ...DOTTED,
      currencies: {
        TRY: {
          symbol: "TL",
          prefixSymbol: false,
          decimalPlaces: 2,
          exchangeRate: 1,
          isActive: true,
        },
      },
    };
    const row = {
      ...emptyRow(),
      product: { module: "Products", id: "p", name: "Widget" },
      listPrice: "10",
      quantity: "3",
    };
    const { container } = render(
      <FormatProvider format={format}>
        <LineItemEditor
          title="Quoted Items"
          rows={[row]}
          header={EMPTY_HEADER}
          taxes={[]}
          onRowsChange={() => {}}
          onHeaderChange={() => {}}
        />
      </FormatProvider>,
    );
    expect(container.querySelector('[data-total="order"]')?.textContent).toBe("30,00 TL");
  });

  it("shows the Turkish labels and keeps renamed fields", () => {
    render(
      <LanguageProvider language="tr">
        <FormatProvider format={DOTTED}>
          <LineItemEditor
            title="Sipariş Kalemleri"
            labels={{ List_Price: "Birim Bedeli" }}
            rows={[emptyRow()]}
            header={EMPTY_HEADER}
            taxes={[]}
            onRowsChange={() => {}}
            onHeaderChange={() => {}}
          />
        </FormatProvider>
      </LanguageProvider>,
    );
    expect(screen.getByRole("columnheader", { name: "Seri Numarası" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Birim Bedeli 1" })).toBeTruthy();
    expect(
      screen.getByRole("textbox", { name: "Ürün Adı 1" }).getAttribute("placeholder"),
    ).toBeNull();
    expect(screen.getByPlaceholderText("Açıklama")).toBeTruthy();
    expect(screen.getByText("Ürün Toplamı").textContent).toBe("Ürün Toplamı (TL)");
    expect(screen.getByText("Sipariş Toplamı :")).toBeTruthy();
    expect(screen.getByText("TL 0")).toBeTruthy();
  });
});
