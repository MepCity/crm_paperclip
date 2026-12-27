import { expect, it } from "vitest";
import { listPersonName, salutationLabelsFrom } from "./person-name";

it("strips salutations from Leads and Contacts Full_Name in any name order", () => {
  expect(listPersonName("Leads", "Full_Name", "Mr. Ada Lovelace")).toBe("Ada Lovelace");
  expect(listPersonName("Contacts", "Full_Name", "Ms. Jane Doe")).toBe("Jane Doe");
  expect(listPersonName("Leads", "Full_Name", "Bay Ahmet Demir")).toBe("Ahmet Demir");
  expect(listPersonName("Contacts", "Full_Name", "Bayan Zeynep Ak")).toBe("Zeynep Ak");
  expect(listPersonName("Leads", "Full_Name", "Ada Lovelace Mr.")).toBe("Ada Lovelace");
  expect(listPersonName("Leads", "Full_Name", "Ada Dr. Lovelace")).toBe("Ada Lovelace");
  expect(listPersonName("Leads", "Full_Name", "Sn. Ali Kaya", "Sn.")).toBe("Ali Kaya");
  expect(listPersonName("Contacts", "Full_Name", "Hon. Maria Silva", undefined, ["Hon."])).toBe(
    "Maria Silva",
  );
});

it("leaves partial-word names, non-person modules, and other fields untouched", () => {
  expect(listPersonName("Leads", "Full_Name", "Drew Smith")).toBe("Drew Smith");
  expect(listPersonName("Leads", "Full_Name", "Bayram Kaya")).toBe("Bayram Kaya");
  expect(listPersonName("Leads", "Full_Name", "Mr.")).toBe("Mr.");
  expect(listPersonName("Leads", "Company", "Mr. Coffee Co")).toBe("Mr. Coffee Co");
  expect(listPersonName("Accounts", "Full_Name", "Mr. Account")).toBe("Mr. Account");
  expect(listPersonName("Leads", "Full_Name", null)).toBeNull();
});

it("extracts salutation labels from field metadata without -None-", () => {
  expect(
    salutationLabelsFrom([
      {
        apiName: "Salutation",
        picklist: [
          { storedValue: "-None-", displayValue: "-None-" },
          { storedValue: "Mr.", displayValue: "Bay" },
          { storedValue: "Dr.", displayValue: "Dr." },
        ],
      },
    ]),
  ).toEqual(["Mr.", "Bay", "Dr."]);
});
