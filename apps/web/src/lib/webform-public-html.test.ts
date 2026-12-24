import type { EligibleField, WebformField } from "@crm/core/webforms";
import { describe, expect, it } from "vitest";
import { publicFieldLabel, visitorLanguage } from "./public-language";
import {
  localizeIssues,
  renderNotFoundHtml,
  renderThankYouHtml,
  renderValidationErrorHtml,
  renderWebformHtml,
} from "./webform-public-html";

describe("visitorLanguage", () => {
  it("picks Turkish only when it is the best supported tag", () => {
    expect(visitorLanguage("tr-TR,tr;q=0.9,en-US;q=0.8")).toBe("tr");
    expect(visitorLanguage("tr")).toBe("tr");
    expect(visitorLanguage("en-US,en;q=0.9,tr;q=0.8")).toBe("en");
    expect(visitorLanguage("en;q=0.5, tr;q=0.9")).toBe("tr");
    expect(visitorLanguage("de-DE")).toBe("en");
    expect(visitorLanguage("")).toBe("en");
    expect(visitorLanguage(null)).toBe("en");
    // A substring "tr" inside another tag is not Turkish.
    expect(visitorLanguage("pt-BR,str")).toBe("en");
  });
});

describe("publicFieldLabel", () => {
  it("translates stock labels in either language and keeps typed labels", () => {
    const stock = { fieldApiName: "Last_Name", label: "Last Name" };
    expect(publicFieldLabel("tr", stock, "Last Name")).toBe("Soyadı");
    expect(publicFieldLabel("en", stock, "Last Name")).toBe("Last Name");
    expect(
      publicFieldLabel("en", { fieldApiName: "Last_Name", label: "Soyadı" }, "Last Name"),
    ).toBe("Last Name");
    const typed = { fieldApiName: "Last_Name", label: "Your surname" };
    expect(publicFieldLabel("tr", typed, "Last Name")).toBe("Your surname");
    expect(publicFieldLabel("en", typed, "Last Name")).toBe("Your surname");
  });
});

const fields: WebformField[] = [
  { fieldApiName: "Last_Name", label: "Last Name", required: true, hidden: false },
  { fieldApiName: "Status", label: "Status", required: false, hidden: false },
  { fieldApiName: "Notes_X", label: "Tell us more", required: false, hidden: false },
];
const eligibleFields: EligibleField[] = [
  { apiName: "Last_Name", label: "Last Name", dataType: "text", required: true },
  { apiName: "Notes_X", label: "Notes", dataType: "text", required: false },
  {
    apiName: "Status",
    label: "Status",
    dataType: "picklist",
    required: false,
    picklistOptions: [{ storedValue: "New", displayValue: "New" }] as never,
  },
];
const numberFormat = { decimalSeparator: ".", groupSeparator: "," } as never;

function page(language: "en" | "tr", buttonLabel = "Submit") {
  return renderWebformHtml({
    language,
    publicKey: "key",
    formName: "Contact us",
    token: "tok",
    fields,
    eligibleFields,
    buttonLabel,
    challengeSvg: "<svg></svg>",
    numberFormat,
  });
}

describe("renderWebformHtml", () => {
  it("renders the whole form in English", () => {
    const html = page("en");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Last Name");
    expect(html).toContain("-- Select --");
    expect(html).toContain("Verification Code");
    expect(html).toContain(">Submit</button>");
    expect(html).toContain("{label} is required.");
    expect(html).not.toMatch(/Gönder|Seçin|Soyadı|zorunlu/);
  });

  it("renders the whole form in Turkish, keeping typed labels and option values", () => {
    const html = page("tr");
    expect(html).toContain('<html lang="tr">');
    expect(html).toContain("Soyadı");
    expect(html).toContain("Durum");
    expect(html).toContain("Tell us more");
    expect(html).toContain(">New</option>");
    expect(html).toContain("-- Seçin --");
    expect(html).toContain("Doğrulama Kodu");
    expect(html).toContain(">Gönder</button>");
    expect(html).toContain("{label} zorunludur.");
    expect(html).not.toMatch(/-- Select --|Last Name|>Submit</);
  });

  it("keeps a custom button label and follows the visitor for a Turkish default", () => {
    expect(page("tr", "Send ticket")).toContain(">Send ticket</button>");
    expect(page("en", "Gönder")).toContain(">Submit</button>");
  });
});

