import { createWebformService, getEligibleFieldsForModule, type WebformField } from "@crm/core";
import { mapTestFields, renameTestOption } from "@crm/core/customization/test-fields";
import { createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { GET as definition } from "@/app/api/public/webforms/[publicKey]/route";
import { GET as page } from "./route";

const REASONS = { New: ["Existing problem", "New problem"], Closed: ["Complex functionality"] };

describe("public web form with lists that follow another", () => {
  let publicKey = "";
  beforeAll(async () => {
    const { ctx } = await createTestOrganization();
    await mapTestFields(ctx, "Cases", ["Status", "Case_Reason"], REASONS);
    await mapTestFields(ctx, "Cases", ["Case_Origin", "Priority"], { Web: ["Low", "High"] });
    await renameTestOption(ctx, "Cases", "Case_Reason", "New problem", "Yepyeni");
    const service = createWebformService();
    const form = await service.createForm(ctx, { name: "Destek", module: "Cases" });
    const eligible = await getEligibleFieldsForModule(ctx, "Cases");
    const field = (fieldApiName: string, extra = {}): WebformField => ({
      fieldApiName,
      label: eligible.find(({ apiName }) => apiName === fieldApiName)?.label ?? fieldApiName,
      required: false,
      hidden: false,
      ...extra,
    });
    await service.updateDraft(ctx, form.id, {
      fields: [
        field("Subject", { required: true }),
        field("Status", { required: true }),
        field("Case_Reason"),
        field("Case_Origin", { required: true, hidden: true, defaultValue: "Web" }),
        field("Priority"),
      ],
    });
    await service.publish(ctx, form.id);
    ({ publicKey } = await service.regeneratePublicKey(ctx, form.id));
  });

  const get = async (route: typeof page, language: string) => {
    const response = await route(
      new Request(`http://127.0.0.1/f/${publicKey}`, { headers: { "accept-language": language } }),
      { params: Promise.resolve({ publicKey }) },
    );
    expect(response.status).toBe(200);
    return response;
  };

  it("names the options in Turkish and keeps the stored values and the mapping", async () => {
    const html = await (await get(page, "tr")).text();
    expect(html).toContain('<option value="Existing problem">Mevcut sorun</option>');
    // A changed name is shown as typed.
    expect(html).toContain('<option value="New problem">Yepyeni</option>');
    expect(html).toContain('<option value="Closed">Kapatıldı</option>');
    expect(html).toContain(JSON.stringify(REASONS));
    // Narrowed by a parent that is not shown, and named all the same.
    expect(html).toContain('<option value="High">Yüksek</option>');
    expect(html).not.toContain('value="Medium"');
    expect(html).not.toContain("Case_Origin");
  });

  it("names them in the definition for embedded forms too", async () => {
    const body = await (await get(definition, "tr")).json();
    const find = (name: string) =>
      body.version.fields.find((field: { fieldApiName: string }) => field.fieldApiName === name);
    expect(find("Case_Reason")).toMatchObject({
      dependsOn: { parent: "Status", values: REASONS },
      picklistOptions: expect.arrayContaining([
        { storedValue: "Existing problem", displayValue: "Mevcut sorun" },
        { storedValue: "New problem", displayValue: "Yepyeni" },
      ]),
    });
    expect(find("Case_Origin")).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("Case_Origin");
  });

  it("keeps the stored names in English", async () => {
    const html = await (await get(page, "en")).text();
    expect(html).toContain('<option value="Existing problem">Existing problem</option>');
  });
});
