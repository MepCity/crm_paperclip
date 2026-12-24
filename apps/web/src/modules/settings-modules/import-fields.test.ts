import { afterEach, expect, it, vi } from "vitest";
import { createImportFields } from "./import-fields";

afterEach(() => vi.unstubAllGlobals());

it("creates each field with its type, shown on the layout, on the revision before it", async () => {
  const sent: { expectedRevision: string; command: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method !== "POST")
        return Response.json({ fields: [{ api_name: "Butce" }], revision: "r0" });
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ revision: `r${sent.length}` });
    }),
  );
  const made = await createImportFields("org", "Leads", [
    { label: " Bütçe ", type: "currency" },
    { label: "Ziyaret", type: "date" },
  ]);
  expect(made.map((field) => field.label)).toEqual(["Bütçe", "Ziyaret"]);
  expect(made[0]?.apiName).not.toBe("Butce");
  expect(sent).toMatchObject([
    {
      expectedRevision: "r0",
      command: { type: "field.create", placed: true, field: { dataType: "currency" } },
    },
    { expectedRevision: "r1", command: { placed: true, field: { dataType: "date" } } },
  ]);
});

it("says why the server refused a field", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit = {}) =>
      init.method === "POST"
        ? Response.json({ message: "Çok uzun" }, { status: 400 })
        : Response.json({ fields: [], revision: "r0" }),
    ),
  );
  await expect(createImportFields("org", "Leads", [{ label: "A", type: "text" }])).rejects.toThrow(
    "Çok uzun",
  );
});
