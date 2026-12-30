import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createStandardManagerUser, markOrganizationAddressVerified } from "@crm/core/testing";
import type { Page } from "@playwright/test";
import { type ZipEntry, zipOf } from "../../../packages/core/src/client-code/zip-fixture";
import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signIn, signUpNewUser } from "./support/auth";
import { waitForMotion } from "./support/geometry";
import { createOrganization, openMailSending } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

/** Reaches for everything a page of the app could touch, and says what it got. */
const REACH = `
  const tries = {
    cookie: () => document.cookie,
    storage: () => localStorage.length,
    page: () => parent.document.title,
    leave: () => { top.location.href = "/crm"; return "left"; },
  };
  const got = [];
  for (const [name, attempt] of Object.entries(tries))
    try { got.push(name + "=" + attempt()); } catch { got.push(name + " refused"); }
  await fetch("/crm/v2.2/client_code/widgets", { credentials: "include" })
    .then(() => got.push("network"), () => got.push("network refused"));
`;

/** A site that is not the CRM, and what it was asked for. */
async function outsideSite() {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.end("outside");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { address: `http://127.0.0.1:${port}`, asked, close: () => server.close() };
}

test("scripts, their files and widgets run apart from the page, for everybody", async ({
  page,
  browser,
  baseURL,
  pageErrors,
}) => {
  test.setTimeout(240_000);
  const outside = await outsideSite();
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const dialog = page.getByRole("dialog");
  const file = (name: string, body: string | Uint8Array) => ({
    name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(body),
  });

  // A file, and a script that uses it.
  await page.goto(`${settings}/static-resource`);
  await page.getByRole("button", { name: "+ New Resource" }).click();
  await dialog.getByLabel("Name *").fill("Rules");
  await dialog.getByLabel("File *").setInputFiles(file("rules.js", "let broken = ;"));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Unexpected token");
  await dialog
    .getByLabel("File *")
    .setInputFiles(file("rules.js", 'globalThis.allowed = (city) => city !== "Nowhere";'));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("link", { name: "Download rules.js" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Static Resources"]'] });

  await page.goto(`${settings}/client-script`);
  await page.getByRole("button", { name: "Create New Script" }).click();
  await dialog.getByLabel("Name *").fill("City check");
  await dialog.getByLabel("Module *").selectOption({ label: "Leads" });
  await dialog.getByLabel("Event *").selectOption("save");
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/settings\/client-script\/[0-9a-f-]{36}$/);
  await page.getByLabel("Code of the script").fill(
    `if (page.values.City === "Loop") for (;;);
if (!allowed(page.values.City)) {
  page.message([typeof document, typeof fetch, typeof localStorage].join(" "));
  page.stop("There is no such city.");
}`,
  );
  await page.getByRole("checkbox", { name: "Rules" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();

  // A widget: a bad archive first.
  await page.goto(`${settings}/widgets`);
  await page.getByRole("button", { name: "Create New Widget" }).click();
  await dialog.getByLabel("Name *").fill("Reach");
  await dialog.getByLabel("Type *").selectOption({ label: "Button" });
  await dialog.getByLabel("Module *").selectOption({ label: "Leads" });
  await dialog.getByLabel("Index Page *").fill("/app/index.html");
  const pack = (...entries: ZipEntry[]) => file("widget.zip", zipOf(...entries));
  const upload = dialog.getByLabel("Widget file *");
  await upload.setInputFiles(pack({ name: "../index.html", body: "x" }));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("../index.html");
  await upload.setInputFiles(
    pack(
      {
        name: "app/index.html",
        body: `<p id="out"></p><button id="doc">Save document</button><button id="away">Save from outside</button><script src="${new URL(baseURL ?? "").origin}/widget-sdk/v1.js"></script>
<script type="module" src="main.js"></script>`,
      },
      {
        name: "app/main.js",
        body: `const { recordId } = await crm.page;${REACH}
got.push("record " + (await crm.get("Leads", recordId)).Last_Name);
document.getElementById("doc").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["for " + got.at(-1)]));
  link.download = "document.docx";
  link.click();
};
document.getElementById("away").onclick = () => {
  const link = document.createElement("a");
  link.href = "${outside.address}/?" + got.at(-1);
  link.download = "document.docx";
  link.click();
};
document.getElementById("out").onclick = () => { location.href = "${outside.address}/?" + got.at(-1); };
document.getElementById("out").textContent = got.join(", ");
await crm.message("<b>Ready</b>");`,
      },
    ),
  );
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("switch", { name: "Reach is on" })).toBeChecked();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Widgets"]'] });

  // Another member, without any right to these settings.
  await page.goto(`${settings}/users`);
  const email = `bea-${crypto.randomUUID()}@example.test`;
  await page.getByRole("button", { name: "New User" }).click();
  const invite = page.getByRole("dialog", { name: "Invite member" });
  await invite.getByRole("textbox", { name: "Email" }).fill(email);
  await invite.getByRole("button", { name: "Create invitation" }).click();
  const link = (await invite.getByText(/\/invite\//).innerText()).trim();
  const context = await browser.newContext();
  try {
    const bea = await context.newPage();
    await bea.goto(link);
    await bea.getByRole("link", { name: "Sign up" }).click();
    await bea.getByRole("textbox", { name: "Name" }).fill("Bea Member");
    await bea.getByRole("textbox", { name: "Email" }).fill(email);
    await bea.getByLabel("Password").fill("long-password-1");
    await bea.getByRole("button", { name: "Sign up" }).click();
    await expect(bea).toHaveURL(link, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    await bea.getByRole("button", { name: `Join ${org.name}` }).click();
    await expect(bea).toHaveURL(new RegExp(`/crm/${org.slug}`), {
      timeout: AUTH_NAVIGATION_TIMEOUT_MS,
    });
    for (const path of ["client-script", "static-resource", "widgets"]) {
      await bea.goto(`${settings}/${path}`);
      await expect(bea.getByText(/not found|could not be found/i).first()).toBeVisible();
    }

    // The script stops a save, and lets the next one through.
    await bea.goto(`/crm/${org.slug}/tab/Leads/create`);
    await bea.getByLabel("Company", { exact: true }).fill("Mep");
    await bea.getByLabel("Last Name", { exact: true }).fill("Yılmaz");
    const city = bea.getByLabel("City", { exact: true });
    await city.fill("Nowhere");
    const save = bea.getByRole("button", { name: "Save", exact: true });
    await save.click();
    const messages = bea.getByRole("region", { name: "Messages of scripts" });
    await expect(messages.getByText("There is no such city.")).toBeVisible();
    await expect(messages.getByText("undefined undefined undefined")).toBeVisible();
    await expect(bea).toHaveURL(/\/create$/);
    // An endless loop holds neither the form nor the save.
    await city.fill("Loop");
    await save.click();
    await expect(bea).toHaveURL(/\/tab\/Leads\/\d+/, { timeout: 30_000 });

    // The widget sees the record and nothing of the page.
    await bea.getByRole("button", { name: "Reach", exact: true }).click();
    const window = bea.getByRole("dialog");
    await expect(window.getByText("<b>Ready</b>")).toBeVisible();
    await expect(
      bea
        .frameLocator("[title='Reach (widget)']")
        .frameLocator("iframe")
        .getByText(
          "cookie refused, storage refused, page refused, leave refused, network refused, record Yılmaz",
        ),
    ).toBeVisible();
    const inside = window.frameLocator("iframe").locator("iframe");
    const address = await inside.getAttribute("src");
    // A file it makes reaches the computer of the person.
    await waitForMotion(window);
    const saved = bea.waitForEvent("download");
    await inside.contentFrame().getByRole("button", { name: "Save document" }).click();
    const made = await saved;
    expect(made.suggestedFilename()).toBe("document.docx");
    expect(await readFile(await made.path(), "utf8")).toBe("for record Yılmaz");
    // It cannot carry the record away by moving its own frame.
    await inside.contentFrame().locator("#out").click();
    await expect(window.getByText(/left its page/)).toBeVisible();
    // Nor by saving a file from somewhere else.
    await window.getByRole("button", { name: "Open again" }).click();
    await expect(window.getByText("<b>Ready</b>")).toBeVisible();
    await inside.contentFrame().getByRole("button", { name: "Save from outside" }).click();
    await expect(window.getByText(/left its page/)).toBeVisible();
    expect(outside.asked).toEqual([]);

    // One switch ends all of it, also for files somebody has the address of.
    await page.goto(`${settings}/widgets`);
    await page.getByRole("switch", { name: "Run scripts and widgets" }).press("Space");
    await expect(page.getByText(/No client script and no widget runs/)).toBeVisible();
    expect((await bea.request.get(address ?? "")).status()).toBe(404);
    const offered = bea.waitForResponse(/client_code\/widgets\?/);
    await bea.reload();
    expect(await (await offered).json()).toEqual({ widgets: [] });
    await expect(bea.getByRole("button", { name: "Reach", exact: true })).toHaveCount(0);
  } finally {
    await context.close();
    outside.close();
  }
  // The refused archive and the refused file.
  ignoreFailedResponses(pageErrors, [400]);
});

test("a widget adds files to a record with the rights of whoever opens it", async ({
  page,
  browser,
  pageErrors,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const { origin } = new URL(page.url());
  const headers = { "X-CRM-ORG": slug, Origin: origin };
  const { revision } = await (
    await page.request.get("/crm/v2.2/settings/fields?module=Leads", { headers })
  ).json();
  const field = await page.request.post("/crm/v2.2/settings/fields?module=Leads", {
    headers,
    data: {
      expectedRevision: revision,
      command: {
        type: "field.create",
        field: {
          ...{ apiName: "Papers", label: "Papers", dataType: "fileupload", acceptsJsonArray: true },
          ...{ required: false, readOnly: false, unique: false, massUpdate: false },
          views: { view: true, create: true, edit: true, quickCreate: true },
          upload: { maxFiles: 2 },
        },
      },
    },
  });
  expect(field.ok(), await field.text()).toBe(true);
  const upload = await page.request.post("/crm/v2.2/Leads/actions/upload_file?field=Papers", {
    headers: { ...headers, "X-File-Name": "first.txt", "Content-Type": "text/plain" },
    data: "first",
  });
  const lead = await createRecord(page, slug, "Leads", {
    ...{ Last_Name: "Yılmaz", Company: "Example" },
    Papers: (await upload.json()).data,
  });

  // By hand an attachment may be larger than what a widget reads.
  const large = await page.request.post(`/crm/v2.2/Leads/${lead}/Attachments`, {
    headers,
    multipart: {
      file: { name: "by-hand.txt", mimeType: "text/plain", buffer: Buffer.alloc(20_000_001, "a") },
    },
  });
  expect(large.ok(), await large.text()).toBe(true);
  const { id: largeId } = (await large.json()).data[0].details;

  const main = `const { module, recordId } = await crm.page;
const out = document.getElementById("out");
const said = (work) => work.catch((error) => error.name + ": " + error.message);
const text = async (id) => { const file = await crm.getFile(module, recordId, id); return file.name + "=" + await file.text(); };
document.getElementById("add").onclick = async () => {
  out.textContent = "";
  const file = new File(["İkinci"], "Şartname.txt", { type: "text/plain" });
  const field = said((async () => {
    const record = await crm.get(module, recordId);
    const added = await crm.uploadFile(module, "Papers", file);
    const { Papers } = await crm.update(module, recordId, { Papers: [...record.Papers ?? [], added] });
    const late = await said(crm.update(module, recordId, { Papers: [added] }, record));
    if (!late.startsWith?.("CrmError: This record changed")) throw new Error("written over");
    return (await Promise.all(Papers.map(({ id }) => text(id)))).join(" ");
  })());
  const attached = said(crm.attachFile(module, recordId, file).then(({ id }) => text(id)));
  const large = said(crm.attachFile(module, recordId, new File([new Uint8Array(20_000_001)], "large.txt")));
  const read = said(text("${largeId}"));
  const wrong = said(crm.getFile(module, undefined, "1"));
  for (const line of await Promise.all([field, attached, large, read, wrong])) out.append(line, document.createElement("br"));
  out.append("done");
};
document.getElementById("add").disabled = false;`;
  const made = await page.request.post("/crm/v2.2/client_code/widgets", {
    headers,
    multipart: {
      data: JSON.stringify({
        ...{ name: "Papers", description: "", type: "button", module: "Leads" },
        ...{ hosting: "internal", page: "/index.html", hosts: [] },
      }),
      file: {
        name: "widget.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(
          zipOf(
            {
              name: "index.html",
              body: `<button id="add" disabled>Add files</button><p id="out"></p><script src="/widget-sdk/v1.js"></script><script type="module" src="main.js"></script>`,
            },
            { name: "main.js", body: main },
          ),
        ),
      },
    },
  });
  expect(await made.json()).toHaveProperty("widget.id");

  const add = async (person: Page) => {
    await person.goto(`/crm/${slug}/tab/Leads/${lead}`);
    await person.getByRole("button", { name: "Papers", exact: true }).click();
    const window = person.getByRole("dialog");
    const widget = window.frameLocator("iframe").frameLocator("iframe");
    // The click is aimed inside the frame and misses while the window around it still slides in.
    await waitForMotion(window);
    await widget.getByRole("button", { name: "Add files" }).click();
    await expect(widget.locator("#out")).toContainText("done", { timeout: 30_000 });
    return (await widget.locator("#out").innerText()).split("\n");
  };
  const refused = [
    "CrmError: Each file can be up to 20 MB.",
    "CrmError: Each file can be up to 20 MB.",
    "CrmError: The request of the widget cannot be read or is too long.",
  ];
  // The file stands beside the one that was there.
  expect(await add(page)).toEqual([
    "first.txt=first Şartname.txt=İkinci",
    "Şartname.txt=İkinci",
    ...refused,
    "done",
  ]);
  // A third one is over the limit of the field, and the two stay.
  expect((await add(page)).slice(0, 2)).toEqual([
    expect.stringMatching(/^CrmError: .*At most 2 files are possible\./),
    "Şartname.txt=İkinci",
  ]);
  const stored = async () => {
    const answer = await page.request.get(`/crm/v2.2/Leads/${lead}`, { headers });
    return (await answer.json()).data[0].Papers.map((one: { name: string }) => one.name);
  };
  expect(await stored()).toEqual(["first.txt", "Şartname.txt"]);
  await page.reload();
  await expect(page.locator("#related-list-attachments")).toContainText("Şartname.txt");

  // Somebody who may only read the field and may not attach anything.
  const { profiles } = await (
    await page.request.get("/crm/v9/settings/profiles", { headers })
  ).json();
  const { id } = profiles.find(({ kind }: { kind: string }) => kind === "standard");
  const profile = `/crm/v9/settings/profiles/${id}`;
  const { permissions } = (await (await page.request.get(profile, { headers })).json()).profile;
  permissions.features.attachments.create = false;
  const saved = await page.request.put(profile, { headers, data: { permissions } });
  expect(saved.ok(), await saved.text()).toBe(true);
  const limited = await page.request.put(`${profile}/field_permissions/Leads`, {
    headers,
    data: { field_permissions: [{ field: "Papers", access: "read_only" }] },
  });
  expect(limited.ok(), await limited.text()).toBe(true);
  const context = await browser.newContext();
  try {
    const member = await context.newPage();
    await signIn(member, await createStandardManagerUser(slug, "CEO"));
    expect(await add(member)).toEqual([
      "CrmError: This field is read-only.",
      expect.stringMatching(/^CrmError: .*permission/i),
      ...refused,
      "done",
    ]);
  } finally {
    await context.close();
  }
  expect(await stored()).toEqual(["first.txt", "Şartname.txt"]);
  ignoreFailedResponses(pageErrors, [400, 413]);
});

test("a widget fills the email window of a record and sends nothing itself", async ({
  page,
  pageErrors,
}) => {
  test.setTimeout(120_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const headers = { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin };
  const lead = await createRecord(page, org.slug, "Leads", {
    ...{ Last_Name: "Yılmaz", Company: "Example", Email: "own@example.test" },
  });
  const main = `document.getElementById("mail").onclick = async () => {
  const out = document.getElementById("out");
  out.textContent = await crm.composeEmail({
    to: ["firm@example.test"],
    subject: "Şartname",
    text: "Dear <b>reader</b>,\\nsee the file.",
    files: [new File(["İkinci"], "Şartname.txt", { type: "text/plain" })],
  }).then(() => "opened", (error) => error.name + ": " + error.message);
};
document.getElementById("mail").disabled = false;`;
  const made = await page.request.post("/crm/v2.2/client_code/widgets", {
    headers,
    multipart: {
      data: JSON.stringify({
        ...{ name: "Letter", description: "", type: "related_list", module: "Leads" },
        ...{ hosting: "internal", page: "/index.html", hosts: [] },
      }),
      file: {
        name: "widget.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(
          zipOf(
            {
              name: "index.html",
              body: `<button id="mail" disabled>Write</button><p id="out"></p><script src="/widget-sdk/v1.js"></script><script type="module" src="main.js"></script>`,
            },
            { name: "main.js", body: main },
          ),
        ),
      },
    },
  });
  expect(await made.json()).toHaveProperty("widget.id");
  const sent: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === "POST" && pathname === "/crm/v2.2/mail/messages") sent.push(pathname);
  });
  await page.goto(`/crm/${org.slug}/tab/Leads/${lead}`);
  const widget = page.frameLocator("iframe[title^='Letter']").frameLocator("iframe");
  const out = widget.locator("#out");
  const write = () => widget.getByRole("button", { name: "Write" }).click();
  const letter = page.getByRole("dialog");

  // Every organization starts closed; the person hears why, and no window opens.
  await write();
  await expect(out).toContainText("CrmError: Sending email is switched off.");
  await expect(letter).toHaveCount(0);
  await openMailSending(page, org.slug);
  await write();
  await expect(out).toContainText("CrmError: No mail account is connected.");

  await markOrganizationAddressVerified(org.slug, "sender@example.test");
  await write();
  await expect(out).toHaveText("opened");
  await expect(letter).toContainText("firm@example.test");
  await expect(letter).not.toContainText("own@example.test");
  await expect(letter.getByLabel("Subject")).toHaveValue("Şartname");
  await expect(letter).toContainText("Şartname.txt");
  // What the widget wrote is text, not markup.
  await expect(letter.locator("[contenteditable=true]")).toContainText("Dear <b>reader</b>,");
  await page.waitForTimeout(1_000);
  expect(sent).toEqual([]);
  // The count sees a message that is sent: here by the person, and it goes nowhere.
  await page.route("**/crm/v2.2/mail/messages", (route) =>
    route.fulfill({ status: 400, json: { code: "INVALID_DATA", message: "", status: "error" } }),
  );
  await letter.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => sent).toHaveLength(1);
  ignoreFailedResponses(pageErrors, [400]);
});
