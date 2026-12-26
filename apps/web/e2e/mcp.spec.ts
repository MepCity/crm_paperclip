import { createHash, randomBytes } from "node:crypto";
import mcp from "../messages/en/mcp.json" with { type: "json" };
import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a client is shown how to connect, asks for consent, reads and is withdrawn", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}`);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "MCP", exact: true }).click();
  await expect(page.getByRole("heading", { name: "MCP Servers" })).toBeVisible();
  await expect(page.getByText("Not available yet")).toHaveCount(0);
  await expectNoA11yViolations(page, { include: ["section[aria-labelledby=mcp-title]"] });
  await page.getByRole("button", { name: "View Details: crm-data-insights" }).click();
  const panel = page.getByRole("dialog", { name: "crm-data-insights" });
  const address = await panel.locator("code").first().innerText();
  expect(address).toBe(`${baseURL}/mcp/${org.slug}/crm-data-insights`);
  await expect(panel.getByText("getRelatedRecords", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });

  // The client: it finds the sign-in from the refusal and introduces itself.
  const send = (url: string, token: string, name: string, input: object) =>
    page.request.post(url, {
      headers: {
        Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      data: {
        ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
        params: { name, arguments: input },
      },
    });
  const ask = (token = "") => send(address, token, "getModules", {});
  const refused = await ask();
  expect(refused.status()).toBe(401);
  expect(refused.headers()["www-authenticate"]).toContain("resource_metadata=");
  // A page of this server stands in for the page a client opens after the sign-in.
  const back = `${baseURL}/api/health`;
  const client = await (
    await page.request.post("/api/oauth/register", {
      data: { client_name: "Test client", redirect_uris: [back] },
    })
  ).json();
  const connect = async (resource: string): Promise<string> => {
    const verifier = randomBytes(32).toString("base64url");
    const consent = `/oauth/authorize?${new URLSearchParams({
      ...{ client_id: client.client_id, redirect_uri: back, response_type: "code", state: "s" },
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      ...{ code_challenge_method: "S256", resource },
    })}`;
    await page.goto(consent);
    await expect(page.getByText(/^Test client wants to connect/)).toContainText(org.name);
    await expect(page.getByText(/could not be verified/)).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole("button", { name: "Allow" }).click();
    await page.waitForURL(/\/api\/health\?code=/);
    const answer = new URL(page.url()).searchParams;
    expect(answer.get("state")).toBe("s");
    const tokens = await (
      await page.request.post("/api/oauth/token", {
        form: {
          ...{ grant_type: "authorization_code", code: answer.get("code") ?? "" },
          ...{ client_id: client.client_id, redirect_uri: back, code_verifier: verifier },
        },
      })
    ).json();
    return tokens.access_token;
  };
  const operations = address.replace("crm-data-insights", "crm-data-operations");
  const changed = await send(operations, await connect(operations), "createRecords", {
    ...{ module: "Leads", request_key: "first-call-of-the-test" },
    records: [{ Last_Name: "Through MCP", Company: "Example" }, { Company: "Example" }],
  });
  const rows = await changed.text();
  expect(rows).toContain("created");
  expect(rows).toContain("This field is required.");
  await page.goto(`/crm/${org.slug}/settings/personal-settings`);
  await page.getByRole("button", { name: "Withdraw the access of Test client" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Withdraw", exact: true })
    .click();
  await expect(page.getByText("No application is connected.")).toBeVisible();

  const token = await connect(address);
  const read = await ask(token);
  expect(read.status()).toBe(200);
  expect(await read.text()).toContain("Leads");

  await page.goto(`/crm/${org.slug}/settings/personal-settings`);
  await page.getByRole("button", { name: "Withdraw the access of Test client" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Withdraw", exact: true })
    .click();
  await expect(page.getByText("No application is connected.")).toBeVisible();
  expect((await ask(token)).status()).toBe(401);

  await page.goto(`/crm/${org.slug}/settings/mcp`);
  await expect(page.getByRole("heading", { name: mcp.title })).toBeVisible();
});
