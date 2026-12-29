import { expect, test } from "vitest";
import { contactLookupName, contactsRecordHeaderIdentity } from "./contacts-record-header";
import { contactRecord } from "./test-metadata";

test("builds a salutation and name without coercing unavailable lookup values", () => {
  expect(
    contactsRecordHeaderIdentity(
      contactRecord({
        Salutation: "Dr.",
        Full_Name: "Dr. Sample Person",
        Account_Name: "sample-id",
      }),
    ),
  ).toEqual({ title: "Dr. Sample Person" });
  expect(
    contactsRecordHeaderIdentity(
      contactRecord({ Salutation: "-None-", First_Name: "Sample", Last_Name: "Person" }),
    ),
  ).toEqual({ title: "Sample Person" });
  // The order the reader chose, and a surname that is a salutation elsewhere.
  expect(
    contactsRecordHeaderIdentity(contactRecord({ Salutation: "Dr.", Full_Name: "Bay Deniz Dr." })),
  ).toEqual({ title: "Bay Deniz Dr." });
});
test.each([null, undefined, "sample-id", 12, true, { id: "sample-id" }, { name: 12 }])(
  "ignores unavailable lookup display names %#",
  (value) => {
    expect(contactLookupName(value)).toBe("");
  },
);
test("reads a lookup name and produces active account subtitle link", () => {
  const reference = { module: "Accounts", id: "sample-account", name: "Sample Account" };
  expect(contactLookupName(reference)).toBe("Sample Account");
  expect(
    contactsRecordHeaderIdentity(
      contactRecord({ Full_Name: "Sample Person", Account_Name: reference }),
    ),
  ).toEqual({
    title: "Sample Person",
    subtitle: "Sample Account",
    subtitleHref: "/tab/Accounts/sample-account",
  });
  expect(
    contactsRecordHeaderIdentity(
      contactRecord({ Full_Name: "Sample Person", Account_Name: reference }),
      { orgSlug: "test-org" },
    ),
  ).toEqual({
    title: "Sample Person",
    subtitle: "Sample Account",
    subtitleHref: "/crm/test-org/tab/Accounts/sample-account",
  });
});
