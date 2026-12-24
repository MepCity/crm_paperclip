import { getDb } from "@crm/core";
import { createTestUser } from "@crm/core/testing";
import { eq, schema } from "@crm/db";
import { describe, expect, it } from "vitest";
import { STANDARD } from "@/lib/display/model";
import { loadDisplaySettings, saveDisplaySettings } from "./display";

describe("saved display settings", () => {
  it("belong to one person and hold only what differs from the standard", async () => {
    const first = (await createTestUser()).user.id;
    const second = (await createTestUser()).user.id;
    expect(await loadDisplaySettings(first)).toEqual(STANDARD);
    await saveDisplaySettings(first, { mode: "night", textSize: "large" });
    const saved = await saveDisplaySettings(first, { textSize: null, flash: true });
    expect(saved).toEqual({ ...STANDARD, mode: "night", flash: true });
    expect(await loadDisplaySettings(first)).toEqual(saved);
    expect(await loadDisplaySettings(second)).toEqual(STANDARD);
    const [row] = await getDb()
      .select({ stored: schema.users.displaySettings })
      .from(schema.users)
      .where(eq(schema.users.id, first));
    expect(row?.stored).toEqual({ mode: "night", flash: true });
  });

  it("keep both of two changes made at the same moment", async () => {
    const id = (await createTestUser()).user.id;
    await Promise.all([
      saveDisplaySettings(id, { mode: "night" }),
      saveDisplaySettings(id, { color: "teal" }),
    ]);
    expect(await loadDisplaySettings(id)).toMatchObject({ mode: "night", color: "teal" });
  });

  it("are an object in the database", async () => {
    const id = (await createTestUser()).user.id;
    await expect(
      getDb()
        .update(schema.users)
        .set({ displaySettings: [] as never })
        .where(eq(schema.users.id, id)),
    ).rejects.toThrow();
  });
});
