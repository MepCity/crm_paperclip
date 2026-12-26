import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import { type LayoutDefinition, schemaRevision } from "@crm/core/customization";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { expect, it, vi } from "vitest";
import { personLanguage } from "@/server/personal-settings/language";
import { getCustomizationService } from "./customization";

vi.mock("@/server/personal-settings/language", async (original) => ({
  ...(await original<typeof import("@/server/personal-settings/language")>()),
  personLanguage: vi.fn(async () => "en" as const),
}));
vi.mock("@/server/translations/shown-names", () => ({
  shownTranslations: async () => null,
}));

const moduleName = "Accounts";

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "customization-test",
    orgName: "Example",
    userId: randomUUID(),
    role: "admin",
  };
  const metadata = fixtureCustomizationPort();
  const read = () => metadata.readEffective(ctx.orgId, moduleName);
  const service = getCustomizationService(ctx);
  const save = async (layout: LayoutDefinition) =>
    service.execute(
      moduleName,
      { expectedRevision: schemaRevision(await read()), command: { type: "layout.patch", layout } },
      ["layout.patch"],
    );
  return { ctx, metadata, read, save };
}

const section = (label: string) => ({
  id: "extra-section",
  label,
  columnCount: 1,
  fields: [],
  columns: [[]],
});

it("validates both displayed section names outside a Next request", async () => {
  const { ctx, read, save } = setup();
  const layout = (await read()).layouts[0];
  if (!layout) throw new Error("Missing Accounts layout");
  const add = (label: string) =>
    save({ ...layout, sections: [...layout.sections, section(label)] });

  for (const label of ["  ACCOUNT INFORMATION  ", "  FİRMA BİLGİLERİ  "])
    await expect(add(label)).rejects.toMatchObject({
      messageKey: "sectionNameTaken",
      fieldErrors: { "extra-section": ["This section already exists. Use section."] },
    });

  await add("Additional Information");
  expect(personLanguage).toHaveBeenCalledWith(ctx.userId);
  expect((await read()).layouts[0]?.sections.at(-1)).toEqual(section("Additional Information"));
});

it("reorders a layout with existing duplicate names without revalidating those names", async () => {
  const { ctx, metadata, read, save } = setup();
  const current = await read();
  const layout = current.layouts[0];
  if (!layout) throw new Error("Missing Accounts layout");
  const legacy = [...layout.sections, section("  Firma Bilgileri  ")];
  await metadata.applyPatch(ctx.orgId, moduleName, current.revision, {
    layouts: [{ ...layout, sections: legacy }],
  });

  vi.mocked(personLanguage).mockClear();
  const reordered = legacy.toReversed().map((one) => ({ ...one, label: one.label.trim() }));
  await save({ ...layout, sections: reordered });
  expect((await read()).layouts[0]?.sections).toEqual(reordered);
  expect(personLanguage).not.toHaveBeenCalled();
});
