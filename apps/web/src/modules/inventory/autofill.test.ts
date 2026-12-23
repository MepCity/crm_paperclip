import type { RecordData } from "@crm/core/records";
import { RESTRICTED_ID, RESTRICTED_NAME } from "@crm/core/records/restricted";
import { expect, test } from "vitest";
import { salesOrderFills } from "./autofill";

test("an order takes the price of a quote line but not a price book the user may not see", () => {
  const line = { Product_Name: { module: "Products", id: "1" }, Quantity: 2, List_Price: 40 };
  const seen = { module: "Price_Books", id: "7", name: "Bulk" };
  const quote = {
    id: "q",
    fields: {
      Subject: "Agreed",
      Quoted_Items: [
        { ...line, Price_Book_Name: { ...seen, id: RESTRICTED_ID, name: RESTRICTED_NAME } },
        { ...line, Price_Book_Name: seen },
      ],
    },
  } as unknown as RecordData;
  expect(salesOrderFills.lookupFills.Quote_Name(quote).Ordered_Items).toMatchObject([
    { List_Price: 40, Price_Book_Name: null },
    { List_Price: 40, Price_Book_Name: { id: "7" } },
  ]);
});
