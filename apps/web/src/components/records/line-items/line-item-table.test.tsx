// @vitest-environment jsdom
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { LineItemEditor } from "./line-item-editor";
import { EMPTY_HEADER, emptyRow } from "./line-item-model";
import { LineItemTable } from "./line-item-table";

const DOTTED = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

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
    expect(order()).toEqual(expected);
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

  it("editor adds and removes rows and shows live grand total", () => {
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
    screen.getByLabelText("Delete row 1").click();
    expect((calls[0] as unknown[]).length).toBe(2);
    expect((calls[1] as unknown[]).length).toBe(0);
  });
});
