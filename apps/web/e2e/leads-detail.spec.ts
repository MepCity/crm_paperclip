import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import {
  LEADS_MODULE,
  moduleListDefaultPath,
  moduleRecordEditPath,
  moduleRecordPath,
} from "./support/crm-paths";
import { untilTakenOver } from "./support/hydration";
import { resizeNavigationRailToMaximum } from "./support/navigation-rail";
import { createOrganization } from "./support/org";
import { isShellBackgroundRequest } from "./support/shell-requests";
import { expect, ignoreFailedResponses, test } from "./support/test";
import { expectType } from "./support/typography";

type ElementBox = NonNullable<
  Awaited<ReturnType<import("@playwright/test").Locator["boundingBox"]>>
>;

type CrmRequest = { method: string; pathname: string; searchParams: URLSearchParams };

const DETAIL_FROM_LIST_REQUESTS: readonly {
  method: string;
  path: RegExp;
  queryNames: readonly string[];
}[] = [
  // The kiosks an administrator placed on records of the module.
  { method: "GET", path: /^\/crm\/v2\.2\/kiosk_places$/, queryNames: ["module"] },
  { method: "GET", path: /^\/crm\/v2\.2\/ui_components$/, queryNames: ["module"] },
  // The client scripts and widgets an administrator made for the page.
  {
    method: "GET",
    path: /^\/crm\/v2\.2\/client_code\/scripts$/,
    queryNames: ["module", "page"],
  },
  { method: "GET", path: /^\/crm\/v2\.2\/client_code\/widgets$/, queryNames: ["module"] },
];

function requireBox(box: ElementBox | null, label = "element"): ElementBox {
  if (!box) throw new Error(`Expected ${label} box.`);
  return box;
}

function expectEdge(value: number, expected: number, tolerance = 1) {
  expect(Math.abs(value - expected)).toBeLessThanOrEqual(tolerance);
}

function expectSpecEdge(value: number, expected: number) {
  expectEdge(value, expected, 0.5);
}

function expectListAddress(
  address: string,
  base: string,
  expectedPath: string,
  params: Record<string, string>,
) {
  const current = new URL(address, base);
  const expected = new URL(expectedPath, base);
  expect(current.pathname).toBe(expected.pathname);
  for (const [key, value] of Object.entries(params)) {
    expect(current.searchParams.get(key)).toBe(value);
  }
}

function parseCrmRequest(url: string, method: string): CrmRequest | null {
  const parsed = new URL(url);
  if (!parsed.pathname.startsWith("/crm/v")) return null;
  return { method, pathname: parsed.pathname, searchParams: parsed.searchParams };
}

function queryNameSet(params: URLSearchParams): Set<string> {
  return new Set(params.keys());
}

function matchesDetailSpec(request: CrmRequest, spec: (typeof DETAIL_FROM_LIST_REQUESTS)[number]) {
  if (request.method !== spec.method) return false;
  if (!spec.path.test(request.pathname)) return false;
  const expected = [...spec.queryNames];
  const actual = [...queryNameSet(request.searchParams)].sort();
  const expectedSorted = [...expected].sort();
  return actual.length === expectedSorted.length && actual.every((k, i) => k === expectedSorted[i]);
}

