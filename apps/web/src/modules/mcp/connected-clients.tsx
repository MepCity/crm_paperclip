"use client";

import { formatDateTime } from "@crm/core/format";
import type { OwnConnection } from "@crm/core/mcp";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useScriptsReady } from "@/lib/use-scripts-ready";
import { withdraw } from "./actions";

/** The AI clients a person connected to this organization, each with a way to end it. */
export function ConnectedClients({
  orgSlug,
  connections,
}: {
  orgSlug: string;
  connections: readonly OwnConnection[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const ready = useScriptsReady();
  const [ending, setEnding] = useState<OwnConnection | null>(null);
  const [state, setState] = useState<{ busy?: boolean; problem?: string }>({});
  const end = async ({ id }: OwnConnection) => {
    setState({ busy: true });
    const answer = await withdraw(orgSlug, id);
    if (answer.status === "error") return setState({ problem: answer.message });
    setState({});
    setEnding(null);
  };
  const columns = ["client", "server", "connected", "used", "actions"] as const;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-text-muted">{t("mcp.connections.text")}</p>
      {connections.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-start" aria-label={t("mcp.connections.title")}>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className="border-b border-border py-2 pe-4 text-start font-semibold"
                  >
                    {t(`mcp.connections.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {connections.map((connection) => (
                <tr key={connection.id}>
                  <th scope="row" className="py-2 pe-4 text-start font-normal break-words">
                    {connection.clientName}
                  </th>
                  <td className="py-2 pe-4">{connection.server}</td>
                  <td className="py-2 pe-4">{formatDateTime(connection.connectedAt, format)}</td>
                  <td className="py-2 pe-4">
                    {connection.lastUsedAt
                      ? formatDateTime(connection.lastUsedAt, format)
                      : t("mcp.connections.never")}
                  </td>
                  <td className="py-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      // A press before that would be lost without a word.
                      isDisabled={!ready}
                      aria-label={t("mcp.connections.withdrawNamed", {
                        client: connection.clientName,
                      })}
                      onPress={() => {
                        setState({});
                        setEnding(connection);
                      }}
                    >
                      {t("mcp.connections.withdraw")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t("mcp.connections.none")}</p>
      )}
      {ending && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setEnding(null)}
          tone="danger"
          title={t("mcp.connections.confirmTitle", { client: ending.clientName })}
          message={t("mcp.connections.confirmText")}
          confirmLabel={t("mcp.connections.withdraw")}
          cancelLabel={t("common.actions.cancel")}
          busy={state.busy ?? false}
          errorMessage={state.problem ?? null}
          onConfirm={() => end(ending)}
        />
      )}
    </div>
  );
}
