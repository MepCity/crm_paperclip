"use client";

import { Workflow } from "lucide-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { QueueRowData } from "./layout";
import type { QueueId } from "./queues";

const LABELS = {
  tasks: "metadata.modules.Tasks.plural",
  meetings: "metadata.modules.Meetings.plural",
  calls: "metadata.modules.Calls.plural",
  appointments: "shell.appointments",
  leads: "modules.workqueue.myLeads",
  "recent-leads": "modules.workqueue.recentLeads",
  contacts: "modules.workqueue.myContacts",
  "recent-contacts": "modules.workqueue.recentContacts",
  deals: "modules.workqueue.myDeals",
  "closing-deals": "modules.workqueue.closingDeals",
  campaigns: "modules.workqueue.myCampaigns",
} as const satisfies Record<QueueId, MessageKey>;

/** A ready-made queue in the reader's language; a queue somebody made keeps its typed name. */
export function useQueueLabel(): (row: Pick<QueueRowData, "id" | "made">) => string {
  const t = useUiTranslations();
  return ({ id, made }) => made?.name ?? (id in LABELS ? t(LABELS[id as QueueId]) : id);
}

export function QueueRow({
  label,
  module,
  count,
  selected,
  onSelect,
  buttonRef,
}: {
  label: string;
  module: string;
  /** Null when the reader may not open the queue; undefined while it is still counted. */
  count: number | null | undefined;
  selected: boolean;
  onSelect: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const t = useUiTranslations();
  return (
    <Button
      ref={selected ? buttonRef : undefined}
      variant="ghost"
      aria-label={
        count === null
          ? t("modules.workqueue.queues.uncounted", { name: label })
          : `${label} ${count ?? ""}`.trim()
      }
      aria-pressed={selected}
      onPress={onSelect}
      className="workqueue-row"
    >
      <QueueIcon module={module} />
      <span className="workqueue-label" title={label}>
        {label}
      </span>
      <span className="workqueue-count">{count === null ? "–" : (count ?? "…")}</span>
    </Button>
  );
}

const ICONS: Readonly<Record<string, readonly [typeof Workflow | typeof Icons.phone, string]>> = {
  Tasks: [Icons.checkSquare, "#ee9b9b"],
  Events: [Icons.calendar, "#c392cf"],
  Calls: [Icons.phone, "#91c9df"],
  Appointments__s: [Icons.clock, "#8dd1c1"],
  blueprint: [Workflow, "#91c9df"],
  Leads: [Icons.target, "#edc774"],
  Contacts: [Icons.bookUser, "#8dd1c1"],
  Accounts: [Icons.building, "#91c9df"],
  Deals: [Icons.wallet, "#efa3ae"],
  Campaigns: [Icons.megaphone, "#c392cf"],
  Products: [Icons.package, "#edc774"],
  Vendors: [Icons.store, "#8dd1c1"],
};

export function QueueIcon({ module }: { module: string }) {
  const [Glyph, color] = ICONS[module] ?? [Icons.file, "#c9d3e0"];
  return <Glyph aria-hidden strokeWidth={1.5} className="workqueue-icon" style={{ fill: color }} />;
}
