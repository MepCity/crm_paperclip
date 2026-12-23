import { expect, it } from "vitest";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { type NameCatalogue, nameKey } from "./model";
import {
  addTranslationLanguage,
  exportTranslations,
  getTranslationImport,
  getTranslationSetup,
  importTranslations,
  readNameTranslations,
  removeTranslationLanguage,
  setTranslationLanguageActive,
  setTranslationsEnabled,
  undoTranslationImport,
} from "./service";

const COLOUR = nameKey("Fields", "Leads", "Colour");
const SIZE = nameKey("Fields", "Leads", "Size");
const catalogue = async (): Promise<NameCatalogue> => ({
  names: [
    { key: COLOUR, source: "Colour" },
    { key: SIZE, source: "Size" },
  ],
  gone: () => false,
});
const load = (ctx: OrgContext, text: string, fileName = "names.txt") =>
  importTranslations(ctx, { fileName, bytes: new TextEncoder().encode(text) }, catalogue);
const line = (key: string, text: string) => `Language=tr\n${key}=${text}`;

async function setup() {
  const { ctx } = await createTestOrganization();
  await setTranslationsEnabled(ctx, true);
  await addTranslationLanguage(ctx, "tr");
  return ctx;
}

it("shows translations only while the setting and the language are on", async () => {
  const { ctx } = await createTestOrganization();
  expect(await getTranslationSetup(ctx)).toEqual({ enabled: false, languages: [], imports: [] });
  await expect(addTranslationLanguage(ctx, "tr")).rejects.toMatchObject({ code: "validation" });
  await setTranslationsEnabled(ctx, true);
  await expect(addTranslationLanguage(ctx, "de")).rejects.toMatchObject({ code: "validation" });
  await expect(load(ctx, line(COLOUR, "Renk"))).rejects.toMatchObject({ code: "not_found" });
  await addTranslationLanguage(ctx, "tr");
  await addTranslationLanguage(ctx, "tr");
  await load(ctx, line(COLOUR, "Renk"));
  const shown = { [COLOUR]: ["Colour", "Renk"] };
  expect(await readNameTranslations(ctx, "tr")).toEqual(shown);
  expect(await readNameTranslations(ctx, "en")).toBeNull();
  await setTranslationLanguageActive(ctx, "tr", false);
  expect(await readNameTranslations(ctx, "tr")).toBeNull();
  await setTranslationLanguageActive(ctx, "tr", true);
  await setTranslationsEnabled(ctx, false);
  expect(await readNameTranslations(ctx, "tr")).toBeNull();
  await setTranslationsEnabled(ctx, true);
  expect(await readNameTranslations(ctx, "tr")).toEqual(shown);
  await removeTranslationLanguage(ctx, "tr");
  await addTranslationLanguage(ctx, "tr");
  expect(await readNameTranslations(ctx, "tr")).toEqual({});
});

it("writes nothing of a file with one wrong line", async () => {
  const ctx = await setup();
  await expect(load(ctx, `${line(COLOUR, "Renk")}\nFields.Leads.None=x`)).rejects.toMatchObject({
    fieldErrors: { file: ["Line 3: there is no such name here: Fields.Leads.None"] },
  });
  await expect(load(ctx, line(COLOUR, "Renk"), "names.exe")).rejects.toMatchObject({
    code: "validation",
  });
  expect(await readNameTranslations(ctx, "tr")).toEqual({});
  expect((await getTranslationSetup(ctx)).imports).toEqual([]);
});

