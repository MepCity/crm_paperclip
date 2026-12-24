import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { expect, it } from "vitest";
import { getDb } from "../database";
import {
  deleteMailSignature,
  getMailFont,
  listMailSignatures,
  saveMailFont,
  saveMailSignature,
} from "./signatures";

async function user() {
  const [row] = await getDb()
    .insert(schema.users)
    .values({ name: "Ada", email: `${randomUUID()}@example.test` })
    .returning();
  if (!row) throw new Error("No user");
  return row.id;
}

it("keeps signatures per person with one default, and cleans their markup", async () => {
  const [ada, bob] = [await user(), await user()];
  await saveMailSignature(ada, {
    name: " Work ",
    bodyHtml: '<b onclick="x()">Ada</b><script>x()</script>',
    isDefault: true,
  });
  await saveMailSignature(ada, { name: "Short", bodyHtml: "A.", isDefault: true });
  const [work, short] = await listMailSignatures(ada);
  expect(work).toMatchObject({ name: "Work", bodyHtml: "<b>Ada</b>", isDefault: false });
  expect(short).toMatchObject({ name: "Short", isDefault: true });
  expect(await listMailSignatures(bob)).toEqual([]);

  await saveMailSignature(ada, { ...work, name: "Office", bodyHtml: "Ada L.", isDefault: true });
  expect(await listMailSignatures(ada)).toMatchObject([
    { id: work?.id, name: "Office", isDefault: true },
    { id: short?.id, isDefault: false },
  ]);
  await expect(
    saveMailSignature(ada, { name: "OFFICE", bodyHtml: "x", isDefault: false }),
  ).rejects.toMatchObject({ fieldErrors: { name: [expect.stringContaining("already")] } });
  await expect(
    saveMailSignature(ada, { name: "", bodyHtml: "<br>&nbsp;", isDefault: false }),
  ).rejects.toMatchObject({
    fieldErrors: { name: [expect.anything()], bodyHtml: [expect.anything()] },
  });
  await expect(
    saveMailSignature(bob, { ...work, name: "Stolen", bodyHtml: "x", isDefault: false }),
  ).rejects.toMatchObject({ code: "not_found" });

  await deleteMailSignature(ada, work?.id ?? "");
  expect(await listMailSignatures(ada)).toHaveLength(1);
});

it("keeps both of two signatures saved at the same moment", async () => {
  const ada = await user();
  await Promise.all(
    ["One", "Two"].map((name) => saveMailSignature(ada, { name, bodyHtml: name, isDefault: true })),
  );
  const list = await listMailSignatures(ada);
  expect(list).toHaveLength(2);
  expect(list.filter((signature) => signature.isDefault)).toHaveLength(1);
});

it("keeps the font of new e-mails, and takes only offered ones", async () => {
  const id = await user();
  expect(await getMailFont(id)).toEqual({ family: "Verdana", size: 10 });
  await saveMailFont(id, { family: "Georgia", size: 14 });
  expect(await getMailFont(id)).toEqual({ family: "Georgia", size: 14 });
  await expect(saveMailFont(id, { family: "x" as never, size: 14 })).rejects.toThrow();
});
