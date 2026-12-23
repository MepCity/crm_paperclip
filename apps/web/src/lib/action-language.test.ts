import {
  errorText,
  NotFoundError,
  RecordLockedForApprovalError,
  ValidationError,
} from "@crm/core/errors";
import { expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ language: "tr" as "en" | "tr" | null }));
vi.mock("@/i18n/request", () => ({
  requestLanguage: async () => {
    if (!session.language) throw new Error("no request");
    return session.language;
  },
}));

import { actionErrorState } from "./action-language";

test("server-action errors use the signed-in user's language", async () => {
  session.language = "tr";
  expect(await actionErrorState(new RecordLockedForApprovalError())).toEqual({
    status: "error",
    message: "Onay beklenirken bu kayıt kilitlidir.",
  });
});

test("an unreadable language keeps the English message", async () => {
  session.language = null;
  expect(await actionErrorState(new NotFoundError("Record not found."))).toEqual({
    status: "error",
    message: "Record not found.",
  });
});

test("translated field errors are plain objects, the only kind an action can return", async () => {
  session.language = "tr";
  const state = await actionErrorState(
    new ValidationError({ name: [errorText("moduleNameMissing", "Enter a name.")] }),
  );
  expect(state).toMatchObject({ status: "error", fieldErrors: { name: ["Bir ad girin."] } });
  if (state.status !== "error") throw new Error("Expected an error");
  expect(Object.getPrototypeOf(state.fieldErrors)).toBe(Object.prototype);
});
