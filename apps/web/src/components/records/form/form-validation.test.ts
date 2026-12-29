import type { FieldDefinition } from "@crm/core/records";
import { expect, test } from "vitest";
import {
  isEmailFormatValid,
  validateRecordForm,
  validationEmptyMessage,
  validationFormatMessage,
} from "./form-validation";

const views = { view: true, create: true, edit: true, quickCreate: false };

function field(
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
  required = false,
): FieldDefinition {
  return {
    apiName,
    label,
    dataType,
    required,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views,
  };
}

test("validation messages include field labels", () => {
  expect(validationEmptyMessage("Company")).toBe("Company cannot be empty.");
  expect(validationFormatMessage("Email")).toBe("Please enter a valid Email.");
});

test("optional empty fields stay valid", () => {
  const fields = [field("Email", "Email", "email", false)];
  expect(validateRecordForm(fields, { Email: null }, (f) => f.label)).toEqual({});
});

test("required empty fields fail with empty message", () => {
  const fields = [
    field("Company", "Company", "text", true),
    field("Last_Name", "Last Name", "text", true),
  ];
  const errors = validateRecordForm(fields, {}, (f) => f.label);
  expect(errors).toEqual({
    Company: "Company cannot be empty.",
    Last_Name: "Last Name cannot be empty.",
  });
});

test("a required checkbox that nobody touched is unticked, not empty", () => {
  const fields = [field("Agreed", "Agreed", "boolean", true)];
  for (const values of [{}, { Agreed: null }, { Agreed: false }])
    expect(validateRecordForm(fields, values, (f) => f.label)).toEqual({});
});

test("email and integer format failures use format message", () => {
  const fields = [
    field("Email", "Email", "email", false),
    field("No_of_Employees", "No. of Employees", "integer", false),
  ];
  const errors = validateRecordForm(
    fields,
    { Email: "not-an-email", No_of_Employees: 12.5 },
    (f) => f.label,
  );
  expect(errors.Email).toBe("Please enter a valid Email.");
  expect(errors.No_of_Employees).toBe("Please enter a valid No. of Employees.");
});

test("a coordinate off the globe uses the format message; the edges pass", () => {
  const fields = [
    field("Latitude", "Latitude", "double"),
    field("Billing_Longitude", "Billing Longitude", "double"),
  ];
  expect(
    validateRecordForm(fields, { Latitude: 999, Billing_Longitude: -180.5 }, (f) => f.label),
  ).toEqual({
    Latitude: "Please enter a valid Latitude.",
    Billing_Longitude: "Please enter a valid Billing Longitude.",
  });
  expect(
    validateRecordForm(fields, { Latitude: -90, Billing_Longitude: 180 }, (f) => f.label),
  ).toEqual({});
});

test("whole numbers and empty optional integers pass", () => {
  const fields = [field("No_of_Employees", "No. of Employees", "integer", false)];
  for (const value of [12, 0, null]) {
    expect(validateRecordForm(fields, { No_of_Employees: value }, (f) => f.label)).toEqual({});
  }
});

test("bigint accepts digit text and reports an entry that is not digits", () => {
  const optional = [field("Account_Number", "Account Number", "bigint", false)];
  for (const value of ["9007199254740993", "0", " 123456789012345678 ", null]) {
    expect(validateRecordForm(optional, { Account_Number: value }, (f) => f.label)).toEqual({});
  }
  for (const value of ["12a", "1.5", "12 34", "1e5", "-5", 123456789012, 12.5]) {
    expect(validateRecordForm(optional, { Account_Number: value }, (f) => f.label)).toEqual({
      Account_Number: "Please enter a valid Account Number.",
    });
  }
  const required = [field("Account_Number", "Account Number", "bigint", true)];
  expect(validateRecordForm(required, {}, (f) => f.label)).toEqual({
    Account_Number: "Account Number cannot be empty.",
  });
  // Spaces alone are a cleared field, not a format failure.
  expect(validateRecordForm(required, { Account_Number: "   " }, (f) => f.label)).toEqual({
    Account_Number: "Account Number cannot be empty.",
  });
});

