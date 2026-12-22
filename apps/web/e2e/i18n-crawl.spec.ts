import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

/**
 * Walks the main screens in English and in Turkish and fails on a visible word of the other
 * language. Record data (table cells, record links, form values, picklist values) is not
 * interface text and is skipped.
 */

const PAGES = [
  "",
  "workqueue",
  "calendar",
  "search?searchword=acme",
  "tab/Leads/list",
  "tab/Leads/create",
  "tab/Contacts/list",
  "tab/Contacts/create",
  "tab/Accounts/list",
  "tab/Deals/create",
  "tab/Tasks/list",
  "tab/Meetings/list",
  "tab/Calls/list",
  "tab/Campaigns/list",
  "tab/Cases/list",
  "tab/Solutions/list",
  "tab/Products/list",
  "tab/Products/create",
  "tab/Quotes/list",
  "tab/Quotes/create",
  "tab/Invoices/list",
  "tab/Invoices/create",
  "tab/Documents",
  "tab/Reports",
  "settings",
  "settings/users",
  "settings/roles",
  "settings/profiles",
  "settings/groups",
  "settings/data-sharing",
  "settings/field-permissions",
  "settings/personal-settings",
  "settings/company-details",
  "settings/webforms",
  "settings/portals",
  "settings/workflow-rules",
  "settings/cadences",
  "settings/journeys",
  "settings/approval-processes",
  "settings/recycle-bin",
  "settings/import-history",
];

/**
 * Short allow list. Brand, product and feature names; wording the reference CRM itself keeps in English
 * in Turkish ("-None-", "Cadence", the audit headings of the user page); seeded data that is shown
 * outside a table (system profile and role names, sample records).
 */
const ALLOWED_IN_TURKISH = [
  /\b(Google|Microsoft|Outlook|Gmail|Twitter|Facebook|LinkedIn|Marketplace|CommandCenter|Active Directory|Voice of the Customer|MepCity|CRM|CSV|PDF|URL|API|SMS|UTC|GMT|ID)\b/g,
  /-None-/g,
  /\bCadence\b/g,
  /\b(Audit Information|Invited By|Confirmed Time)\b/g,
  /\b(Administrator|Standard|CEO|Manager)\b/g,
  /\b(Sample \d+ )?(Account|Contact|Deal|Lead|Product|Quote|Invoice|Case|Solution|Campaign|Task|Meeting|Call) \d+\b/g,
];
const ALLOWED_IN_ENGLISH = [/\bMepCity\b/g];

/** English interface words that never occur in Turkish interface text. */
const ENGLISH_WORDS = new Set(
  `Create Edit Delete Save Cancel Search Filter Filters Settings Users Roles Profiles Groups
  Products Quotes Invoices Records Record Owner Status Stage Actions Add New View Views All Open
  Closed Loading Select None Previous Next Show Hide Details Related Notes Attachments Activities
  Tasks Meetings Calls Import Export Print More Clone Convert Send Back Close Submit Update Upload
  Manage Columns Sort Clear Apply Reset Reports Campaigns Cases Solutions Documents Deals Leads
  Contacts Accounts Customize Expand Attach Information Permissions Sharing Control presentation
  options Name Email Phone Description Total Due Until Valid Price Quantity Discount Unread Today
  Yesterday Tomorrow Upcoming Overdue Completed Pending Approve Reject Rules Workflow Templates
  Folder Files Yes Enter Choose Click Created Modified Assigned Members Member Invite Active
  Inactive Enabled Disabled Required Optional the and with your this for from of to by`.split(
    /\s+/,
  ),
);
const TURKISH = /[ğĞıİşŞ]|\b(Kaydet|İptal|Tümü|Oluştur|Düzenle|Sil|Yeni|Ara|ve|için|ile)\b/u;

async function visibleTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const data =
      "tbody td, [role=gridcell], input, textarea, select, [contenteditable=true], code, pre, script, style, [role=option]";
    // Links to a record show its name: data, not interface text.
    // The value shown inside a picklist trigger is a stored option value: data.
    const choiceValue = (element: Element) => {
      const trigger = element.closest("button[aria-describedby]");
      return Boolean(
        element.id && trigger?.getAttribute("aria-describedby")?.split(" ").includes(element.id),
      );
    };
    const recordLink = (element: Element) =>
      /\/tab\/[^/]+\/\d+$/.test(element.closest("a")?.getAttribute("href") ?? "");
    const visible = (element: Element) => {
      if (!element.getClientRects().length) return false;
      const style = getComputedStyle(element);
      return style.visibility !== "hidden" && style.display !== "none";
    };
    const texts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (
        !text ||
        !element ||
        element.closest(data) ||
        recordLink(element) ||
        choiceValue(element) ||
        !visible(element)
      )
        continue;
      texts.push(text);
    }
    for (const element of document.querySelectorAll("[aria-label], [placeholder], [title]")) {
      if (element.closest("tbody td, [role=gridcell], [role=option]") || !visible(element))
        continue;
      for (const name of ["aria-label", "placeholder", "title"]) {
        const value = element.getAttribute(name)?.trim();
        if (value) texts.push(value);
      }
    }
    return texts;
  });
}

function strip(text: string, allowed: readonly RegExp[]) {
  return allowed.reduce((rest, pattern) => rest.replace(pattern, " "), text);
}

function foreignWords(texts: readonly string[], language: "en" | "tr"): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (language === "en") {
      if (TURKISH.test(strip(text, ALLOWED_IN_ENGLISH))) found.add(text);
    } else {
      const words = strip(text, ALLOWED_IN_TURKISH).match(/[A-Za-z]+/g) ?? [];
      if (words.some((word) => ENGLISH_WORDS.has(word))) found.add(text);
    }
  }
  return [...found];
}

for (const language of ["en", "tr"] as const) {
  test(`main screens show no ${language === "en" ? "Turkish" : "English"} words in the ${language} interface`, async ({
    page,
    pageErrors,
  }) => {
    test.setTimeout(PAGES.length * 20_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const origin = new URL(page.url()).origin;
    const saved = await page.request.put("/api/personal-settings/language", {
      headers: { Origin: origin },
      data: { language },
    });
    expect(saved.status()).toBe(200);

    const report: string[] = [];
    for (const path of PAGES) {
      await page.goto(`/crm/${org.slug}/${path}`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("main").first()).toBeVisible();
      const words = foreignWords(await visibleTexts(page), language);
      if (words.length) report.push(`/${path}: ${words.map((w) => JSON.stringify(w)).join(", ")}`);
    }
    ignoreFailedResponses(pageErrors, [403, 404]);
    expect(report, report.join("\n")).toEqual([]);
  });
}
