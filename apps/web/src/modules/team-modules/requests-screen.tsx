"use client";

import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { RequestModule, RequestSummary } from "@/server/team-modules/requests";
import { moreRequests } from "./actions";

export interface RequestList {
  module: RequestModule;
  requests: readonly RequestSummary[];
  more: boolean;
}

/** Everything somebody asked other teams for. */
export function RequestsScreen({
  orgSlug,
  lists,
}: {
  orgSlug: string;
  lists: readonly RequestList[];
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-6 p-6" data-my-requests>
      <p className="text-text-muted">
        {t(lists.length ? "teamModules.requests.intro" : "teamModules.requests.noModules")}
      </p>
      {lists.map((list) => (
        <ModuleRequests key={list.module.module} orgSlug={orgSlug} list={list} />
      ))}
    </div>
  );
}

function ModuleRequests({ orgSlug, list }: { orgSlug: string; list: RequestList }) {
  const t = useUiTranslations();
  const format = useFormat();
  const { module, plural, singular, open } = list.module;
  const [later, setLater] = useState<{ page: number; more: boolean; rows: RequestSummary[] }>({
    ...{ page: 1, more: list.more, rows: [] },
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/crm/${orgSlug}/my-requests/${module}`;
  const known = new Set(list.requests.map(({ id }) => id));
  const rows = [...list.requests, ...later.rows.filter(({ id }) => !known.has(id))];
  const time = (value: string | null) => (value ? formatDateTime(value, format) : "—");
  return (
    <section
      aria-label={plural}
      className="space-y-3 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="grow text-lg font-semibold text-text">{plural}</h2>
        {open ? (
          <Link variant="primary" href={`${base}/new`}>
            {t("teamModules.requests.new", { module: singular })}
          </Link>
        ) : (
          <span className="text-sm text-text-muted">{t("teamModules.requests.closed")}</span>
        )}
      </div>
      {problem && <Alert variant="danger">{problem}</Alert>}
      {rows.length ? (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              {[
                singular,
                t("teamModules.requests.created"),
                t("teamModules.requests.changed"),
              ].map((head) => (
                <th key={head} scope="col" className="py-2 font-semibold text-text">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, createdTime, modifiedTime }) => (
              <tr key={id} className="border-b border-border last:border-0">
                <td className="py-2">
                  <Link href={`${base}/${id}`}>{name || "—"}</Link>
                </td>
                <td className="py-2 text-text">{time(createdTime)}</td>
                <td className="py-2 text-text">{time(modifiedTime)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-text-muted">{t("teamModules.requests.none")}</p>
      )}
      {later.more && (
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={async () => {
            setBusy(true);
            setProblem(null);
            const next = await moreRequests(orgSlug, module, later.page + 1).catch(() => null);
            setBusy(false);
            if (!next?.ok) return setProblem(t("common.error"));
            setLater({
              page: later.page + 1,
              more: next.value.more,
              rows: [...later.rows, ...next.value.requests],
            });
          }}
        >
          {t("teamModules.requests.more")}
        </Button>
      )}
    </section>
  );
}
