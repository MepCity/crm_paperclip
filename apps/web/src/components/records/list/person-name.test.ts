import type { FieldValue } from "@crm/core/records";
import { expect, it } from "vitest";
import { listCellValue, listNameFields } from "./person-name";

const shown = (Full_Name: string, Salutation: FieldValue, First_Name: string, Last_Name: string) =>
  listCellValue({ fields: { Salutation, First_Name, Last_Name } }, "Full_Name", Full_Name);

it("leaves out the salutation the record has, in any order of the name", () => {
  expect(shown("Mr. Ada Lovelace", "Mr.", "Ada", "Lovelace")).toBe("Ada Lovelace");
  expect(shown("Lovelace Ada Mr.", "Mr.", "Ada", "Lovelace")).toBe("Lovelace Ada");
  expect(shown("Ada Hon. Lovelace", "Hon.", "Ada", "Lovelace")).toBe("Ada Lovelace");
  expect(shown("Sayın Deniz Sayın", "Sayın", "Deniz", "Sayın")).toBe("Deniz Sayın");
  expect(shown("Deniz Bay Bay", "Bay", "Deniz", "Bay")).toBe("Deniz Bay");
});

it("never takes a word of the name for a salutation", () => {
  for (const last of ["Sayın", "Bay", "Hanım", "Sayınsoy", "Kaya"])
    for (const none of [null, "", "-None-"])
      expect(shown(`Deniz ${last}`, none, "Deniz", last)).toBe(`Deniz ${last}`);
  expect(shown("Bay Deniz", null, "", "Bay Deniz")).toBe("Bay Deniz");
  // Without the parts, or behind a mask, nothing is known about the name.
  expect(listCellValue({ fields: {} }, "Full_Name", "Mr. Ada")).toBe("Mr. Ada");
  expect(shown("M***", "Mr.", "Ada", "Lovelace")).toBe("M***");
  expect(listCellValue({ fields: { Salutation: "Mr." } }, "Company", "Mr. Tea")).toBe("Mr. Tea");
});

it("asks for the parts of a name only where a list shows names", () => {
  const fields = ["Salutation", "Last_Name", "Full_Name", "Email"].map((apiName) => ({ apiName }));
  expect(listNameFields(["Full_Name", "Email"], fields)).toEqual(["Salutation", "Last_Name"]);
  expect(listNameFields(["Email"], fields)).toEqual([]);
});
