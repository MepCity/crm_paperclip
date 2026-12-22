import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../../errors";
import type { RecordInput } from "../contract";
import { createFixtureRecordService } from "./index";

function makeService() {
  return createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "required-test",
    orgName: "Required Test Org",
    userId: "required-test-user",
    role: "admin",
  });
}

async function refusedFields(write: Promise<unknown>): Promise<string[]> {
  const error = await write.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return Object.keys((error as ValidationError).fieldErrors);
}

/** Fields the module definition requires on every record; the server owns the rule, not a form. */
const LAYOUT_REQUIRED: Record<string, readonly string[]> = {
  Campaigns: ["Campaign_Name", "Type"],
  Solutions: ["Solution_Title", "Question", "Answer"],
  Quotes: ["Subject", "Account_Name", "Quoted_Items"],
  Invoices: ["Subject", "Account_Name", "Invoiced_Items"],
};

describe("required fields are enforced on every write path", () => {
  it.each(Object.entries(LAYOUT_REQUIRED))(
    "%s refuses a create without them",
    async (module, names) => {
      const service = makeService();
      const metadata = await service.getModule(module);
      const required = metadata.fields
        .filter((f) => f.required && !f.readOnly)
        .map((f) => f.apiName);
      expect(required).toEqual(expect.arrayContaining([...names]));
      expect(await refusedFields(service.create(module, {}))).toEqual(
        expect.arrayContaining([...names]),
      );
    },
  );

  it("refuses blanking a required field by inline edit or mass update", async () => {
    const service = makeService();
    const solution = await service.create("Solutions", {
      Solution_Title: "Reset",
      Question: "How?",
      Answer: "Like this.",
    });
    for (const blank of ["", "  ", null]) {
      for (const field of ["Question", "Answer"]) {
        const input: RecordInput = { [field]: blank };
        expect(await refusedFields(service.update("Solutions", solution.id, input))).toEqual([
          field,
        ]);
      }
    }
    const campaign = await service.create("Campaigns", { Campaign_Name: "Fair", Type: "Email" });
    expect(
      await refusedFields(service.massUpdate("Campaigns", [campaign.id], { Type: null })),
    ).toEqual(["Type"]);
    expect((await service.get("Campaigns", campaign.id)).fields.Type).toBe("Email");
  });
});
