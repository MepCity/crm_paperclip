import type { Page } from "@playwright/test";
import { installApp } from "./support/apps";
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
  "abm",
  "abm/setup",
  "incentives",
  "partner-commissions",
  "tab/PartnerCompanies/list",
  "settings/partner-programs",
  "tab/Projects",
  "settings",
  "settings/users",
  "settings/roles",
  "settings/profiles",
  "settings/audit-log",
  "settings/security-policies",
  "settings/trusted-domain",
  "settings/support-access",
  "settings/login-history",
  "settings/groups",
  "settings/data-sharing",
  "settings/field-permissions",
  "settings/team-selling",
  "settings/territories",
  "settings/personal-settings",
  "settings/company-details",
  "settings/webforms",
  "settings/portals",
  "settings/workflow-rules",
  "settings/actions",
  "settings/connected-workflow",
  "settings/circuits",
  "settings/circuits/runs",
  "settings/cadences",
  "settings/journeys",
  "settings/commandcenter/path-finder",
  "settings/functions/gallery",
  "settings/functions/credits",
  "settings/approval-processes",
  "settings/recycle-bin",
  "settings/import-history",
  "settings/modules",
  "settings/modules/Leads/fields",
  "settings/modules/Leads/layouts",
  "settings/modules/Leads/conversion-mapping",
  "settings/modules/Deals/fields",
  "settings/assignment-rules",
  "settings/automation-jobs",
  "settings/calendar-booking",
  "settings/email-configuration",
  "settings/export-history",
  "settings/review-processes",
  "settings/review-processes/new",
  "settings/review-processes/analysis",
  "settings/review-processes/reasons",
  "settings/functions/analysis",
  "settings/approval-processes/new",
  "settings/templates",
  "tab/Leads/submissions",
  "tab/Leads/drafts",
  "tab/Leads/tags",
  "tab/Leads/import",
  "tab/Leads/deduplicate",
  "tab/Accounts/create",
  "tab/Accounts/deduplicate",
  "tab/Tasks/create",
  "tab/Calls/create",
  "tab/Approvals",
  "tab/Dashboards",
  "tab/Emails",
  "tab/Feeds",
  "tab/Social",
  "tab/Visits",
];

const main = (page: Page) => page.locator("#main-content");
const viewMenuItem = async (page: Page, item: RegExp) => {
  await page.getByRole("button", { name: /^(Custom views|Özel görünümler)$/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
};
const openTimeline = async (page: Page) => {
  const name = /^(Timeline|Zaman Çizelgesi)$/;
  await page.getByRole("tab", { name }).or(page.getByRole("button", { name })).first().click();
  await expect(page.locator("[data-timeline-history]").first()).toBeVisible();
};

/** Menus, dialogs and tabs that a page only shows after a click. */
const STEPS: readonly { path: string; name: string; open: (page: Page) => Promise<void> }[] = [
  {
    path: "settings/modules/Leads/fields",
    name: "field dialog",
    open: async (page) => {
      await main(page)
        .getByRole("button", { name: /^(Create and Edit Fields|Alanları Oluştur ve Düzenle)$/ })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    path: "settings/modules/Leads/layouts",
    name: "layout editor",
    open: async (page) => {
      await main(page).locator("table button").first().click();
      await expect(main(page).locator("table")).toHaveCount(0);
    },
  },
  {
    path: "tab/Leads/list",
    name: "view menu",
    open: async (page) => {
      await page.getByRole("button", { name: /^(Custom views|Özel görünümler)$/ }).click();
      await expect(page.getByRole("menuitem").first()).toBeVisible();
    },
  },
  {
    path: "tab/Leads/list",
    name: "custom view editor",
    open: (page) => viewMenuItem(page, /^(New Custom View|Yeni Özel Görünüm)$/),
  },
  {
    path: "tab/Leads/list",
    name: "manage custom views",
    open: (page) => viewMenuItem(page, /^(Manage Custom View|Özel Görünüm Yönet)$/),
  },
  {
    path: "tab/Deals/list",
    name: "board settings",
    open: async (page) => {
      await page.getByRole("button", { name: /^(Board settings|Pano ayarları)$/ }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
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
  // Stored picklist values shown outside a form: the record rail, chart legends, the board's stages.
  /\b(Attempted to Contact|Sales Email Alias|Trade Show|Proposal\/Price Quote|Closed Won|Closed Lost( to Competition)?)\b/g,
  // Seeded custom views, not system ones: their names belong to the organization.
  /\b(Junk|Not Qualified|Open) Leads\b/g,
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
      "tbody td, [role=gridcell], input, textarea, select, [contenteditable=true], code, pre, script, style, [role=option], svg[aria-hidden=true]";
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
    test.setTimeout((PAGES.length + STEPS.length) * 20_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpNewUser(page);
    const org = await createOrganization(page);
    for (const app of ["ABM", "Incentives", "PRM"] as const) await installApp(page, app);
    const origin = new URL(page.url()).origin;
    const saved = await page.request.put("/api/personal-settings/language", {
      headers: { Origin: origin },
      data: { language },
    });
    expect(saved.status()).toBe(200);

    // Two records with values that are words of neither language, for the record screens.
    const ids: string[] = [];
    for (const Company of ["Zorlu", "Karaca"]) {
      const created = await page.request.post("/crm/v2.2/Leads", {
        headers: { Origin: origin, "X-CRM-ORG": org.slug },
        data: { data: [{ Last_Name: "Demir", Company, Email: "demir@example.com" }] },
      });
      expect(created.status()).toBeLessThan(300);
      ids.push((await created.json()).data[0].details.id);
    }
    const record = `tab/Leads/${ids[0]}`;
    const steps = [
      ...[...PAGES, record, `${record}/convert`, `${record}/merge`].map((path) => ({
        path,
        name: "",
        open: undefined,
      })),
      ...STEPS,
      { path: record, name: "timeline", open: openTimeline },
    ];

    const report: string[] = [];
    for (const { path, name, open } of steps) {
      await page.goto(`/crm/${org.slug}/${path}`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("main").first()).toBeVisible();
      await open?.(page);
      const words = foreignWords(await visibleTexts(page), language);
      if (words.length)
        report.push(`/${path} ${name}: ${words.map((w) => JSON.stringify(w)).join(", ")}`);
    }
    ignoreFailedResponses(pageErrors, [403, 404]);
    expect(report, report.join("\n")).toEqual([]);
  });
}