/** Related cards load their own metadata, views and rows independently of the detail request. */
function isActivityCardRequest(request: CrmRequest): boolean {
  return (
    /^\/crm\/v[\d.]+\/settings\//.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/(Tasks|Events|Calls|Campaign_Members|Campaigns)\b/.test(request.pathname) ||
    (request.method === "POST" &&
      /^\/crm\/v[\d.]+\/Notes\/(bulk|actions\/count)$/.test(request.pathname)) ||
    /^\/crm\/v2\.2\/Leads\/[^/]+\/Attachments$/.test(request.pathname) ||
    (request.method === "GET" &&
      /^\/crm\/v2\.2\/Leads\/[^/]+\/links\/Products$/.test(request.pathname)) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/connected_records$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/webform_usage$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/cadences$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/journeys$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/approval$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/blueprint$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/locking_information$/.test(request.pathname) ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/sharing$/.test(request.pathname) ||
    (request.method === "GET" && request.pathname === "/crm/v2.2/mail/conversations") ||
    /^\/crm\/v[\d.]+\/Leads\/[^/]+\/ad_attribution$/.test(request.pathname) ||
    // How many web form submissions wait in the list that was just left.
    (request.method === "GET" && request.pathname === "/crm/v2.1/webform_submissions") ||
    // Puts the opened record on the user's "Recent items"; the page does not wait for it.
    (request.method === "POST" && request.pathname === "/crm/v2.2/recent_items")
  );
}

