import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ignoredKeys, onlyKeys } from "./only-keys";
import { parseBody } from "./wire/chat";

const post = (body: unknown) =>
  new Request("http://test", { method: "POST", body: JSON.stringify(body) });

describe("input that nothing would read", () => {
  it("is refused by name", () => {
    expect(onlyKeys({ name: "A" }, ["name", "color"])).toEqual({ name: "A" });
    expect(() => onlyKeys({ name: "A", nmae: "B", x: 1 }, ["name"])).toThrow(
      expect.objectContaining({
        messageKey: "unknownInput",
        messageValues: { fields: "nmae, x" },
        fieldErrors: { nmae: ["Unknown field."], x: ["Unknown field."] },
      }),
    );
  });

  it("is found at any depth, but not in free values or added defaults", () => {
    const schema = z.object({
      steps: z.array(z.object({ name: z.string(), days: z.number().default(1) })),
      values: z.record(z.string(), z.json()),
    });
    const sent = { steps: [{ name: "a" }, { name: "b", day: 2 }], values: { any: { thing: 1 } } };
    expect(ignoredKeys(sent, schema.parse(sent))).toEqual(["steps.1.day"]);
  });

  it("stops a body that its schema would silently shorten", async () => {
    const schema = z.object({ name: z.string().optional() });
    await expect(parseBody(post({ name: "A" }), schema)).resolves.toEqual({ name: "A" });
    await expect(parseBody(post({ nmae: "A" }), schema)).rejects.toMatchObject({
      messageKey: "unknownInput",
    });
  });
});
