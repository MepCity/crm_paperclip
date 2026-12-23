"use client";

import type { HistoryPage, LoginEntry, LoginOutcome } from "@crm/core/audit-log/model";
import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { FilterSelect, HistoryFrame, PeriodFilter, useHistory } from "./history-parts";
import type { LoadPage, LoginFilters, SecurityUser } from "./types";
import { describeUserAgent } from "./user-agent";

export function LoginHistoryScreen({
  first,
  users,
  load,
}: {
  first: HistoryPage<LoginEntry>;
  users: readonly SecurityUser[];
  load: LoadPage<LoginFilters, LoginEntry>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [filters, setFilters] = useState<LoginFilters>({});
  const history = useHistory(load, filters, first);
  const change = (next: LoginFilters) => setFilters((old) => ({ ...old, ...next }));
  const device = (agent: string | null) => {
    if (!agent) return "—";
    const { browser, system } = describeUserAgent(agent);
    return browser && system
      ? t("access.loginHistory.browserOn", { browser, system })
      : (browser ?? system ?? agent);
  };
  return (
    <HistoryFrame
      title={t("access.loginHistory.title")}
      help={<p>{t("access.loginHistory.help")}</p>}
      history={history}
      filters={
        <>
          <FilterSelect
            label={t("access.loginHistory.user")}
            all={t("access.loginHistory.allUsers")}
            value={filters.userId}
            onChange={(userId) => change({ userId })}
            options={users}
          />
          <FilterSelect
            label={t("access.loginHistory.result")}
            all={t("access.loginHistory.allResults")}
            value={filters.outcome}
            onChange={(outcome) => change({ outcome: outcome as LoginOutcome | undefined })}
            options={[
              { id: "success", name: t("access.loginHistory.success") },
              { id: "failed", name: t("access.loginHistory.failed") },
              { id: "blocked", name: t("access.loginHistory.blocked") },
            ]}
          />
          <PeriodFilter onChange={change} />
        </>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("access.loginHistory.user")}</TableHead>
            <TableHead>{t("access.loginHistory.time")}</TableHead>
            <TableHead>{t("access.loginHistory.ip")}</TableHead>
            <TableHead>{t("access.loginHistory.device")}</TableHead>
            <TableHead>{t("access.loginHistory.result")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("access.loginHistory.empty")}>
          {history.entries.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell>{entry.userName ?? t("access.auditLog.formerUser")}</TableCell>
              <TableCell>{formatDateTime(entry.occurredAt, format)}</TableCell>
              <TableCell>{entry.ipAddress ?? "—"}</TableCell>
              <TableCell>{device(entry.userAgent)}</TableCell>
              <TableCell>{t(`access.loginHistory.${entry.outcome}`)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </HistoryFrame>
  );
}
