import { REFUSAL_TEXTS, refusal } from "@crm/core/customization";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  RecordLockedError,
  RecordLockedForApprovalError,
  ValidationError,
} from "@crm/core/errors";
import { computeLineItemTotals } from "@crm/core/records/line-items";
import { describe, expect, it } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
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

  it("names the reason of the compliance settings, not that of an approval", () => {
    const tr = errorLocalizer("tr");
    const stopped = (key: string) =>
      encodeError(new RecordLockedError(errorText(key, "English")), tr).body.message;
    expect(stopped("processingStopped")).toBe(
      "Bu kayıt, uyumluluk ayarları gereği işlenmeye kapalı.",
    );
    expect(stopped("callStopped")).toBe(
      "Uyumluluk ayarları bu kişiyle arama yapılmasına izin vermiyor.",
    );
    const mail = new ValidationError({ to: [errorText("mailStopped", "English")] });
    expect(encodeError(mail, tr).body).toMatchObject({
      details: {
        fields: { to: ["Uyumluluk ayarları bu kişiye e-posta gönderilmesine izin vermiyor."] },
      },
    });
  });

  it("names a missing required field in Turkish, from record and line item checks alike", () => {
    let refused: unknown;
    try {
      computeLineItemTotals([{ Product_Name: null, Quantity: 1, List_Price: 1 }]);
    } catch (error) {
      refused = error;
    }
    const { body } = encodeError(refused, errorLocalizer("tr"));
    const details = body.details as { fields: Record<string, string[]> };
    expect(details.fields["Quoted_Items[0].Product_Name"]).toEqual(["Bu alan zorunludur."]);
    expect(encodeError(refused, errorLocalizer("en")).body.details).toMatchObject({
      fields: { "Quoted_Items[0].Product_Name": ["This field is required."] },
    });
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

  it("says why a definition was refused, and keeps the exact reason for API callers", () => {
    const error = refusal("Choice", "Records still use it.", "optionInUse", { option: "Kuzey" });
    expect(encodeError(error).body).toMatchObject({
      message: 'Records still use the option "Kuzey".',
      details: { fields: { Choice: ["Records still use it."] } },
    });
    expect(encodeError(error, errorLocalizer("tr")).body.message).toBe(
      'Kayıtlar hâlâ "Kuzey" seçeneğini kullanıyor.',
    );
    // The catalog names the policy or setting in the reader's language; the API text has it filled in.
    const { fieldRenamePolicy: _policy, fieldRenameSetting: _setting, ...same } = REFUSAL_TEXTS;
    expect(english.serverErrors.messages).toMatchObject(same);
    expect(Object.keys(turkish.serverErrors.messages)).toEqual(
      expect.arrayContaining(Object.keys(REFUSAL_TEXTS)),
    );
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

  it("writes days the way Turkish does", () => {
    const text = 'This task waits for "Survey" and can start on 2027-01-22 at the earliest.';
    const error = new ValidationError({
      Due_Date: [errorText("taskTooEarly", text, { task: "Survey", date: "2027-01-22" })],
    });
    expect(encodeError(error, errorLocalizer("tr")).body.details.fields).toEqual({
      Due_Date: ["Önce “Survey” bitmeli. En erken başlangıç: 22.01.2027."],
    });
  });
});
