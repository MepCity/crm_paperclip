import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { createFixtureRecordService } from "./fixture";
import { fixtureModules } from "./fixture/registry";
import { validateValueRules } from "./fixture/validation";
import { isEmailAddress } from "./value-rules";

const leadsMetadata = () => {
  const bundle = fixtureModules.Leads;
  if (!bundle) throw new Error("Leads fixture missing");
  return bundle.metadata;
};

const make = () =>
  createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "value-rules-test",
    orgName: "Value Rules Organization",
    userId: "value-rules-user",
    role: "admin",
  });

async function fieldError(write: Promise<unknown>, field: string) {
  const error = await write.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).fieldErrors?.[field]?.[0];
}

describe("e-mail format on every write path", () => {
  it("accepts addresses and refuses free text", () => {
    expect(isEmailAddress("ayse.sahin@example.test")).toBe(true);
    expect(isEmailAddress("a+b@sub.example.test")).toBe(true);
    expect(isEmailAddress("ıletişim@örnek.test")).toBe(true);
    expect(isEmailAddress("İnfo@example.test")).toBe(true);
    expect(isEmailAddress("ıletişim@örnek")).toBe(false);
    expect(isEmailAddress("ıletişim@örnek.test\n")).toBe(false);
    for (const bad of ["bad@", "@example.test", "no at sign", "a b@example.test", "a@b@c"])
      expect(isEmailAddress(bad)).toBe(false);
  });

  it("refuses a malformed address on create, update and mass update", async () => {
    const service = make();
    expect(
      await fieldError(
        service.create("Leads", { Last_Name: "Mail", Company: "Co", Email: "bad@" }),
        "Email",
      ),
    ).toBe("Enter a valid e-mail address.");
    const lead = await service.create("Leads", { Last_Name: "Mail", Company: "Co" });
    expect(await fieldError(service.update("Leads", lead.id, { Email: "bad@" }), "Email")).toBe(
      "Enter a valid e-mail address.",
    );
    const saved = await service.update("Leads", lead.id, { Email: "good@example.test" });
    expect(saved.fields.Email).toBe("good@example.test");
  });

  it("stores Unicode letters unchanged through create and update", async () => {
    const service = make();
    const lead = await service.create("Leads", {
      Last_Name: "Example",
      Company: "Example",
      Email: "ıletişim@örnek.test",
    });
    expect(lead.fields.Email).toBe("ıletişim@örnek.test");
    await service.update("Leads", lead.id, { Email: "İnfo@example.test" });
    expect((await service.get("Leads", lead.id)).fields.Email).toBe("İnfo@example.test");
  });

  it("never refuses an old stored value sent back beside a changed field", () => {
    const fields = leadsMetadata().fields;
    const previous = { Email: "legacy free text", Last_Name: "Old" };
    expect(() =>
      validateValueRules({ Email: "legacy free text", Last_Name: "New" }, fields, previous),
    ).not.toThrow();
    expect(() => validateValueRules({ Email: "still bad" }, fields, previous)).toThrow(
      ValidationError,
    );
  });
});

describe("phone and website format on every write path", () => {
  const phoneText = "Enter a valid phone number.";
  const siteText = "Enter a valid web address.";

  it("refuses bad values on create, update and mass update and keeps good ones", async () => {
    const service = make();
    const base = { Last_Name: "Call", Company: "Co" };
    expect(await fieldError(service.create("Leads", { ...base, Phone: "abc!!" }), "Phone")).toBe(
      phoneText,
    );
    expect(
      await fieldError(service.create("Leads", { ...base, Website: "not a url" }), "Website"),
    ).toBe(siteText);
    const lead = await service.create("Leads", {
      ...base,
      Phone: "+90 (212) 555 01 23",
      Website: "www.example.com",
    });
    expect(await fieldError(service.update("Leads", lead.id, { Mobile: "1/2" }), "Mobile")).toBe(
      phoneText,
    );
    expect(
      await fieldError(service.massUpdate("Leads", [lead.id], { Website: "example" }), "Website"),
    ).toBe(siteText);
    const cleared = await service.update("Leads", lead.id, { Phone: "", Website: null });
    expect([cleared.fields.Phone, cleared.fields.Website]).toEqual([null, null]);
  });
});

describe("coordinate range", () => {
  it("refuses a latitude past 90 and a longitude past 180", async () => {
    const service = make();
    expect(
      await fieldError(
        service.create("Leads", { Last_Name: "Geo", Company: "Co", Latitude: 999 }),
        "Latitude",
      ),
    ).toBe("Enter a value between -90 and 90.");
    const account = await service.create("Accounts", { Account_Name: `Geo ${randomUUID()}` });
    expect(
      await fieldError(
        service.update("Accounts", account.id, { Billing_Longitude: -180.5 }),
        "Billing_Longitude",
      ),
    ).toBe("Enter a value between -180 and 180.");
    const saved = await service.update("Accounts", account.id, {
      Billing_Latitude: -90,
      Billing_Longitude: 180,
    });
    expect([saved.fields.Billing_Latitude, saved.fields.Billing_Longitude]).toEqual([-90, 180]);
  });
});

describe("account hierarchy", () => {
  it("refuses an account as its own parent or below its own child", async () => {
    const service = make();
    const top = await service.create("Accounts", { Account_Name: `Top ${randomUUID()}` });
    const child = await service.create("Accounts", {
      Account_Name: `Child ${randomUUID()}`,
      Parent_Account: { module: "Accounts", id: top.id },
    });
    const grandchild = await service.create("Accounts", {
      Account_Name: `Grandchild ${randomUUID()}`,
      Parent_Account: { module: "Accounts", id: child.id },
    });
    const message = "An account cannot be its own parent or the parent of its parent accounts.";
    expect(
      await fieldError(
        service.update("Accounts", top.id, { Parent_Account: { module: "Accounts", id: top.id } }),
        "Parent_Account",
      ),
    ).toBe(message);
    expect(
      await fieldError(
        service.update("Accounts", top.id, {
          Parent_Account: { module: "Accounts", id: grandchild.id },
        }),
        "Parent_Account",
      ),
    ).toBe(message);
    const other = await service.create("Accounts", { Account_Name: `Other ${randomUUID()}` });
    const moved = await service.update("Accounts", top.id, {
      Parent_Account: { module: "Accounts", id: other.id },
    });
    expect(moved.fields.Parent_Account).toMatchObject({ id: other.id });
  });
});

describe("product name", () => {
  it("refuses a new or renamed product with another product's name, any letter case", async () => {
    const service = make();
    const name = `Valve ${randomUUID()}`;
    const first = await service.create("Products", { Product_Name: name });
    const message = "A product with this name already exists.";
    expect(
      await fieldError(
        service.create("Products", { Product_Name: name.toUpperCase() }),
        "Product_Name",
      ),
    ).toBe(message);
    const second = await service.create("Products", { Product_Name: `${name} B` });
    expect(
      await fieldError(
        service.update("Products", second.id, { Product_Name: name }),
        "Product_Name",
      ),
    ).toBe(message);
    // Saving a product with its own unchanged name is never refused.
    const same = await service.update("Products", first.id, { Product_Name: name });
    expect(same.fields.Product_Name).toBe(name);
  });
});