test("a number field an organization added can be negative", () => {
  const added = [{ ...field("Delta", "Delta", "bigint", false), custom: true }];
  expect(validateRecordForm(added, { Delta: "-5" }, (f) => f.label)).toEqual({});
  expect(validateRecordForm(added, { Delta: "5-" }, (f) => f.label)).toEqual({
    Delta: "Please enter a valid Delta.",
  });
});

test("isEmailFormatValid accepts common addresses", () => {
  expect(isEmailFormatValid("user@example.test")).toBe(true);
  expect(isEmailFormatValid("bad")).toBe(false);
  expect(isEmailFormatValid("İnfo@örnek.test")).toBe(true);
  expect(isEmailFormatValid("İnfo@örnek")).toBe(false);
});

test("date accepts a real day and an empty field", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", false)];
  for (const value of ["2026-02-15", "2024-02-29", null]) {
    expect(validateRecordForm(fields, { Date_of_Birth: value }, (f) => f.label)).toEqual({});
  }
});

test("date rejects a day that never happened", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", false)];
  expect(validateRecordForm(fields, { Date_of_Birth: "2026-02-30" }, (f) => f.label)).toEqual({
    Date_of_Birth: "Please enter a valid Date of Birth.",
  });
});

test("date rejects a half-typed entry instead of reading it as empty", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", false)];
  for (const value of ["1", "15.", "15.02", "15.02.202", "1.2.2024"]) {
    expect(validateRecordForm(fields, { Date_of_Birth: value }, (f) => f.label)).toEqual({
      Date_of_Birth: "Please enter a valid Date of Birth.",
    });
  }
});

test("an optional date stays valid when the entry is really cleared", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", false)];
  expect(validateRecordForm(fields, { Date_of_Birth: null }, (f) => f.label)).toEqual({});
  const requiredFields = [field("Date_of_Birth", "Date of Birth", "date", true)];
  expect(validateRecordForm(requiredFields, { Date_of_Birth: null }, (f) => f.label)).toEqual({
    Date_of_Birth: "Date of Birth cannot be empty.",
  });
  // Half an entry is not empty, so a required field reports the format, not the empty message.
  expect(
    validateRecordForm(requiredFields, { Date_of_Birth: "15.02.202" }, (f) => f.label),
  ).toEqual({ Date_of_Birth: "Please enter a valid Date of Birth." });
});

test("date rejects anything outside the contract shape", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", false)];
  for (const value of ["15.02.2026", "2026-2-15", "2026-13-01", 20260215, true]) {
    expect(validateRecordForm(fields, { Date_of_Birth: value }, (f) => f.label)).toEqual({
      Date_of_Birth: "Please enter a valid Date of Birth.",
    });
  }
});

test("required date reports the empty message before the format", () => {
  const fields = [field("Date_of_Birth", "Date of Birth", "date", true)];
  expect(validateRecordForm(fields, {}, (f) => f.label)).toEqual({
    Date_of_Birth: "Date of Birth cannot be empty.",
  });
});

test("a required datetime must be filled and a filled one must be a real timestamp", () => {
  const fields = [field("Start_DateTime", "From", "datetime", true)];
  expect(validateRecordForm(fields, {}, (f) => f.label)).toEqual({
    Start_DateTime: "From cannot be empty.",
  });
  expect(validateRecordForm(fields, { Start_DateTime: "nope" }, (f) => f.label)).toEqual({
    Start_DateTime: "Please enter a valid From.",
  });
  expect(
    validateRecordForm(fields, { Start_DateTime: "2026-10-14T09:00:00.000Z" }, (f) => f.label),
  ).toEqual({});
});

test("required lookup fields require a populated reference", () => {
  const fields = [field("Account_Name", "Account Name", "lookup", true)];
  expect(validateRecordForm(fields, {}, (f) => f.label)).toEqual({
    Account_Name: "Account Name cannot be empty.",
  });
  expect(validateRecordForm(fields, { Account_Name: null }, (f) => f.label)).toEqual({
    Account_Name: "Account Name cannot be empty.",
  });
  expect(
    validateRecordForm(
      fields,
      { Account_Name: { module: "Accounts", id: "", name: "" } },
      (f) => f.label,
    ),
  ).toEqual({
    Account_Name: "Account Name cannot be empty.",
  });
  expect(
    validateRecordForm(
      fields,
      { Account_Name: { module: "Accounts", id: "acc-1", name: "Acme" } },
      (f) => f.label,
    ),
  ).toEqual({});
});

