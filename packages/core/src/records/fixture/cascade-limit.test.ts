import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { ValidationError } from "../../errors";
import { createFixtureRecordService } from ".";

vi.mock("../delete-cascade", async (original) => ({
  ...(await original<typeof import("../delete-cascade")>()),
  CASCADE_LIMIT: 2,
}));

it("refuses a delete that would take too many related records before anything changes", async () => {
  const service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "test",
    orgName: "Test",
    userId: "admin",
    role: "admin",
  });
  const account = await service.create("Accounts", { Account_Name: "Large" });
  const Account_Name = { module: "Accounts", id: account.id };
  const contacts = [];
  for (const Last_Name of ["One", "Two", "Three"])
    contacts.push(await service.create("Contacts", { Last_Name, Account_Name }));
  const refused = service.delete("Accounts", [account.id]);
  await expect(refused).rejects.toBeInstanceOf(ValidationError);
  await expect(refused).rejects.toMatchObject({ reason: "limit" });
  expect((await service.previewDelete("Accounts", [account.id])).refusal).toMatchObject({
    key: "cascadeLimit",
    values: { count: "3", limit: "2" },
  });
  for (const contact of contacts)
    expect((await service.get("Contacts", contact.id)).id).toBe(contact.id);

  await service.delete("Contacts", [contacts[0]?.id ?? ""]);
  await service.delete("Accounts", [account.id]);
  expect((await service.recycleBin.list()).total).toBe(2);
});
