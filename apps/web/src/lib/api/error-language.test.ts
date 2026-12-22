import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  RecordLockedForApprovalError,
  ValidationError,
} from "@crm/core/errors";
import { describe, expect, it } from "vitest";
import { errorLocalizer } from "./error-language";
import { encodeError } from "./wire/errors";

describe("server errors in the user's language", () => {
  it("keeps the English wording for English users", () => {
    const { body } = encodeError(new RecordLockedForApprovalError(), errorLocalizer("en"));
    expect(body.message).toBe("This record is locked while an approval is pending.");
    expect(encodeError(new NotFoundError("Webform not found")).body.message).toBe(
      "Webform not found",
    );
  });

  it("renders keyed messages in Turkish by key", () => {
    const tr = errorLocalizer("tr");
    expect(encodeError(new RecordLockedForApprovalError(), tr).body.message).toBe(
      "Onay beklenirken bu kayıt kilitlidir.",
    );
    expect(encodeError(new ForbiddenError(), tr).body.message).toBe("Bu işlem için yetkiniz yok.");
  });

  it("falls back to the Turkish text of the code, never to an English sentence", () => {
    const tr = errorLocalizer("tr");
    expect(encodeError(new NotFoundError("Webform not found"), tr).body.message).toBe(
      "Bulunamadı.",
    );
    expect(encodeError(new ConflictError("Duplicate."), tr).body.message).toBe(
      "Bu değer zaten kullanılıyor.",
    );
    expect(encodeError(new Error("boom"), tr).body.message).toBe("Bir sorun oluştu.");
  });

  it("localizes keyed and unkeyed field messages", () => {
    const error = new ValidationError({
      Owner: [errorText("checkFields", "Check the highlighted fields.")],
      Probability: ["Choose an integer between 0 and 100."],
    });
    expect(encodeError(error).body.details.fields).toEqual({
      Owner: ["Check the highlighted fields."],
      Probability: ["Choose an integer between 0 and 100."],
    });
    const { body } = encodeError(error, errorLocalizer("tr"));
    expect(body.message).toBe("İşaretli alanları kontrol edin.");
    expect(body.details.fields).toEqual({
      Owner: ["İşaretli alanları kontrol edin."],
      Probability: ["Bu değer geçerli değil."],
    });
  });
});
