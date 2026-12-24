import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RecordLockedForApprovalError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { expect, test } from "vitest";
import { UnexpectedApiError } from "@/lib/api/wire/errors";
import {
  FORM_SAVE_GENERIC_ERROR_MESSAGE,
  formSaveBannerMessage,
  formSaveFieldErrors,
} from "./form-save-error";

test("formSaveFieldErrors maps validation errors", () => {
  expect(
    formSaveFieldErrors(
      new ValidationError({ Company: ["Required."], Last_Name: ["Also required."] }),
    ),
  ).toEqual({ Company: "Required.", Last_Name: "Also required." });
});

test("formSaveFieldErrors maps conflict errors that carry fieldErrors", () => {
  expect(
    formSaveFieldErrors(
      Object.assign(new ConflictError("Duplicate."), {
        fieldErrors: { Email: ["Taken.", "Invalid."] },
      }),
    ),
  ).toEqual({ Email: "Taken. Invalid." });
  expect(formSaveBannerMessage(new ConflictError("Duplicate lead."))).toBe("Duplicate lead.");
  expect(
    formSaveBannerMessage(
      Object.assign(new ConflictError("Duplicate."), {
        fieldErrors: { Email: ["Taken."] },
      }),
    ),
  ).toBeNull();
});

test("formSaveBannerMessage returns app messages and generic text for unknown failures", () => {
  expect(formSaveBannerMessage(new ConflictError("Duplicate lead."))).toBe("Duplicate lead.");
  expect(formSaveBannerMessage(new ForbiddenError("Denied."))).toBe("Denied.");
  expect(formSaveBannerMessage(new NotFoundError("Missing."))).toBe("Missing.");
  expect(
    formSaveBannerMessage(
      new RecordLockedForApprovalError("This record is locked while an approval is pending."),
    ),
  ).toBe("This record is locked while an approval is pending.");
  expect(formSaveBannerMessage(new ValidationError({ Email: ["Taken."] }))).toBeNull();
  // One that is about no field on the form, such as a field the person may not see.
  expect(formSaveBannerMessage(new ValidationError({}, "Ask for help."))).toBe("Ask for help.");
  expect(formSaveFieldErrors(new ValidationError({}, "Ask for help."))).toBeNull();
  expect(formSaveBannerMessage(new UnauthenticatedError())).toBeNull();
  expect(formSaveBannerMessage(new UnauthenticatedError(), "Session ended.")).toBe(
    "Session ended.",
  );
  expect(formSaveBannerMessage(new UnexpectedApiError(502))).toBe(FORM_SAVE_GENERIC_ERROR_MESSAGE);
  expect(formSaveBannerMessage(new TypeError("Failed to fetch"))).toBe(
    FORM_SAVE_GENERIC_ERROR_MESSAGE,
  );
});