it("leaves out a deleted field and takes several options of a multi-select", () => {
  const html = renderWebformHtml({
    language: "tr",
    publicKey: "key",
    formName: "Form",
    token: "tok",
    fields: [...fields, { fieldApiName: "Gone", label: "Gone", required: true, hidden: false }],
    eligibleFields: [
      { ...(eligibleFields[2] as EligibleField), dataType: "multiselectpicklist" as never },
    ],
    numberFormat,
  });
  expect(html).not.toContain("Gone");
  expect(html).toContain("multiple");
  expect(html).not.toContain("-- Seçin --");
});

it("sends the mapping of a list only when its parent is on the form", () => {
  const options = (...values: string[]) =>
    values.map((value) => ({ storedValue: value, displayValue: value }));
  const mapped = (...asked: string[]) =>
    renderWebformHtml({
      language: "en",
      publicKey: "key",
      formName: "Form",
      token: "tok",
      fields: asked.map((name) => ({
        fieldApiName: name,
        label: name,
        required: false,
        hidden: false,
      })),
      eligibleFields: [
        {
          apiName: "Region",
          label: "Region",
          dataType: "picklist",
          required: false,
          picklistOptions: options("North", "</script>"),
        },
        {
          apiName: "Town",
          label: "Town",
          dataType: "picklist",
          required: false,
          picklistOptions: options("Samsun", "Adana"),
          dependsOn: { parent: "Region", values: { "</script>": ["Samsun"] } },
        },
      ],
      numberFormat,
    });
  const html = mapped("Region", "Town");
  expect(html).toContain('"child":"Town","parent":"Region"');
  // The values of a mapping cannot end the script they are written into.
  expect(html).toContain('{"\\u003c/script>":["Samsun"]}');
  expect(mapped("Town")).not.toContain("mappings");
});

describe("result pages", () => {
  it("words the default thank-you text in the visitor's language", () => {
    expect(renderThankYouHtml("Thank you for your submission.", "tr")).toContain(
      "Gönderiminiz için teşekkür ederiz.",
    );
    expect(renderThankYouHtml("Gönderiminiz için teşekkür ederiz.", "en")).toContain(
      "Thank you for your submission.",
    );
    expect(renderThankYouHtml("We will call you.", "tr")).toContain("We will call you.");
    expect(renderThankYouHtml(undefined, "en")).toContain("Thank You");
  });

  it("localizes validation issues and the error page", () => {
    const issues = [
      { code: "picklist" as const, field: "Status", label: "Status", stockLabel: "Status" },
      { code: "required" as const, field: "X", label: "Your name", stockLabel: "Last Name" },
    ];
    expect(localizeIssues(issues, "tr")).toEqual({
      Status: ["Durum için geçerli bir seçenek seçin."],
      X: ["Your name zorunludur."],
    });
    expect(localizeIssues(issues, "en").Status).toEqual(["Select a valid option for Status."]);
    // About a field that the form does not hold: said without its name.
    const unseen = [{ code: "unseen" as const, field: "form" }];
    expect(localizeIssues(unseen, "tr").form?.[0]).toContain("şu anda kabul edilemiyor");
    expect(localizeIssues(unseen, "en").form?.[0]).toContain("cannot be accepted");
    const html = renderValidationErrorHtml(localizeIssues(issues, "en"), "en");
    expect(html).toContain("Please fix the following:");
    expect(html).toContain("Go back");
    expect(renderValidationErrorHtml(undefined, "tr")).toContain("Doğrulama başarısız.");
    expect(renderNotFoundHtml("tr")).toContain("Form Kullanılamıyor");
    expect(renderNotFoundHtml("en")).toContain("Form Unavailable");
  });
});
