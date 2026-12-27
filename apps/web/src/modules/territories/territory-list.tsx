"use client";

import { formatDateTime } from "@crm/core/format";
import {
  type Territory,
  type TerritoryRun,
  type TerritorySettings,
  territoryBranch,
  territoryTree,
} from "@crm/core/records/territories";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SettingsStartFeatures } from "@/components/settings/start-features";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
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
import { Choice } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  deleteTerritory,
  runTerritoryRules,
  type SaveResult,
  startTerritories,
  switchTerritories,
  switchTerritoryRules,
} from "./actions";

const REFRESH_MS = 2000;
const NONE = "";
const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";

/** Brings the progress of a run to the page until it is done. */
function useProgress(busy: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, router]);
}

function StartDialog({
  onStart,
  isDisabled,
}: {
  onStart: (basis: "scratch" | "roles") => void;
  isDisabled: boolean;
}) {
  const t = useUiTranslations();
  const [basis, setBasis] = useState<"scratch" | "roles">("scratch");
  return (
    <DialogTrigger>
      <Button size="settings" isDisabled={isDisabled}>
        {t("territories.start")}
      </Button>
      <Dialog title={t("territories.basisTitle")}>
        {({ close }) => (
          <div className="space-y-4">
            {(["scratch", "roles"] as const).map((option) => (
              <label key={option} className="flex items-start gap-2 text-md">
                <input
                  type="radio"
                  name="basis"
                  className="mt-1"
                  checked={basis === option}
                  onChange={() => setBasis(option)}
                />
                <span>
                  <span className="font-semibold">{t(`territories.basis.${option}`)}</span>
                  <span className="block text-sm text-text-muted">
                    {t(`territories.basis.${option}Text`)}
                  </span>
                </span>
              </label>
            ))}
            <p className="text-sm text-text-muted">{t("territories.basisHint")}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onPress={close}>
                {t("territories.cancel")}
              </Button>
              <Button
                onPress={() => {
                  close();
                  onStart(basis);
                }}
              >
                {t("territories.start")}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

export function TerritoryList({
  orgSlug,
  settings,
  territories,
  run,
  users,
}: {
  orgSlug: string;
  settings: TerritorySettings | null;
  territories: readonly Territory[];
  run: TerritoryRun | null;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [leaving, setLeaving] = useState<Territory | null>(null);
  const [target, setTarget] = useState(NONE);
  const [disabling, setDisabling] = useState(false);
  const base = `/crm/${orgSlug}/settings/territories`;
  const running = Boolean(settings?.active && run && !run.finishedAt);
  useProgress(running);

  async function call(work: Promise<SaveResult>) {
    setBusy(true);
    setResult(null);
    const outcome = await work.catch(
      (): SaveResult => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    router.refresh();
  }

  if (!settings)
    return (
      <section aria-label={t("territories.title")} className="space-y-4">
        <h2 className="text-xl font-semibold text-text-strong">{t("territories.emptyTitle")}</h2>
        <p className="max-w-4xl text-sm text-(--color-settings-description)">
          {t("territories.emptyText")}
        </p>
        <Problems state={result} />
        <div className="space-y-6 py-10 text-center">
          <SettingsStartFeatures
            features={(["hierarchy", "rules", "members"] as const).map((key) => ({
              title: t(`territories.${key}`),
            }))}
          />
          <StartDialog
            isDisabled={busy}
            onStart={(basis) => void call(startTerritories(orgSlug, basis))}
          />
        </div>
      </section>
    );

  const nameOf = (id: string | null) =>
    id === null ? "—" : (users.find((user) => user.id === id)?.name ?? t("territories.former"));
  const rows = territoryTree(territories);
  const below = leaving ? territoryBranch(territories, leaving.id) : new Set<string>();
  const hasChildren = below.size > 1;
  const remove = (territory: Territory) => {
    setTarget(territory.parentId ?? NONE);
    setLeaving(territory);
  };

  return (
    <div className="space-y-4">
      <section aria-label={t("territories.hierarchy")} className={panel}>
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-64 flex-1">
            <h2 className="text-xl font-semibold text-text">{t("territories.hierarchy")}</h2>
            <p className="mt-1 text-md text-text-muted">
              {t(settings.active ? "territories.intro" : "territories.off")}
            </p>
          </div>
          {settings.active ? (
            <Button onPress={() => router.push(`${base}/new`)}>{t("territories.new")}</Button>
          ) : (
            <Button isDisabled={busy} onPress={() => void call(switchTerritories(orgSlug, true))}>
              {t("territories.enable")}
            </Button>
          )}
        </div>
        <Problems state={result} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("territories.name")}</TableHead>
              <TableHead>{t("territories.manager")}</TableHead>
              <TableHead>{t("territories.members")}</TableHead>
              <TableHead>{t("territories.permission")}</TableHead>
              {settings.active ? <TableHead>{t("territories.actions")}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody columnCount={settings.active ? 5 : 4} emptyMessage={t("territories.none")}>
            {rows.map(({ node, depth }) => (
              <TableRow key={node.id}>
                <TableCell>
                  <span className="block" style={{ paddingInlineStart: `${depth * 1.5}rem` }}>
                    {settings.active ? (
                      <Link href={`${base}/${node.id}`}>{node.name}</Link>
                    ) : (
                      node.name
                    )}
                    {node.description && (
                      <span className="block text-text-muted">{node.description}</span>
                    )}
                  </span>
                </TableCell>
                <TableCell>{nameOf(node.managerId)}</TableCell>
                <TableCell>
                  {t("territories.membersCount", { count: node.memberIds.length })}
                </TableCell>
                <TableCell>{t(`territories.permissions.${node.permission}`)}</TableCell>
                {settings.active ? (
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("territories.newChildOf", { name: node.name })}
                        onPress={() => router.push(`${base}/new?parent=${node.id}`)}
                      >
                        {t("territories.newChild")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={busy}
                        aria-label={t("territories.deleteNamed", { name: node.name })}
                        onPress={() => remove(node)}
                      >
                        {t("territories.delete")}
                      </Button>
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      {settings.active && (
        <section aria-label={t("territories.settings")} className={panel}>
          <h3 className="text-lg font-semibold">{t("territories.settings")}</h3>
          {(["leadRules", "dealRules"] as const).map((key) => (
            <Switch
              key={key}
              label={t(`territories.${key}`)}
              description={t(`territories.${key}Text`)}
              isSelected={settings[key]}
              isDisabled={busy}
              onChange={(on) =>
                void call(
                  switchTerritoryRules(orgSlug, {
                    leadRules: settings.leadRules,
                    dealRules: settings.dealRules,
                    [key]: on,
                  }),
                )
              }
            />
          ))}
          <div>
            <Button
              variant="secondary"
              isDisabled={busy || running}
              onPress={() => void call(runTerritoryRules(orgSlug))}
            >
              {t("territories.run")}
            </Button>
            <p role="status" className="mt-1 text-sm text-text-muted">
              {running && run
                ? t("territories.running", { done: run.done, total: run.total })
                : run?.finishedAt
                  ? t("territories.ran", {
                      total: run.total,
                      time: formatDateTime(run.finishedAt, format),
                    })
                  : t("territories.runText")}
            </p>
          </div>
          <Button variant="danger" isDisabled={busy} onPress={() => setDisabling(true)}>
            {t("territories.disable")}
          </Button>
        </section>
      )}

      {disabling && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("territories.disable")}
          message={t("territories.disableText")}
          confirmLabel={t("territories.disable")}
          cancelLabel={t("territories.cancel")}
          onOpenChange={(open) => !open && setDisabling(false)}
          onConfirm={() => {
            setDisabling(false);
            void call(switchTerritories(orgSlug, false));
          }}
        />
      )}
      {leaving && (
        <DialogTrigger isOpen onOpenChange={(open) => !open && setLeaving(null)}>
          <Dialog title={t("territories.deleteTitle")}>
            <div className="space-y-4">
              <p className="text-md">{t("territories.deleteText", { name: leaving.name })}</p>
              {hasChildren && (
                <Choice
                  label={t("territories.moveChildren")}
                  value={target}
                  options={[
                    { id: NONE, label: t("territories.noParent") },
                    ...rows
                      .filter(({ node }) => !below.has(node.id))
                      .map(({ node }) => ({ id: node.id, label: node.name })),
                  ]}
                  onChange={setTarget}
                />
              )}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onPress={() => setLeaving(null)}>
                  {t("territories.cancel")}
                </Button>
                <Button
                  variant="danger"
                  onPress={() => {
                    setLeaving(null);
                    void call(deleteTerritory(orgSlug, leaving.id, target || null));
                  }}
                >
                  {t("territories.delete")}
                </Button>
              </div>
            </div>
          </Dialog>
        </DialogTrigger>
      )}
    </div>
  );
}
