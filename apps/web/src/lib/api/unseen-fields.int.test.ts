import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import type { CustomizationCommand } from "@crm/core/customization";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import type { AppError } from "@crm/core/errors";
import type { RecordInput } from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "@/app/crm/v2.2/[module]/route";
import { getCustomizationService } from "@/lib/customization";
import { getRecordService } from "@/lib/records";
import { localizedErrorMessage } from "./error-language";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Member = Awaited<ReturnType<typeof addAccessTestMember>>;

/** An account needs a grade, and a rule looks at the phone number of a lead; the person sees neither. */
describe("a rule about a field that is hidden from the person", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let person: Member;
  const records = () => getRecordService(person.ctx);
  const refusal = async (work: Promise<unknown>) =>
    (await work.then(
      () => Promise.reject(new Error("not refused")),
      (error: unknown) => error,
    )) as AppError & { fieldErrors: object };

  beforeAll(async () => {
    org = await createTestOrganization();
    const required = { ...fieldBase, massUpdate: false, required: true };
    await addTestFields(org.ctx, "Accounts", [
      { ...required, apiName: "Secret_Grade", label: "Secret", dataType: "text", maxLength: 20 },
      { ...required, apiName: "Open_Grade", label: "Open", dataType: "text", maxLength: 20 },
    ]);
    const service = getCustomizationService(org.ctx);
    const save = async (command: CustomizationCommand) => {
      const expectedRevision = fixtureCustomizationPort().revision(org.ctx.orgId, "Leads");
      await service.execute("Leads", { expectedRevision, command }, [command.type]);
    };
    await save({
      type: "validationRule.save",
      rule: {
        field: "field:Phone",
        criteria: { field: "field:City", comparator: "equal", value: "Kapalı" },
        ...{ message: "Bu şehir kapalı", executesOn: "create_edit", active: true },
      },
    } as CustomizationCommand);
    const standard = (await listProfiles(org.ctx)).find((row) => row.kind === "standard");
    const profile = await cloneProfile(org.ctx, {
      ...{ sourceProfileId: standard?.id as string, name: "Narrow" },
    });
    for (const [module, field] of [
      ["Accounts", "Secret_Grade"],
      ["Leads", "Phone"],
    ] as const)
      await putFieldPermissions(org.ctx, {
        ...{ profileId: profile.id, module, fields: [{ field, access: "hidden" }] },
      });
    person = await addAccessTestMember(org.ctx, { profile: profile.id });
  });

  it("is not named by the API, which says that such a field is empty", async () => {
    const send = async (as: { headers: Headers }, input: RecordInput) => {
      const headers = new Headers(as.headers);
      headers.set("Origin", origin);
      headers.set("X-CRM-ORG", org.org.slug);
      headers.set("Content-Type", "application/json");
      const response = await POST(
        new Request(new URL("/crm/v2.2/Accounts", origin), {
          ...{ method: "POST", headers, body: JSON.stringify({ data: [input] }) },
        }),
        { params: Promise.resolve({ module: "Accounts" }) },
      );
      return { status: response.status, body: await response.json() };
    };
    const { status, body } = await send(person, { Account_Name: "A", Open_Grade: "1" });
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: "MANDATORY_NOT_FOUND", details: { fields: {} } });
    expect(body.message).toContain("required field that you may not see");
    expect(JSON.stringify(body)).not.toContain("Secret");
    // What the person can fill in themselves is named as before.
    const both = await send(person, { Account_Name: "A" });
    expect(Object.keys(both.body.details.fields)).toEqual(["Open_Grade"]);
    expect(both.body.message).toContain("may not see");
  });

  it("is named to whoever sees it", async () => {
    const error = await refusal(
      getRecordService(org.ctx).create("Accounts", { Account_Name: "A", Open_Grade: "1" }),
    );
    expect(Object.keys(error.fieldErrors)).toEqual(["Secret_Grade"]);
    expect(error.message).toBe("Check the highlighted fields.");
  });

  it("is not named by a validation rule or a conversion", async () => {
    const lead = { Last_Name: "A", Company: "B" };
    const { id } = await records().create("Leads", lead);
    // The words of a rule are written for the person.
    const rule = await refusal(records().create("Leads", { ...lead, City: "Kapalı" }));
    expect(rule).toMatchObject({ reason: "rule", fieldErrors: {}, message: "Bu şehir kapalı" });
    const conversion = await refusal(
      records().convertLead(id, {
        account: { create: { Account_Name: "B", Open_Grade: "1" } },
        contact: { create: {} },
      }) as Promise<unknown>,
    );
    expect(conversion).toMatchObject({ reason: "mandatory", fieldErrors: {} });
    expect(localizedErrorMessage(conversion, "tr")).toBe(
      "Görme yetkiniz olmayan zorunlu bir alan boş. CRM'i yöneten birinden yardım isteyin.",
    );
  });
});
