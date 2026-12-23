"use client";

import { formatDateTime } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { APPOINTMENTS } from "@crm/core/records/booking";
import type { DetailSection } from "@/components/records/detail/details-card";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";

interface Move {
  from: string;
  to: string;
  reason: string;
  note: string;
  by: string;
  at: string;
}

function RescheduleHistory({ moves }: { moves: readonly Move[] }) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = useUserNames();
  const display = useMetadataDisplayAdapter();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-md" aria-label={t("commerce.booking.history")}>
        <thead>
          <tr className="border-b border-panel-border text-left text-text-muted">
            {(
              ["historyFrom", "historyTo", "reason", "note", "historyBy", "historyAt"] as const
            ).map((key) => (
              <th key={key} className="px-2 py-2 font-semibold">
                {t(`commerce.booking.${key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {moves.map((move) => (
            <tr key={`${move.at}-${move.to}`} className="border-b border-panel-border">
              <td className="px-2 py-2">{formatDateTime(move.from, format)}</td>
              <td className="px-2 py-2">{formatDateTime(move.to, format)}</td>
              <td className="px-2 py-2">
                {display.getPicklistOptionLabel(APPOINTMENTS, "Reschedule_Reason", {
                  storedValue: move.reason,
                  displayValue: move.reason,
                })}
              </td>
              <td className="px-2 py-2">{move.note}</td>
              <td className="px-2 py-2">{names[move.by] ?? move.by}</td>
              <td className="px-2 py-2">{formatDateTime(move.at, format)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every move of an appointment, once there is one. */
export function rescheduleHistorySection(record: RecordData): DetailSection[] {
  const moves = record.fields.Reschedule_History;
  if (!Array.isArray(moves) || !moves.length) return [];
  return [
    {
      title: english.metadata.sections["Reschedule History"],
      fields: [],
      node: <RescheduleHistory moves={moves as unknown as Move[]} />,
    },
  ];
}
