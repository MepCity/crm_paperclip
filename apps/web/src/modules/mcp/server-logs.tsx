"use client";

import { formatDateTime } from "@crm/core/format";
import { MCP_LOG_PAGE_SIZE, type McpLogFilters, type McpLogRow } from "@crm/core/mcp/log-model";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { loadMcpLogs } from "./settings-actions";

type LogPage = {
  rows: McpLogRow[];
  more: boolean;
  tools: string[];
  people: { id: string; name: string | null }[];
};

export function ServerLogs({
  orgSlug,
  id,
  admin,
}: {
  orgSlug: string;
  id: string;
  admin: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [filters, setFilters] = useState<McpLogFilters>({});
  const [request, setRequest] = useState<McpLogFilters>({});
  const [data, setData] = useState<LogPage>();
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let current = true;
    loadMcpLogs(orgSlug, id, request)
      .then((result) => {
        if (!current) return;
        if ("page" in result) setData(result.page);
        else setProblem(result.status === "error" ? result.message : t("common.error"));
      })
      .catch(() => {
        if (current) setProblem(t("common.error"));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, id, request, t]);

  const apply = (offset: number) => {
    setLoading(true);
    setProblem("");
    setRequest({ ...(offset === 0 ? filters : request), offset });
  };
  const all = { id: "all", label: t("mcp.settings.all") };
  const offset = request.offset ?? 0;
  const statuses = [
    all,
    { id: "success", label: t("mcp.settings.success") },
    { id: "failed", label: t("mcp.settings.failed") },
  ];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{t("mcp.settings.retention")}</p>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          apply(0);
        }}
      >
        <TextField
          type="date"
          label={t("mcp.settings.from")}
          value={filters.from ?? ""}
          onChange={(from) =>
            setFilters(({ from: _from, ...rest }) => (from ? { ...rest, from } : rest))
          }
        />
        <TextField
          type="date"
          label={t("mcp.settings.before")}
          value={filters.before ?? ""}
          onChange={(before) =>
            setFilters(({ before: _before, ...rest }) => (before ? { ...rest, before } : rest))
          }
        />
        <Select
          label={t("mcp.settings.logTool")}
          items={[all, ...(data?.tools ?? []).map((name) => ({ id: name, label: name }))]}
          value={filters.tool ?? "all"}
          onChange={(tool) =>
            setFilters(({ tool: _tool, ...rest }) =>
              tool && tool !== "all" ? { ...rest, tool: String(tool) } : rest,
            )
          }
        >
          {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
        </Select>
        <Select
          label={t("mcp.settings.status")}
          items={statuses}
          value={filters.status ?? "all"}
          onChange={(status) =>
            setFilters(({ status: _status, ...rest }) =>
              status === "success" || status === "failed" ? { ...rest, status } : rest,
            )
          }
        >
          {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
        </Select>
        {admin && (
          <Select
            label={t("mcp.settings.person")}
            items={[
              all,
              ...(data?.people ?? []).map(({ id, name }) => ({
                id,
                label: name ?? t("mcp.settings.unknown"),
              })),
            ]}
            value={filters.userId ?? "all"}
            onChange={(userId) =>
              setFilters(({ userId: _userId, ...rest }) =>
                userId && userId !== "all" ? { ...rest, userId: String(userId) } : rest,
              )
            }
          >
            {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
          </Select>
        )}
        <div className="self-end">
          <Button type="submit" isPending={loading}>
            {t("mcp.settings.apply")}
          </Button>
        </div>
      </form>
      {problem && <Alert variant="danger">{problem}</Alert>}
      {loading ? (
        <p role="status">{t("common.loading")}</p>
      ) : (
        !problem && (
          <>
            {data?.rows.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      {(
                        [
                          "logTool",
                          "status",
                          "responseCode",
                          "person",
                          "time",
                          "duration",
                          "client",
                        ] as const
                      ).map((key) => (
                        <th key={key} scope="col" className="px-2 py-2 text-start">
                          {t(`mcp.settings.${key}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border">
                        <td className="px-2 py-2 font-mono">{row.tool}</td>
                        <td className="px-2 py-2">
                          {t(row.code < 400 ? "mcp.settings.success" : "mcp.settings.failed")}
                        </td>
                        <td className="px-2 py-2">{row.code}</td>
                        <td className="px-2 py-2">{row.person ?? t("mcp.settings.unknown")}</td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {formatDateTime(row.time, format)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {t("mcp.settings.milliseconds", { duration: row.duration })}
                        </td>
                        <td className="px-2 py-2">{row.client}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-text-muted">{t("mcp.settings.noLogs")}</p>
            )}
            {(offset > 0 || data?.more) && (
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  isDisabled={!offset}
                  onPress={() => apply(Math.max(0, offset - MCP_LOG_PAGE_SIZE))}
                >
                  {t("mcp.settings.previous")}
                </Button>
                <Button
                  variant="secondary"
                  isDisabled={!data?.more}
                  onPress={() => apply(offset + MCP_LOG_PAGE_SIZE)}
                >
                  {t("mcp.settings.next")}
                </Button>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