it("undoes an import once, and keeps what a later one changed", async () => {
  const ctx = await setup();
  await load(ctx, line(COLOUR, "Renk"));
  const [second] = await load(ctx, `${line(COLOUR, "Ton")}\n${SIZE}=Boy`);
  await load(ctx, line(SIZE, "Beden"));
  const id = second?.id ?? "";
  expect(second).toMatchObject({ added: 1, updated: 1, skipped: 0, undoneAt: null });
  expect(await getTranslationImport(ctx, id)).toEqual({
    added: [{ key: SIZE, text: "Boy" }],
    updated: [{ key: COLOUR, before: "Renk", text: "Ton" }],
    removed: [],
    gone: [],
  });
  const undone = await Promise.allSettled([
    undoTranslationImport(ctx, id),
    undoTranslationImport(ctx, id),
  ]);
  expect(undone.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(undone.find((one) => one.status === "fulfilled")).toMatchObject({
    value: { restored: 1, kept: 1 },
  });
  expect(await readNameTranslations(ctx, "tr")).toEqual({
    [COLOUR]: ["Colour", "Renk"],
    [SIZE]: ["Size", "Beden"],
  });
  const { imports } = await getTranslationSetup(ctx);
  expect(imports).toHaveLength(3);
  expect(imports.find((one) => one.id === id)?.undoneBy).toBe(ctx.userId);
});

it("loses no translation when two files arrive together", async () => {
  const ctx = await setup();
  await Promise.all([load(ctx, line(COLOUR, "Renk")), load(ctx, line(SIZE, "Boy"))]);
  expect(Object.keys((await readNameTranslations(ctx, "tr")) ?? {}).sort()).toEqual([COLOUR, SIZE]);
});

it("exports one language as text and all of them as an archive that can be imported", async () => {
  const ctx = await setup();
  await addTranslationLanguage(ctx, "en");
  await load(ctx, line(COLOUR, "Renk"));
  const one = await exportTranslations(ctx, { language: "tr", scope: "translated" }, catalogue);
  expect(one).toMatchObject({ fileName: "translations_tr.txt" });
  expect(one.content).toBe(`\ufeffLanguage=tr\r\n${COLOUR}=Renk\r\n`);
  const all = await exportTranslations(ctx, { language: "all", scope: "both" }, catalogue);
  expect(all.fileName).toBe("translations.zip");
  const done = await importTranslations(
    ctx,
    { fileName: all.fileName, bytes: all.content as Uint8Array },
    catalogue,
  );
  expect(done.map((one) => [one.language, one.added, one.skipped]).sort()).toEqual([
    ["en", 0, 2],
    ["tr", 0, 2],
  ]);
});

it("is for administrators, and apart for each organization", async () => {
  const ctx = await setup();
  await load(ctx, line(COLOUR, "Renk"));
  const id = (await getTranslationSetup(ctx)).imports[0]?.id ?? "";
  const { ctx: member } = await addAccessTestMember(ctx, { role: "Manager" });
  const attempts = [
    getTranslationSetup(member),
    setTranslationsEnabled(member, false),
    addTranslationLanguage(member, "en"),
    setTranslationLanguageActive(member, "tr", false),
    removeTranslationLanguage(member, "tr"),
    exportTranslations(member, { language: "tr", scope: "both" }, catalogue),
    load(member, line(COLOUR, "x")),
    getTranslationImport(member, id),
    undoTranslationImport(member, id),
  ];
  for (const result of await Promise.allSettled(attempts))
    expect(result).toMatchObject({ status: "rejected", reason: { code: "permission_denied" } });
  expect(await readNameTranslations(member, "tr")).toEqual({ [COLOUR]: ["Colour", "Renk"] });

  const other = await setup();
  expect(await readNameTranslations(other, "tr")).toEqual({});
  await expect(undoTranslationImport(other, id)).rejects.toMatchObject({ code: "not_found" });
});

it("reads an unchanged language once, and a changed one again", async () => {
  const ctx = await setup();
  await load(ctx, line(COLOUR, "Renk"));
  const first = await readNameTranslations(ctx, "tr");
  expect(await readNameTranslations(ctx, "tr")).toBe(first);
  await load(ctx, line(COLOUR, "Boya"));
  expect(await readNameTranslations(ctx, "tr")).toEqual({ [COLOUR]: ["Colour", "Boya"] });
});
