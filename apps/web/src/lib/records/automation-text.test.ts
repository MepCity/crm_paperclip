import type { FieldValue } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { automationFieldText } from "./automation-text";

const text = (language: "en" | "tr", dataType: string, value: FieldValue) =>
  automationFieldText({ dataType } as never, value, translator(language), {
    ...DEFAULT_FORMAT,
    timeZone: "Europe/Istanbul",
  });

describe("what Reminder and Repeat say on a record", () => {
  it.each([
    ["RRULE", { RRULE: "FREQ=DAILY;INTERVAL=1" }, "Every day", "Her gün"],
    [
      "RRULE",
      { RRULE: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=4", series: "s" },
      "Every 2 weeks, Monday, Thursday, 4 times",
      "2 haftada bir, Pazartesi, Perşembe, 4 kez",
    ],
    [
      "RRULE",
      { RRULE: "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1" },
      "Every month, on the last day of the month",
      "Her ay, ayın son günü",
    ],
    [
      "ALARM",
      { ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D" },
      "1 day before, 09:00 · Email",
      "1 gün önce, 09:00 · E-posta",
    ],
    [
      "multireminder",
      [{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT15M" }],
      "15 minutes before · Pop-up",
      "15 dakika önce · Açılır bildirim",
    ],
  ])("%s %j", (type, value, en, tr) => {
    expect(text("en", type, value as FieldValue)).toBe(en);
    expect(text("tr", type, value as FieldValue)).toBe(tr);
  });
  it("shows nothing for an empty or foreign value and leaves other fields alone", () => {
    expect(text("en", "RRULE", null)).toBeNull();
    expect(text("en", "multireminder", [{ example: "synthetic" }])).toBeNull();
    expect(text("en", "text", "x")).toBeUndefined();
  });
});
