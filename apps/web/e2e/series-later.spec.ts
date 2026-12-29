import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleRecordEditPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

type Row = { id: string } & Record<string, unknown>;

/** The records of a repeating activity by date, once the server's worker has made all of them. */
async function madeSeries(
  page: Page,
  slug: string,
  module: string,
  fields: Record<string, unknown>,
  { view, shown }: { view: string; shown: string },
) {
  const rule = { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=3" };
  const all = async () => {
    const response = await page.request.post(
      `/crm/v2.2/${module}/bulk?cvid=${view}&fields=${shown}`,
      {
        headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
        data: {},
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    const { data } = (await response.json()) as { data: Row[] };
    const day = shown.split(",").at(-1) ?? "";
    return data.sort((a, b) => String(a[day]).localeCompare(String(b[day])));
  };
  // A new organization has records of its own to look around in.
  const others = new Set((await all()).map(({ id }) => id));
  const rows = async () => (await all()).filter(({ id }) => !others.has(id));
  await createRecord(page, slug, module, { ...fields, Recurring_Activity: rule });
  await expect.poll(async () => (await rows()).length, { timeout: 60_000 }).toBe(3);
  return rows;
}

async function send(page: Page, slug: string, method: string, path: string, data: unknown) {
  const response = await page.request.fetch(path, {
    ...{ method, data },
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function lock(page: Page, slug: string, module: string, id: string) {
  await send(
    page,
    slug,
    "PUT",
    `/crm/v2.2/settings/record_locking_configurations?module=${module}`,
    {
      ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
      ...{ restrictedActions: ["edit"], editableFields: [] },
    },
  );
  await send(page, slug, "POST", `/crm/v2.2/${module}/${id}/actions/lock`, { reason: "Checked" });
}

test("the form saves this and the later tasks together, or none of them", async ({
  page,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const task = { Subject: "Water plants", Due_Date: "2080-01-01" };
  const rows = await madeSeries(page, slug, "Tasks", task, {
    ...{ view: "all-tasks", shown: "Subject,Due_Date" },
  });
  const subjects = async () => (await rows()).map(({ Subject }) => Subject);
  const [first, , last] = await rows();
  const save = async (subject: string) => {
    await page.goto(moduleRecordEditPath(slug, "Tasks", first?.id ?? ""));
    await page.getByRole("combobox", { name: "Subject", exact: true }).fill(subject);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "This and the later ones", exact: true }).click();
  };
  await save("Water trees");
  await expect(page).toHaveURL(new RegExp(`/tab/Tasks/${first?.id}$`));
  expect(await subjects()).toEqual(Array(3).fill("Water trees"));

  await lock(page, slug, "Tasks", last?.id ?? "");
  await save("Water grass");
  await expect(page.getByText(/^Nothing was done to this series/).first()).toBeVisible();
  expect(await subjects()).toEqual(Array(3).fill("Water trees"));
  ignoreFailedResponses(pageErrors, [403]);
});

test("the calendar moves this and the later meetings together, or none of them", async ({
  page,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const meeting = {
    Event_Title: "Daily round",
    Start_DateTime: "2027-03-10T10:00:00.000Z",
    End_DateTime: "2027-03-10T11:00:00.000Z",
    Meeting_Venue__s: "In-office",
  };
  const rows = await madeSeries(page, slug, "Events", meeting, {
    ...{ view: "all-meetings", shown: "Event_Title,Start_DateTime" },
  });
  const starts = async () => (await rows()).map((row) => Date.parse(String(row.Start_DateTime)));
  const before = await starts();
  await page.goto(`/crm/${slug}/calendar?view=week&date=2027-03-10`);
  const move = async () => {
    const item = page.getByRole("button", { name: /^Meeting: Daily round,.*Mar 10/ });
    await item.scrollIntoViewIfNeeded();
    const from = await item.boundingBox();
    if (!from) throw new Error("No layout");
    await page.mouse.move(from.x + 8, from.y + 6);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, from.y + 30, { steps: 5 });
    await page.mouse.move(from.x + 8, from.y + 6 + from.height, { steps: 5 });
    await page.mouse.up();
    await page.getByRole("button", { name: "This and the later ones", exact: true }).click();
  };
  await move();
  await expect(page.getByRole("status").filter({ hasText: "was moved." })).toBeVisible();
  const after = await starts();
  const moved = (after[0] ?? 0) - (before[0] ?? 0);
  expect(moved).toBeGreaterThan(0);
  expect(after).toEqual(before.map((start) => start + moved));

  // Meetings know no lock: a rule refuses the last one alone.
  const rules = "/crm/v2.2/settings/validation_rules?module=Events";
  const read = await page.request.get(rules, { headers: { "X-CRM-ORG": slug } });
  await send(page, slug, "POST", rules, {
    expectedRevision: (await read.json()).revision,
    command: {
      type: "validationRule.save",
      rule: {
        ...{ field: "field:Start_DateTime", message: "Too late", executesOn: "create_edit" },
        criteria: {
          ...{ field: "field:Start_DateTime", comparator: "greater_than" },
          value: "2027-03-11",
        },
        active: true,
      },
    },
  });
  await page.reload();
  await move();
  await expect(page.getByText("The change was not saved. Too late").first()).toBeVisible();
  expect(await starts()).toEqual(after);
  ignoreFailedResponses(pageErrors, [400]);
});
