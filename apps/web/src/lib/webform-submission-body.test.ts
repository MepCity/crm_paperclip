import { describe, expect, it } from "vitest";
import { submittedJsonFields } from "./webform-submission-body";

describe("submittedJsonFields", () => {
  it("takes one JSON object as the submitted fields", () => {
    expect(submittedJsonFields('{"Last_Name":"Doe"}')).toEqual({ Last_Name: "Doe" });
    expect(submittedJsonFields("{}")).toEqual({});
  });

  it("refuses any other JSON value and text that is not JSON", () => {
    for (const body of ["null", "[]", '[{"Last_Name":"Doe"}]', "1", '"text"', "true", "{", ""])
      expect(submittedJsonFields(body)).toBeUndefined();
  });
});