function assertDetailFromListRequests(allRequests: CrmRequest[]) {
  const seen = new Set<string>();
  const requests = allRequests.filter((request) => {
    if (isActivityCardRequest(request) || isShellBackgroundRequest(request)) return false;
    const key = `${request.method} ${request.pathname} ${[...request.searchParams.keys()].sort()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const request of requests) {
    expect(
      DETAIL_FROM_LIST_REQUESTS.some((spec) => matchesDetailSpec(request, spec)),
      `Unexpected CRM request: ${request.method} ${request.pathname}`,
    ).toBe(true);
  }
  for (const spec of DETAIL_FROM_LIST_REQUESTS) {
    expect(
      requests.some((request) => matchesDetailSpec(request, spec)),
      `Expected request for ${spec.method} ${spec.path}`,
    ).toBe(true);
  }
  expect(requests).toHaveLength(DETAIL_FROM_LIST_REQUESTS.length);
}

async function openFirstLeadFromList(
  page: import("@playwright/test").Page,
  orgSlug: string,
  listQuery = "",
) {
  const listUrl = `${moduleListDefaultPath(orgSlug, LEADS_MODULE)}${listQuery}`;
  await page.goto(listUrl);
  await expect(page.getByRole("table", { name: "Records" })).toBeVisible({
    timeout: 15_000,
  });
  const link = page.locator("table tbody tr").first().getByRole("link").first();
  const name = await link.innerText();
  const href = await link.getAttribute("href");
  if (!href) throw new Error("Expected record link href.");
  await link.click();
  await expect(page.locator("[data-record-frame]")).toBeVisible();
  return { listUrl, name, href };
}

test.describe("Lead record detail page", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 835 });
  });

  test("Leads activities cards render live task, meeting and call columns", async ({
    page,
    pageErrors,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    const open = page.locator("#related-list-open-activities");
    await expect(open.getByRole("region", { name: /^Open Tasks \(\d+\)$/ })).toBeVisible();
    await expect(open.getByRole("region", { name: /^Open Meetings \(\d+\)$/ })).toBeVisible();
    const closed = page.locator("#related-list-closed-activities");
    await expect(closed.getByRole("region", { name: /^Closed Tasks \(\d+\)$/ })).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("opens from the list name link", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const { name } = await openFirstLeadFromList(page, org.slug);
    await expect(
      page.locator("[data-record-header]").getByRole("heading", { level: 1 }),
    ).toContainText(name);
    await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Business card" })).toBeVisible();
  });

  test("Back returns to the same list view and page", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug, "?per_page=10&page=2");
    const back = page.locator("[data-record-header]").getByRole("link", { name: "Back" });
    const listPath = moduleListDefaultPath(org.slug, LEADS_MODULE);
    const listParams = { page: "2", per_page: "10" };
    await expect(back).toHaveAttribute("href", `${listPath}?page=2&per_page=10`);
    const backHref = await back.getAttribute("href");
    if (!backHref) throw new Error("Expected Back link href.");
    expectListAddress(backHref, page.url(), listPath, listParams);
    await Promise.all([page.waitForURL(/\/tab\/Leads\/list/), back.click()]);
    expectListAddress(page.url(), page.url(), listPath, listParams);
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
  });

  test("Previous and Next move within the loaded list page", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug, "?per_page=10&page=1");
    const recordTitle = page.locator("[data-record-header]").getByRole("heading", { level: 1 });
    const titleOnFirst = await recordTitle.innerText();
    await expect(page.getByRole("button", { name: "Previous Record" })).toBeDisabled();
    const next = page.getByRole("link", { name: "Next Record" });
    await expect(next).toBeVisible();
    await next.click();
    await expect(recordTitle).not.toHaveText(titleOnFirst);
    await page.getByRole("link", { name: "Previous Record" }).click();
    await expect(recordTitle).toHaveText(titleOnFirst);
  });

  test("Next Record is disabled on the last row of the list page", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const listUrl = `${moduleListDefaultPath(org.slug, LEADS_MODULE)}?per_page=10&page=1`;
    await page.goto(listUrl);
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
    const lastLink = page.locator("table tbody tr").last().getByRole("link").first();
    await lastLink.click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    await expect(page.getByRole("button", { name: "Next Record" })).toBeDisabled();
  });

  test("Edit links to the edit route", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    const recordId = new URL(page.url()).pathname.split("/").pop();
    if (!recordId) throw new Error("Expected record id in URL.");
    const edit = page.locator("[data-record-header]").getByRole("link", { name: "Edit" });
    await expect(edit).toHaveAttribute(
      "href",
      moduleRecordEditPath(org.slug, LEADS_MODULE, recordId),
    );
  });

  test("shows not found for an unknown record id", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleRecordPath(org.slug, LEADS_MODULE, "missing-record-id"));
    await expect(page.getByText(/could not be found/i)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    ignoreFailedResponses(pageErrors, [404]);
  });

  test("hydrates the record on navigation from the list without repeating its GET", async ({
    page,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const listUrl = moduleListDefaultPath(org.slug, LEADS_MODULE);
    await page.goto(listUrl);
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
    const row = page.getByRole("table", { name: "Records" }).locator("tbody tr").first();
    const link = row.getByRole("link").first();
    const name = await link.innerText();
    const company = (await row.locator("[data-part=column]").nth(1).innerText()).trim();
    const href = await link.getAttribute("href");
    if (!href) throw new Error("Expected record link href.");
    const recordId = new URL(href, page.url()).pathname.split("/").at(-1);
    const seen: CrmRequest[] = [];
    const onRequest = (request: import("@playwright/test").Request) => {
      const parsed = parseCrmRequest(request.url(), request.method());
      if (parsed) seen.push(parsed);
    };
    await untilTakenOver(link);
    // The list's own late requests do not belong to the record.
    await page.waitForLoadState("networkidle");
    page.on("request", onRequest);
    await link.click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    const heading = page.locator("[data-record-header]").getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(`${name}-${company}`);
    await expect(heading).toHaveAccessibleName(`${name} - ${company}`);
    await page.waitForLoadState("networkidle");
    page.off("request", onRequest);
    expect(
      seen.filter(
        ({ method, pathname }) =>
          method === "GET" &&
          [
            `/crm/v2.2/Leads/${recordId}`,
            "/crm/v9/users",
            "/crm/v2.2/canvas/record/Leads",
          ].includes(pathname),
      ),
    ).toEqual([]);
    assertDetailFromListRequests(seen);
    expect(
      seen.some(
        (item) =>
          item.pathname.includes("/settings/custom_views") &&
          item.searchParams.get("module") === LEADS_MODULE,
      ),
    ).toBe(false);
  });

  test("meets accessibility rules on a populated record", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    await expectNoA11yViolations(page);
  });

  test("updates lead status from the ribbon and keeps cards in sync after reload", async ({
    page,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    const ribbon = page.locator("[data-status-ribbon]");
    await expect(ribbon).toBeVisible();
    const updates: { method: string; body: string }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "PUT") return;
      if (!request.url().includes("/crm/v") || !request.url().includes("/Leads/")) return;
      updates.push({ method: request.method(), body: request.postData() ?? "" });
    });
    // The cards show the new status before the server answers; a reload must wait for the answer,
    // or it cancels a write the browser may still be holding behind the page's own loading.
    const saved = page.waitForResponse(
      (response) => response.request().method() === "PUT" && response.url().includes("/Leads/"),
    );
    await ribbon.getByRole("button", { name: "Choose lead status" }).click();
    await ribbon.page().getByRole("menuitemradio", { name: "Contacted", exact: true }).click();
    await expect.poll(() => updates.length).toBe(1);
    expect(updates[0]?.body).toContain("Lead_Status");
    expect(updates[0]?.body).not.toMatch(/"(Company|Email|Last_Name)"/);
    const frame = page.locator("[data-record-frame]");
    await expect(frame.getByRole("region", { name: "Business card" })).toContainText("Contacted");
    await expect(frame.getByRole("region", { name: "Details card" })).toContainText("Contacted");
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(frame.getByRole("region", { name: "Business card" })).toContainText("Contacted");
    await ribbon.getByRole("button", { name: "Choose rejected lead status" }).click();
    await page.getByRole("menuitemradio", { name: "Junk Lead" }).click();
    await expect.poll(() => updates.length).toBe(2);
    await expect(frame.getByRole("region", { name: "Business card" })).toContainText("Junk Lead");
    await expect(frame.getByRole("region", { name: "Details card" })).toContainText("Junk Lead");
  });

  test("layout matches record-detail visual layout at 1470×835", async ({ page }) => {
    const CARD_WIDTH = 906;
    // The update indicator shares the overview/timeline row (current capture).
    const STATUS_HEIGHT = 68;
    const BUSINESS_LABEL_END = 173.5;
    const BUSINESS_VALUE_START = 219;
    const SPEC = {
      headerYTop: 50,
      headerYBottom: 123,
      railXLeft: 320,
      railXRight: 540,
      canvasXLeft: 540,
      canvasXRight: 1470,
      cardXLeft: 552,
      cardXRight: 1458,
      detailsLeftLabelEnd: 701,
      detailsRightLabelEnd: 1134.5,
      detailsLeftValueStart: 737.5,
      detailsRightValueStart: 1170.5,
    };
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await resizeNavigationRailToMaximum(page);
    await openFirstLeadFromList(page, org.slug);
    await page.evaluate(() => document.fonts.ready);

    const frame = page.locator("[data-record-frame]");
    const lastUpdate = frame.locator(".detail-last-update");
    const lastUpdateBox = requireBox(await lastUpdate.boundingBox(), "Last Update label");
    const statusRibbon = frame.locator("[data-status-ribbon]");
    const statusBox = requireBox(await statusRibbon.boundingBox(), "status ribbon");
    const tabRowBox = requireBox(
      await frame.locator("[data-record-tab-row]").boundingBox(),
      "tab row",
    );
    expect(lastUpdateBox.y).toBeGreaterThanOrEqual(tabRowBox.y);
    expect(lastUpdateBox.y + lastUpdateBox.height).toBeLessThanOrEqual(
      tabRowBox.y + tabRowBox.height,
    );
    expect(statusBox.y).toBeGreaterThanOrEqual(tabRowBox.y + tabRowBox.height);
    expect(Math.abs(statusBox.width - CARD_WIDTH)).toBeLessThanOrEqual(1);
    expectEdge(statusBox.height, STATUS_HEIGHT);
    if (process.env.LEAD_DETAIL_ARTIFACT_DIR) {
      await mkdir(process.env.LEAD_DETAIL_ARTIFACT_DIR, { recursive: true });
      await page.screenshot({
        path: join(process.env.LEAD_DETAIL_ARTIFACT_DIR, "lead-detail-status-ribbon.png"),
      });
    }
    const header = frame.locator("[data-record-header]");
    await expect(header).toHaveCSS("background-color", "rgb(255, 255, 255)");
    const headerBox = requireBox(await header.boundingBox(), "record header");
    expectSpecEdge(headerBox.y, SPEC.headerYTop);
    expectSpecEdge(headerBox.y + headerBox.height, SPEC.headerYBottom);
    expectSpecEdge(headerBox.height, 73);

    const portrait = header.locator("[data-record-portrait]");
    const portraitBox = requireBox(await portrait.boundingBox(), "portrait");
    expectEdge(portraitBox.width, 48);
    expectEdge(portraitBox.x - headerBox.x, 52);

    const rail = frame.locator("[data-record-rail]");
    const railBox = requireBox(await rail.boundingBox(), "related-list rail");
    expectSpecEdge(railBox.x, SPEC.railXLeft);
    expectSpecEdge(railBox.x + railBox.width, SPEC.railXRight);
    await expect(rail).toHaveCSS("width", "220px");

    const tabRow = frame.locator("[data-record-tab-row]");
    await expect(tabRow.locator("..")).toHaveCSS("background-color", "rgb(238, 241, 249)");
    await expectType(
      page,
      frame.getByRole("tab", { name: "Overview" }),
      "--text-lg",
      "--font-weight-semibold",
    );
    await expect(frame.locator("[data-record-rail-control]")).toHaveCSS("width", "36px");

    const scroller = frame.locator("[data-record-scroller]");
    const scrollerBox = requireBox(await scroller.boundingBox(), "record scroller");
    expectSpecEdge(scrollerBox.x, SPEC.canvasXLeft);
    expectSpecEdge(scrollerBox.x + scrollerBox.width, SPEC.canvasXRight);

    const businessCard = frame.getByRole("region", { name: "Business card" });
    const businessBox = requireBox(await businessCard.boundingBox(), "business card");
    expectSpecEdge(businessBox.x, SPEC.cardXLeft);
    expectSpecEdge(businessBox.x + businessBox.width, SPEC.cardXRight);
    expect(Math.abs(businessBox.width - CARD_WIDTH)).toBeLessThanOrEqual(0.5);
    const businessLabel = businessCard.locator(".detail-field-label").first();
    const businessValue = businessCard.locator(".detail-field-value").first();
    const labelBox = requireBox(await businessLabel.boundingBox(), "business label");
    const valueBox = requireBox(await businessValue.boundingBox(), "business value");
    expect(
      Math.abs(labelBox.x + labelBox.width - businessBox.x - BUSINESS_LABEL_END),
    ).toBeLessThanOrEqual(0.5);
    expect(Math.abs(valueBox.x - businessBox.x - BUSINESS_VALUE_START)).toBeLessThanOrEqual(0.5);

    const detailsCard = frame.getByRole("region", { name: "Details card" });
    const detailsBox = requireBox(await detailsCard.boundingBox(), "details card");
    expectSpecEdge(detailsBox.x, SPEC.cardXLeft);
    expectSpecEdge(detailsBox.x + detailsBox.width, SPEC.cardXRight);
    expect(Math.abs(detailsBox.width - CARD_WIDTH)).toBeLessThanOrEqual(0.5);

    const leftColumn = detailsCard.locator(".detail-column").first();
    const rightColumn = detailsCard.locator(".detail-column").nth(1);
    const leftDetailsLabel = leftColumn.locator(".detail-field-label").first();
    const leftDetailsValue = leftColumn.locator(".detail-field-value").first();
    const leadNameRow = rightColumn.locator(".detail-details-row", { hasText: "Lead Name" });
    const rightDetailsLabel = leadNameRow.locator(".detail-field-label");
    const rightDetailsValue = leadNameRow.locator(".detail-field-value");
    const leftLabelBox = requireBox(await leftDetailsLabel.boundingBox(), "details left label");
    const leftValueBox = requireBox(await leftDetailsValue.boundingBox(), "details left value");
    const rightLabelBox = requireBox(await rightDetailsLabel.boundingBox(), "details right label");
    const rightValueBox = requireBox(await rightDetailsValue.boundingBox(), "details right value");
    expectSpecEdge(leftLabelBox.x + leftLabelBox.width, SPEC.detailsLeftLabelEnd);
    expectSpecEdge(rightLabelBox.x + rightLabelBox.width, SPEC.detailsRightLabelEnd);
    expectSpecEdge(leftValueBox.x, SPEC.detailsLeftValueStart);
    expectSpecEdge(rightValueBox.x, SPEC.detailsRightValueStart);

    const scratchDir = process.env.PAPERCLIP_TASK_SCRATCH_DIR;
    if (scratchDir) {
      await page.screenshot({
        path: `${scratchDir}/mep-232-leads-detail-1470x835.png`,
      });
    }
    await expect(rail.locator("[aria-current]")).toHaveCount(0);
    await expect(rail.getByRole("button", { name: "Organize Leads Details" })).toHaveCount(0);
    const addRelated = rail.getByRole("button", { name: "Add Related List" });
    await addRelated.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(addRelated).toBeFocused();
  });

  test("shows rail actions on hover and keeps the selected action visible", async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleListDefaultPath(org.slug, LEADS_MODULE));
    await page.locator("table tbody tr").first().getByRole("link").first().click();

    const rail = page.getByRole("navigation", { name: "Related List" });
    const organize = rail.getByRole("button", { name: "Organize Related Lists" });
    const campaigns = rail.getByRole("link", { name: "Campaigns", exact: true });
    const add = rail.getByRole("button", { name: "Add Campaigns" });
    const header = page.locator("[data-record-header]");
    await header.hover();
    await expect(organize.locator("xpath=..")).toHaveCSS("opacity", "0");
    await expect(add).toHaveCSS("opacity", "0");
    await campaigns.hover();
    await expect(organize.locator("xpath=..")).toHaveCSS("opacity", "1");
    await expect(add).toHaveCSS("opacity", "1");
    await organize.click();
    await expect(page.getByRole("dialog", { name: "Organize Related Lists" })).toBeVisible();
    await page.keyboard.press("Escape");
    await campaigns.click();
    await header.hover();
    await header.getByRole("link", { name: "Back" }).focus();
    await expect(campaigns).toHaveAttribute("aria-current", "page");
    await expect(add).toHaveCSS("opacity", "1");
  });

  test("deletes a lead from More Options and returns to the list", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const listPath = moduleListDefaultPath(org.slug, LEADS_MODULE);
    await page.goto(listPath);
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
    const totalValue = page.locator("[data-part=total-value]");
    const totalBefore = Number(await totalValue.innerText());
    const firstRow = page.locator("table tbody tr").first();
    const deletedLabel = await firstRow.getByRole("link").first().innerText();
    const recordHref = await firstRow.getByRole("link").first().getAttribute("href");
    if (!recordHref) throw new Error("Expected record link href.");
    const recordId = new URL(recordHref, page.url()).pathname.split("/").pop();
    if (!recordId) throw new Error("Expected record id.");
    await firstRow.getByRole("link").first().click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    const header = page.locator("[data-record-header]");
    const title = await header.getByRole("heading", { level: 1 }).locator(".text-2xl").innerText();
    const more = header.getByRole("button", { name: "More Options" });
    await more.click();
    const menu = page.getByRole("menu", { name: "More Options" });
    await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByRole("heading", { name: `Are you sure you want to delete “${title}”?` }),
    ).toBeVisible();
    await expect(
      dialog.getByText("Note: Related activities and drafts will also be deleted"),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    const deleteDone = page.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" &&
        response.url().includes(`/crm/v2.2/Leads/${recordId}`) &&
        response.ok(),
    );
    await more.click();
    await menu.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await deleteDone;
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
    await expect(page.getByRole("link", { name: deletedLabel })).toHaveCount(0);
    await expect.poll(async () => Number(await totalValue.innerText())).toBe(totalBefore - 1);
    await page.goto(moduleRecordPath(org.slug, LEADS_MODULE, recordId));
    await expect(page.getByText(/has been deleted/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the Recycle Bin" })).toHaveAttribute(
      "href",
      `/crm/${org.slug}/settings/recycle-bin`,
    );
    ignoreFailedResponses(pageErrors, [404]);
    await expectNoA11yViolations(page);
  });

  test("More Options delete menu row matches visual layout at 1470×835", async ({
    page,
  }, testInfo) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    await page.evaluate(() => document.fonts.ready);
    const header = page.locator("[data-record-header]");
    const more = header.getByRole("button", { name: "More Options" });
    const menu = page.getByRole("menu", { name: "More Options" });
    // A key pressed before the page is interactive is lost.
    await expect(async () => {
      if (!(await menu.isVisible())) {
        await more.focus();
        await page.keyboard.press("ArrowDown");
      }
      await expect(menu).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const popover = menu.locator("..");
    await expect(popover).toHaveCSS("width", "217px");
    await expect(popover).toHaveCSS("border-radius", "6px");
    await expect(popover).toHaveCSS("border-color", "rgb(206, 208, 225)");
    const item = menu.getByRole("menuitem", { name: "Delete" });
    const itemBox = requireBox(await item.boundingBox(), "Delete menu row");
    const popBox = requireBox(await popover.boundingBox(), "menu popover");
    expectEdge(itemBox.height, 30);
    expect(Math.abs(itemBox.width - 203.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(itemBox.x - popBox.x - 6.5)).toBeLessThanOrEqual(1);
    // Clone (y 7), Share (37), Delete (67) — 30 px row pitch.
    expect(itemBox.y - popBox.y).toBe(67);
    await item.focus();
    await expect(item).toHaveCSS("background-color", "rgb(240, 244, 252)");
    await expect(item).toHaveCSS("padding-left", "10.25px");
    await expectType(page, item, "--text-md", "--font-weight-normal");
    const screenshotPath = testInfo.outputPath("leads-detail-more-options-delete.png");
    await popover.screenshot({ path: screenshotPath });
    const scratch = process.env.PAPERCLIP_RUN_SCRATCH_DIR;
    if (scratch) {
      await mkdir(scratch, { recursive: true });
      await popover.screenshot({
        path: join(scratch, "leads-detail-more-options-delete.png"),
      });
    }
  });

  test("status strip matches hidden-rail layout at 1470×835", async ({ page }) => {
    const HIDDEN_CARD_WIDTH = 1126;
    const STATUS_HEIGHT = 68;
    const CANVAS_LEFT = 332;
    const CANVAS_RIGHT = 1458;
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await resizeNavigationRailToMaximum(page);
    await openFirstLeadFromList(page, org.slug);
    await page.evaluate(() => document.fonts.ready);

    const frame = page.locator("[data-record-frame]");
    await frame.getByRole("button", { name: "Hide Related List" }).click();
    await expect(frame.locator("[data-record-rail]")).toHaveCount(0);

    const labelBox = requireBox(
      await frame.locator(".detail-last-update").boundingBox(),
      "Last Update label",
    );
    const statusRibbon = frame.locator("[data-status-ribbon]");
    const statusBox = requireBox(await statusRibbon.boundingBox(), "status ribbon (hidden rail)");
    const tabRowBox = requireBox(
      await frame.locator("[data-record-tab-row]").boundingBox(),
      "tab row",
    );
    expect(labelBox.y).toBeGreaterThanOrEqual(tabRowBox.y);
    expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(tabRowBox.y + tabRowBox.height);
    expect(statusBox.y).toBeGreaterThan(labelBox.y + labelBox.height);
    expectEdge(statusBox.x, CANVAS_LEFT);
    expectEdge(statusBox.x + statusBox.width, CANVAS_RIGHT);
    expect(Math.abs(statusBox.width - HIDDEN_CARD_WIDTH)).toBeLessThanOrEqual(1);
    expectEdge(statusBox.height, STATUS_HEIGHT);
  });

  test("Timeline History shows a row after an inline edit (MEP-1027)", async ({
    page,
    pageErrors,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);
    const row = page.locator('[data-detail-field="Company"]');
    await row.scrollIntoViewIfNeeded();
    await row.hover();
    await row.getByRole("button", { name: "Edit Company value" }).click();
    const input = row.getByRole("textbox");
    await input.fill("History Co");
    await input.press("Enter");
    await expect(row).toContainText("History Co");
    const frame = page.locator("[data-record-frame]");
    await frame.getByRole("tab", { name: "Timeline" }).click();
    const history = frame.locator("[data-timeline-history]");
    await expect(history).toBeVisible();
    await expect(history.getByText("No logs found")).toHaveCount(0);
    await expect(history.getByText(/Company changed from .* to History Co/)).toBeVisible();
    await page.reload();
    await frame.getByRole("tab", { name: "Timeline" }).click();
    await expect(history.getByText(/Company changed from .* to History Co/)).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Timeline tab switches to History, opens filter panel, and returns to Overview without errors", async ({
    page,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openFirstLeadFromList(page, org.slug);

    const frame = page.locator("[data-record-frame]");
    const overviewTab = frame.getByRole("tab", { name: "Overview" });
    const timelineTab = frame.getByRole("tab", { name: "Timeline" });
    await expect(overviewTab).toBeVisible();
    await expect(timelineTab).toBeVisible();
    await expect(overviewTab).toHaveAttribute("aria-selected", "true");

    const failedResponses: string[] = [];
    const onResponse = (response: import("@playwright/test").Response) => {
      if (response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    };
    page.on("response", onResponse);

    // Switch to Timeline
    await timelineTab.click();
    await expect(timelineTab).toHaveAttribute("aria-selected", "true");
    await expect(frame.locator("[data-timeline-surface]")).toBeVisible();
    await expect(frame.locator("[data-timeline-history]")).toBeVisible();
    await expect(frame.getByRole("heading", { level: 3, name: "Timeline History" })).toBeVisible();

    // Filter button is visible and opens filter panel
    const filterButton = frame.getByRole("button", { name: "History filter" });
    await expect(filterButton).toBeVisible();
    await expect(frame.locator("[data-timeline-filter-panel]")).toHaveCount(0);

    await filterButton.click();
    const filterPanel = frame.locator("[data-timeline-filter-panel]");
    await expect(filterPanel).toBeVisible();
    await expect(filterPanel.getByRole("button", { name: "Modules All Modules" })).toBeVisible();
    await expect(filterPanel.getByRole("button", { name: "Users All Users" })).toBeVisible();
    await expect(filterPanel.getByRole("button", { name: "Time Any Time" })).toBeVisible();
    await expect(filterPanel.getByRole("button", { name: "Sources All Sources" })).toBeVisible();

    const applyButton = filterPanel.getByRole("button", { name: "Apply Filter" });
    await expect(applyButton).toBeVisible();
    await expect(applyButton).toBeDisabled();

    // Close filter panel
    await filterButton.click();
    await expect(frame.locator("[data-timeline-filter-panel]")).toHaveCount(0);

    // Return to Overview
    await overviewTab.click();
    await expect(overviewTab).toHaveAttribute("aria-selected", "true");
    await expect(frame.getByRole("region", { name: "Business card" })).toBeVisible();
    await expect(frame.getByRole("region", { name: "Details card" })).toBeVisible();

    page.off("response", onResponse);
    expect(failedResponses).toHaveLength(0);
  });
});