test("optional lookup fields accept null or populated references", () => {
  const fields = [field("Account_Name", "Account Name", "lookup", false)];
  expect(validateRecordForm(fields, {}, (f) => f.label)).toEqual({});
  expect(validateRecordForm(fields, { Account_Name: null }, (f) => f.label)).toEqual({});
  expect(
    validateRecordForm(
      fields,
      { Account_Name: { module: "Accounts", id: "acc-1", name: "Acme" } },
      (f) => f.label,
    ),
  ).toEqual({});
});

test("required duration treats zero duration (00:00) as empty", () => {
  const required = [field("Call_Duration", "Call Duration", "text", true)];
  for (const zero of ["00:00", "0:00", "00:0", "000:00"]) {
    expect(validateRecordForm(required, { Call_Duration: zero }, (f) => f.label)).toEqual({
      Call_Duration: "Call Duration cannot be empty.",
    });
  }
  expect(validateRecordForm(required, { Call_Duration: null }, (f) => f.label)).toEqual({
    Call_Duration: "Call Duration cannot be empty.",
  });
  expect(validateRecordForm(required, {}, (f) => f.label)).toEqual({
    Call_Duration: "Call Duration cannot be empty.",
  });
  for (const valid of ["00:05", "01:00", "05:30", "120:00"]) {
    expect(validateRecordForm(required, { Call_Duration: valid }, (f) => f.label)).toEqual({});
  }

  const optional = [field("Call_Duration", "Call Duration", "text", false)];
  for (const val of ["00:00", null, "05:30"]) {
    expect(validateRecordForm(optional, { Call_Duration: val }, (f) => f.label)).toEqual({});
  }
});

test("uses the interface-language texts for empty, format and lookup errors", () => {
  const texts = {
    empty: (label: string) => `${label} boş bırakılamaz.`,
    format: (label: string) => `Lütfen geçerli bir ${label} girin.`,
    lookup: (label: string) => `${label} için mevcut bir kayıt seçin.`,
    uploading: (label: string) => `${label} yükleniyor.`,
  };
  const fields = [
    field("Last_Name", "Soyadı", "text", true),
    field("Email", "E-posta", "email"),
    field("Account_Name", "Firma Adı", "lookup"),
  ];
  expect(
    validateRecordForm(fields, { Email: "x@", Account_Name: "Acme" }, (f) => f.label, texts),
  ).toEqual({
    Last_Name: "Soyadı boş bırakılamaz.",
    Email: "Lütfen geçerli bir E-posta girin.",
    Account_Name: "Firma Adı için mevcut bir kayıt seçin.",
  });
});

test("a stored value that breaks a newer rule does not block an edit of another field", () => {
  const fields = [field("Phone", "Phone", "phone"), field("Email", "Email", "email")];
  const saved = { Phone: "0212/555 01 01", Email: "old address" };
  const label = (item: { label: string }) => item.label;
  expect(validateRecordForm(fields, { ...saved }, label, undefined, saved)).toEqual({});
  expect(
    Object.keys(
      validateRecordForm(fields, { Phone: "0212/555", Email: "x" }, label, undefined, saved),
    ),
  ).toEqual(["Phone", "Email"]);
  expect(Object.keys(validateRecordForm(fields, saved, label))).toEqual(["Phone", "Email"]);
});

test("phone and website values that break the rules are refused on their field", () => {
  const phone = field("Phone", "Phone", "phone");
  const website = field("Website", "Website", "website");
  expect(
    validateRecordForm(
      [phone, website],
      { Phone: "abc!!", Website: "not a url" },
      (f) => f.apiName,
    ),
  ).toEqual({ Phone: "Please enter a valid Phone.", Website: "Please enter a valid Website." });
  expect(
    validateRecordForm(
      [phone, website],
      { Phone: "+90 212 555 01 23", Website: "www.example.com" },
      (f) => f.apiName,
    ),
  ).toEqual({});
});
