import { ForbiddenError } from "@crm/core/errors";
import { describe, expect, it } from "vitest";
import { ANSWER_LIMIT, answerText, changedText, refusalText } from "./tool";

describe("the answer of a tool", () => {
  it("tells the model what to do about an answer that is too long", () => {
    let refused: unknown;
    try {
      answerText({ text: "x".repeat(ANSWER_LIMIT) });
    } catch (error) {
      refused = error;
    }
    expect(refusalText(refused)).toContain("Ask for fewer fields");
  });

  it("never calls a change that is stored a failure because its answer is long", () => {
    expect(changedText({ done: 1 })).toBe('{"done":1}');
    const { done, note } = JSON.parse(changedText({ text: "x".repeat(ANSWER_LIMIT) }));
    expect([done, note]).toEqual([true, expect.stringContaining("stored")]);
  });

  it("keeps a fault of ours to itself", () => {
    expect(refusalText(new Error("password=1"))).toBeNull();
    expect(refusalText(new ForbiddenError("No."))).toBe("No.");
  });
});
