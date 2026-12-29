import { createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { GET as widgetFrame } from "@/app/crm/v2.2/client_code/widgets/[widgetId]/route";
import { GET as widgetFile } from "@/app/crm/v2.2/widget_files/[key]/[...path]/route";
import { getWidgets } from "@/lib/client-code";
import { zipOf } from "../../../../packages/core/src/client-code/zip-fixture";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

it("lets a packed widget save files, in its frame and in the policy of its files", async () => {
  const { ctx, admin } = await createTestOrganization();
  const { id } = await getWidgets().create(
    ctx,
    {
      name: "Map",
      description: "",
      type: "web_tab",
      module: null,
      hosting: "internal",
      page: "/app/index.html",
      hosts: [],
    },
    zipOf({ name: "app/index.html", body: "<p>1</p>" }),
  );
  const headers = new Headers(admin.headers);
  headers.set("X-CRM-ORG", ctx.orgSlug);
  const framed = await widgetFrame(
    new Request(`${origin}/crm/v2.2/client_code/widgets/${id}`, { headers }),
    { params: Promise.resolve({ widgetId: id }) },
  );
  expect(framed.status).toBe(200);
  const { address, sandbox } = await framed.json();
  // Saving is allowed; an origin of its own, windows and the page around it stay closed.
  const rights = "allow-scripts allow-forms allow-downloads";
  expect(sandbox).toBe(rights);

  const [key = "", ...path] = String(address).split("/widget_files/")[1]?.split("/") ?? [];
  for (const [file, status] of [
    [path, 200],
    [["app", "none.html"], 404],
  ] as const) {
    const answer = await widgetFile(new Request(`${origin}${address}`), {
      params: Promise.resolve({ key, path: [...file] }),
    });
    expect(answer.status).toBe(status);
    expect(answer.headers.get("Content-Security-Policy")?.split("; ")[0]).toBe(`sandbox ${rights}`);
  }
});
