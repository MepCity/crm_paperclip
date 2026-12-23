import { formatDate, formatRecordAuditDateTime } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { EMPTY_FIELD_DISPLAY } from "../field-format";
import { FieldValueView } from "./field-value";
import { NumericDatesProvider } from "./numeric-dates-context";

afterEach(() => {
  cleanup();
});

function field(
  apiName: string,
  dataType: FieldDefinition["dataType"],
  extra: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    apiName,
    label: apiName,
    dataType,
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
    ...extra,
  };
}

function show(
  definition: FieldDefinition,
  value: FieldValue,
  options?: { auditTimestamp?: string },
) {
  return render(
    <FieldValueView
      field={definition}
      value={value}
      format={DEFAULT_FORMAT}
      ownerNames={{ "user-1": "Alex Morgan" }}
      auditTimestamp={options?.auditTimestamp}
    />,
  );
}

test("empty text, picklist and unticked boolean values render an em dash", () => {
  show(field("text", "text"), null);
  expect(screen.getByText(EMPTY_FIELD_DISPLAY)).toBeTruthy();

  cleanup();
  show(
    field("pick", "picklist", {
      picklist: [{ storedValue: "x", displayValue: "-None-" }],
    }),
    "",
  );
  expect(screen.getByText(EMPTY_FIELD_DISPLAY)).toBeTruthy();

  cleanup();
  show(field("flag", "boolean"), false);
  expect(screen.getByText(EMPTY_FIELD_DISPLAY)).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("email and website values use links", () => {
  show(field("Email", "email"), "lead001@example.org");
  const mail = screen.getByRole("link", { name: "lead001@example.org" });
  expect(mail.getAttribute("href")).toBe("mailto:lead001@example.org");

  cleanup();
  show(field("Website", "website"), "example.org");
  const site = screen.getByRole("link", { name: "example.org" });
  expect(site.getAttribute("href")).toBe("https://example.org");

  cleanup();
  show(field("Website", "website"), "ftp://example.org");
  const files = screen.getByRole("link", { name: "ftp://example.org" });
  expect(files.getAttribute("href")).toBe("ftp://example.org");
});

test("date shows the formatted calendar day in a detail row", () => {
  show(field("Date_of_Birth", "date"), "2026-02-15");
  expect(screen.getByText(formatDate("2026-02-15", DEFAULT_FORMAT))).toBeTruthy();
});

test("Created_By renders user and audit timestamp on two lines", () => {
  const auditTimestamp = "2026-03-01T22:30:00Z";
  const format = { locale: "en-US", timeZone: "UTC" };
  const { container } = render(
    <FieldValueView
      field={field("Created_By", "ownerlookup")}
      value="user-1"
      format={format}
      ownerNames={{ "user-1": "Alex Morgan" }}
      auditTimestamp={auditTimestamp}
    />,
  );
  expect(screen.getByText("Alex Morgan")).toBeTruthy();
  const timestamp = container.querySelector(".detail-audit-timestamp");
  expect(timestamp).toBeTruthy();
  expect(timestamp?.textContent).toBe("Sun, 01 Mar 2026 10:30 PM");
  expect(formatRecordAuditDateTime(auditTimestamp, format)).toBe("Sun, 01 Mar 2026 10:30 PM");
});

test("renders common field types for detail rows", () => {
  show(field("Phone", "phone"), "555-0100");
  expect(screen.getByText("555-0100")).toBeTruthy();

  cleanup();
  show(
    field("Lead_Source", "picklist", {
      picklist: [{ storedValue: "web", displayValue: "Web" }],
    }),
    "web",
  );
  expect(screen.getByText("Web")).toBeTruthy();

  cleanup();
  show(field("Owner", "ownerlookup"), "user-1");
  expect(screen.getByText("Alex Morgan")).toBeTruthy();

  cleanup();
  show(field("Employees", "integer"), 42);
  expect(screen.getByText("42")).toBeTruthy();

  cleanup();
  show(field("Revenue", "currency"), 99.5);
  expect(screen.getByText("TRY 99.50")).toBeTruthy();

  cleanup();
  show(field("Active", "boolean"), true);
  expect((screen.getByRole("checkbox", { name: "Active" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText("true")).toBeNull();
});

test("full-width address row uses the multiline layout class", () => {
  const { container } = show(
    field("Address", "textarea"),
    "100 Market St, Springfield, IL 62701, United States",
  );
  expect(container.querySelector(".detail-multiline")).toBeTruthy();
});

test("textarea values preserve line breaks", () => {
  show(field("Description", "textarea"), "Line one\nLine two");
  expect(screen.getByText(/Line one/)).toBeTruthy();
  expect(screen.getByText(/Line two/)).toBeTruthy();
});

test("lookup field links to registered target module detail page", () => {
  show(field("Parent_Lead", "lookup", { lookup: { module: "Leads" } }), {
    module: "Leads",
    id: "lead-123",
    name: "Jane Doe",
  });
  const link = screen.getByRole("link", { name: "Jane Doe" });
  expect(link.getAttribute("href")).toBe("/tab/Leads/lead-123");
  expect(link.getAttribute("data-later-module")).toBeNull();
});

test("lookup field links to registered Accounts detail page", () => {
  show(field("Account_Name", "lookup", { lookup: { module: "Accounts" } }), {
    module: "Accounts",
    id: "acc-123",
    name: "Acme Corp",
  });
  const link = screen.getByRole("link", { name: "Acme Corp" });
  expect(link.getAttribute("href")).toBe("/tab/Accounts/acc-123");
  expect(link.getAttribute("data-later-module")).toBeNull();
});

test("lookup field links to registered Deals detail page", () => {
  show(field("Deal_Name", "lookup", { lookup: { module: "Deals" } }), {
    module: "Deals",
    id: "deal-123",
    name: "Big Deal",
  });
  const link = screen.getByRole("link", { name: "Big Deal" });
  expect(link.getAttribute("href")).toBe("/tab/Deals/deal-123");
  expect(link.getAttribute("data-later-module")).toBeNull();
});

test("lookup field links to registered Campaigns detail page", () => {
  show(field("Campaign_Source", "lookup", { lookup: { module: "Campaigns" } }), {
    module: "Campaigns",
    id: "camp-123",
    name: "Acme Campaign",
  });
  const link = screen.getByRole("link", { name: "Acme Campaign" });
  expect(link.getAttribute("href")).toBe("/tab/Campaigns/camp-123");
  expect(link.getAttribute("data-later-module")).toBeNull();
});

test("lookup field links to registered Cases detail page", () => {
  show(field("Case_Ref", "lookup", { lookup: { module: "Cases" } }), {
    module: "Cases",
    id: "case-123",
    name: "Acme Case",
  });
  const link = screen.getByRole("link", { name: "Acme Case" });
  expect(link.getAttribute("href")).toBe("/tab/Cases/case-123");
  expect(link.getAttribute("data-later-module")).toBeNull();
});

test("lookup field attaches laterModule to unregistered target link", () => {
  show(field("Doc_Ref", "lookup", { lookup: { module: "Documents" } }), {
    module: "Documents",
    id: "doc-123",
    name: "Acme Doc",
  });
  const link = screen.getByRole("link", { name: "Acme Doc" });
  expect(link.tagName).toBe("SPAN");
  expect(link.hasAttribute("href")).toBe(false);
  expect(link.getAttribute("aria-disabled")).toBe("true");
  expect(link.getAttribute("data-later-module")).toBe("M9");
});

test("empty lookup field renders an em dash", () => {
  show(field("Account_Name", "lookup", { lookup: { module: "Accounts" } }), null);
  expect(screen.getByText(EMPTY_FIELD_DISPLAY)).toBeTruthy();

  cleanup();
  show(field("Account_Name", "lookup", { lookup: { module: "Accounts" } }), {
    module: "Accounts",
    id: "acc-123",
    name: "   ",
  });
  expect(screen.getByText(EMPTY_FIELD_DISPLAY)).toBeTruthy();
});

for (const module of ["Cases", "Solutions"]) {
  test(`${module} lookup links to its registered detail page`, () => {
    show(field("Support_Ref", "lookup", { lookup: { module } }), {
      module,
      id: "record-1",
      name: "Support record",
    });
    const link = screen.getByRole("link", { name: "Support record" });
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(`/tab/${module}/record-1`);
    expect(link.hasAttribute("data-later-module")).toBe(false);
  });
}

test("numeric dates context renders list-style dd.mm.yyyy values", () => {
  render(
    <NumericDatesProvider value>
      <FieldValueView
        field={field("Start", "datetime")}
        value="2026-10-19T08:20:00.000Z"
        format={DEFAULT_FORMAT}
      />
      <FieldValueView field={field("Day", "date")} value="2026-07-05" format={DEFAULT_FORMAT} />
    </NumericDatesProvider>,
  );
  expect(screen.getByText("19.10.2026 11:20 AM")).toBeTruthy();
  expect(screen.getByText("05.07.2026")).toBeTruthy();
});

test("comments show their author, time and lines, oldest first", () => {
  const at = "2026-10-05T09:30:00.000Z";
  show(field("Comments", "text", { acceptsJsonArray: true }), [
    { commented_by: "user-1", commented_time: at, comment_content: "Called back" },
    { commented_by: "gone", commented_time: at, comment_content: "Closed" },
  ]);
  const comments = screen.getAllByRole("listitem").map((item) => item.textContent);
  expect(comments).toHaveLength(2);
  expect(comments[0]).toMatch(/^Alex Morgan · .*2026.*Called back$/);
  expect(comments[1]).toContain("Closed");
});
