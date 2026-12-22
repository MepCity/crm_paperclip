import { NotFoundError, RecordLockedForApprovalError } from "@crm/core/errors";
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
