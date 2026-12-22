import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import type { RecordHistoryEvent } from "@crm/core/records";
import { expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { getModuleScreens } from "@/modules/registry";
import { historyEventToTimeline } from "./record-timeline-history";

const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const title = (
  dataType: string,
  oldDisplay: string | null,
  newDisplay: string | null,
  extra: object = {},
) =>
  historyEventToTimeline(
    {
      id: "1",
      kind: "fields_updated",
      occurredAt: "2026-10-14T12:00:00Z",
      subject: { module: "Deals", recordId: "1" },
      actor: { id: "u", name: "User" },
      changes: [
        {
          apiName: "X",
          label: "X",
          dataType,
          old: null,
          new: null,
          oldDisplay,
          newDisplay,
          ...extra,
        },
      ],
    } as unknown as RecordHistoryEvent,
    format,
  ).title;

it("shows changed numbers and dates in the organization format", () => {
  expect(title("currency", "1234.55", "2500")).toBe("X changed from TL 1.234,55 to TL 2.500,00");
  expect(title("double", null, "12.5")).toBe("X changed from — to 12,5");
  expect(title("double", "5", "12.5", { percent: true })).toBe("X changed from 5% to 12,5%");
  expect(title("date", "2026-12-31", null)).toBe("X changed from 31.12.2026 to —");
  expect(title("datetime", null, "2026-12-22T21:30:00.000Z")).toBe(
    "X changed from — to 23.12.2026 12:30 AM",
  );
  expect(title("boolean", "false", "true")).toBe("X changed from No to Yes");
  expect(title("text", "1234.55", "2026-12-31")).toBe("X changed from 1234.55 to 2026-12-31");
});

it("names a deleted or restored record by its singular label in every module", () => {
  const event = (module: string, kind: string) =>
    historyEventToTimeline(
      {
        id: "1",
        kind,
        occurredAt: "2026-10-14T12:00:00Z",
        subject: { module, recordId: "1" },
        actor: { id: "u", name: "User" },
        changes: [],
      } as unknown as RecordHistoryEvent,
      format,
    ).title;
  for (const { apiName, singularLabel } of getModuleScreens()) {
    expect(event(apiName, "record_deleted")).toBe(`${singularLabel} deleted`);
    expect(event(apiName, "record_restored")).toBe(`${singularLabel} restored`);
  }
});

it("writes history titles in Turkish with the Turkish translator", () => {
  const event = {
    id: "1",
    kind: "record_created",
    occurredAt: "2026-10-14T12:00:00Z",
    subject: { module: "Deals", recordId: "1" },
    actor: { id: "u", name: "User" },
    changes: [],
  } as unknown as RecordHistoryEvent;
  expect(historyEventToTimeline(event, format, translator("tr")).title).toBe(
    "Satış Fırsatı oluşturuldu",
  );
});
